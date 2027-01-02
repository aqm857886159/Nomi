// 手机拍的 HEIC 照片进项目之前换成 JPG：应用的画面、随包的 ffmpeg 和多数生成服务都打不开 HEIC。
// 他自己的那份不动，项目里存的是换好的这份。解码全交给 heic-decode（libheif）。
//
// 方向：容器里写的旋转由 libheif 转进像素；照片信息（EXIF）里那份只是给人看的副本，标准要求不理它，macOS 也不理。
// 所以换出来的 JPG 不带方向，后面谁也不会再转一次。
import fs from "node:fs";
import { Worker } from "node:worker_threads";
import pLimit from "p-limit";

import { resolveFfmpegPath } from "../export/ffmpegRunner";
import { runBoundedProcess } from "../export/mediaProbe";
import { ignoreExpectedError } from "../shared/expectedError";
import { contentTypeFromMagicBytes } from "./mediaTypes";
import { ffmpegWriteFailure } from "./generatedMediaDecode";
import { writePhotoScratch } from "./scratchCleanup";

const DECODE_TIMEOUT_MS = 60_000;
/** 一张 1200 万像素的照片解开要占两三百 MB，一次只解一张。 */
const onePhotoAtATime = pLimit(1);

export function isPhonePhoto(header: Uint8Array): boolean {
  return contentTypeFromMagicBytes(header) === "image/heic";
}

/** Read the primary image dimensions without decoding pixels or requiring a second library. */
export async function readPhonePhotoDimensions(header: Uint8Array): Promise<{ width: number; height: number } | undefined> {
  const { default: heic } = await import("heic-decode");
  try {
    const images = await heic.all({ buffer: header });
    try {
      const primary = images[0];
      if (primary) return { width: primary.width, height: primary.height };
    } finally { images.dispose(); }
  } catch {
    // The bounded header may be incomplete. The conversion still validates the complete file.
    return undefined;
  }
}

/** 解一张要一两秒，放在单独的线程里，窗口不跟着卡。像素写进文件交给 ffmpeg，不在两个线程之间搬几十 MB。 */
const DECODE_WORKER = `
const { parentPort, workerData } = require("node:worker_threads");
const fs = require("node:fs");
const photo = fs.readFileSync(workerData.photo);
require(workerData.decoder)({ buffer: photo }).then(({ width, height, data }) => {
  fs.writeFileSync(workerData.pixels, data);
  const profile = photo.indexOf("colrprof") + 8;
  parentPort.postMessage({ width, height, colorProfile: profile < 8 ? null : photo.subarray(profile, profile + photo.readUInt32BE(profile)) });
});
`;

type DecodedPhoto = { width: number; height: number; colorProfile: Uint8Array | null };

function decodePixels(photo: string, pixels: string, signal: AbortSignal): Promise<DecodedPhoto> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(DECODE_WORKER, { eval: true, workerData: { photo, pixels, decoder: require.resolve("heic-decode") } });
    let settled = false;
    let terminating = false;
    const finish = (done: () => void): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", stop);
      done();
    };
    const stop = (): void => {
      if (settled || terminating) return;
      terminating = true;
      void worker.terminate()
        .catch((error) => ignoreExpectedError("phone-photo-worker-terminate", error))
        .finally(() => finish(() => reject(signal.reason)));
    };
    signal.addEventListener("abort", stop, { once: true });
    worker.once("message", (decoded: DecodedPhoto) => {
      if (terminating) return;
      finish(() => resolve(decoded));
    });
    worker.once("error", (error) => {
      if (terminating) return;
      finish(() => reject(error));
    });
    worker.once("exit", () => {
      if (terminating) return;
      finish(() => reject(signal.aborted ? signal.reason : new Error("photo decoder stopped before it finished")));
    });
  });
}

/** 苹果手机拍的是广色域，颜色说明跟着进 JPG；丢了它，照片会比他手机上看到的灰一点。 */
function withColorProfile(jpeg: Buffer, profile: Uint8Array | null): Buffer {
  const label = Buffer.from("ICC_PROFILE\0\x01\x01", "latin1");
  const size = 2 + label.length + (profile?.length ?? 0);
  if (!profile || size > 0xffff) return jpeg;
  return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe2, size >> 8, size & 0xff]), label, profile, jpeg.subarray(2)]);
}

/** 把一张 HEIC 换成 JPG，放在 `directory` 里，返回它的路径。打不开就抛。 */
export function phonePhotoToJpeg(photo: string, directory: string, signal?: AbortSignal): Promise<string> {
  return onePhotoAtATime(async () => {
    const deadline = AbortSignal.timeout(DECODE_TIMEOUT_MS);
    const { file: pixels, value: { width, height, colorProfile } } = await writePhotoScratch(directory, "pixels.rgba",
      file => decodePixels(photo, file, signal ? AbortSignal.any([signal, deadline]) : deadline));
    const { file } = await writePhotoScratch(directory, "photo.jpg", async (jpeg, handle) => {
      const { code, stderr } = await runBoundedProcess(resolveFfmpegPath(), [
        "-hide_banner", "-loglevel", "error", "-y",
        "-f", "rawvideo", "-pixel_format", "rgba", "-video_size", `${width}x${height}`, "-i", pixels,
        "-frames:v", "1", "-q:v", "2", jpeg,
      ], { signal, timeoutMs: DECODE_TIMEOUT_MS, maxStdoutBytes: 1024, maxStderrBytes: 64 * 1024 });
      if (code !== 0) throw ffmpegWriteFailure(`photo could not be written as JPG: ${stderr}`, stderr);
      await handle.writeFile(withColorProfile(await fs.promises.readFile(jpeg), colorProfile));
    });
    return file;
  });
}
