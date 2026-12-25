import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveFfmpegPath } from "../export/ffmpegRunner";
import { matchNomiErrorCode } from "../shared/nomiErrorCodes";

const logged = vi.hoisted(() => ({ info: [] as unknown[][], warn: [] as unknown[][] }));
vi.mock("../logging/logger", async (importOriginal) => ({
  ...await importOriginal<typeof import("../logging/logger")>(),
  logInfo: (...args: unknown[]) => { logged.info.push(args); },
  logWarn: (...args: unknown[]) => { logged.warn.push(args); },
}));

const {
  DECODE_TIMEOUT_BASE_MS,
  DECODE_TIMEOUT_CAP_MS,
  decodeInvocation,
  decodeTimeoutMs,
  inspectMediaDecode,
  interpretDecodeRun,
  runDecoder,
  verifyGeneratedMediaDecodes,
  videoSampleFailure,
} = await import("./generatedMediaDecode");

const work = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-decode-verdict-"));
afterAll(() => fs.rmSync(work, { recursive: true, force: true }));
beforeEach(() => { logged.info.length = 0; logged.warn.length = 0; });

/** 真编码器（随包 ffmpeg 自己的 mjpeg / png）产出的图，不是手写的字节。 */
function encode(name: string, extra: string[] = []): Buffer {
  const output = path.join(work, name);
  const result = spawnSync(resolveFfmpegPath(), [
    "-hide_banner", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=512x512:rate=1", "-frames:v", "1", ...extra, output,
  ], { timeout: 30_000, maxBuffer: 1 << 20 });
  if (result.status !== 0) throw new Error(`fixture ffmpeg failed: ${result.stderr?.toString() || "unknown"}`);
  return fs.readFileSync(output);
}

let jpeg: Buffer;
let png: Buffer;
let webp: Buffer;
beforeAll(() => {
  jpeg = encode("base.jpg", ["-q:v", "3"]);
  png = encode("base.png");
  // 固定 libwebp 样本（testsrc2 512×512，PIL/libwebp quality 75），跨平台只验证 ffmpeg-static b6.1.1 的解码。
  webp = fs.readFileSync(new URL("./__fixtures__/testsrc2-512.webp", import.meta.url));
});

/** 解码器只校验暂存件（文件）：测试把字节落成一个文件再交给它，形状与 generatedAssetStaging 一致。 */
let staged = 0;
function stage(bytes: Buffer): { stagedPath: string; byteLength: number } {
  const stagedPath = path.join(work, `staged-${staged += 1}.media`);
  fs.writeFileSync(stagedPath, bytes);
  return { stagedPath, byteLength: bytes.byteLength };
}
const decodes = (kind: "image" | "video" | "audio", bytes: Buffer, contentType: string) =>
  verifyGeneratedMediaDecodes({ kind, ...stage(bytes), contentType });

function insertAfterSoi(jpegBytes: Buffer, segment: Buffer): Buffer {
  return Buffer.concat([jpegBytes.subarray(0, 2), segment, jpegBytes.subarray(2)]);
}
function appSegment(marker: number, body: Buffer): Buffer {
  const length = body.length + 2;
  return Buffer.concat([Buffer.from([0xff, marker, length >> 8, length & 255]), body]);
}

describe("verdict = a picture came out (not: the decoder had nothing to say)", () => {
  it.each([
    ["JPEG", () => jpeg, "image/jpeg"],
    ["PNG", () => png, "image/png"],
    ["WebP", () => webp, "image/webp"],
  ] as const)("a real %s decodes with real dimensions", async (_label, bytes, contentType) => {
    const verdict = await decodes("image", bytes(), contentType);
    expect(verdict).toMatchObject({ verdict: "decodable", width: 512, height: 512 });
  });

  // 类的一头（红：旧判定 `-xerror` 把它判失败）：完整可显示的 PNG，IEND 之后多了字节。
  // 产物被水印 / 元数据 / CDN 补丁追加尾数据是常态，图本身一点没坏。
  it("a complete PNG with extra bytes after IEND is a picture — the old zero-warning verdict rejected it", async () => {
    const withTrailer = Buffer.concat([png, Buffer.alloc(100, 0x41)]);
    expect(await decodes("image", withTrailer, "image/png")).toMatchObject({ verdict: "decodable", width: 512, height: 512 });
  });

  it.each([
    ["a malformed EXIF APP1 segment", () => insertAfterSoi(jpeg, appSegment(0xe1, Buffer.from("Exif\0\0MM\0*\0\0\0\xff\xff\xff\xff junk", "binary")))],
    ["AIGC-label JSON in an APP11 segment", () => insertAfterSoi(jpeg, appSegment(0xeb, Buffer.from('{"AIGC":{"Label":"1","ProduceID":"abc"}}')))],
    ["an XMP APP1 packet", () => insertAfterSoi(jpeg, appSegment(0xe1, Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF/></x:xmpmeta>')))],
    ["trailing garbage after EOI", () => Buffer.concat([jpeg, Buffer.alloc(200, 0x41)])],
    ["trailing zero padding", () => Buffer.concat([jpeg, Buffer.alloc(4096)])],
  ] as const)("a JPEG with %s still decodes", async (_label, bytes) => {
    expect((await decodes("image", bytes(), "image/jpeg")).verdict).toBe("decodable");
  });

  it.each([
    ["random bytes wearing a JPEG signature", () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(Array.from({ length: 5000 }, (_, index) => (index * 131 + 7) & 255))]), "image/jpeg"],
    ["a PNG with a flipped byte inside its pixel data", () => { const copy = Buffer.from(png); copy[copy.indexOf(Buffer.from("IDAT", "ascii")) + 20] ^= 0xff; return copy; }, "image/png"],
    ["a WebP cut in half", () => webp.subarray(0, Math.floor(webp.length * 0.4)), "image/webp"],
  ] as const)("%s cannot be decoded: the error carries the machine code, not vendor blame", async (_label, bytes, contentType) => {
    let thrown: unknown;
    try { await decodes("image", bytes(), contentType); } catch (error) { thrown = error; }
    expect(thrown).toBeInstanceOf(Error);
    const message = (thrown as Error).message;
    expect(matchNomiErrorCode(message)).toBe("output-unreadable");
    expect(message).toContain("decode_failed");
    // ffmpeg 自己怎么说的（原话）进了日志，供排查；判决不看措辞，但日志留证。
    const rejected = logged.warn.find((entry) => entry[1] === "generated-media-decode-rejected");
    expect(rejected?.[2]).toMatchObject({ kind: "image", verdict: "undecodable", contentType });
    expect(String((rejected?.[2] as { decoderMessage?: string }).decoderMessage)).not.toBe("");
  });

  it("the invocation asks for a frame and does not treat decoder complaints as failure", () => {
    const args = decodeInvocation("image", "/tmp/x.png");
    expect(args).not.toContain("-xerror");
    expect(args).not.toContain("explode");
    expect(args).toEqual(expect.arrayContaining(["-frames:v", "1", "-f", "framehash"]));
    expect(decodeInvocation("audio", "/tmp/x.wav")).toEqual(expect.arrayContaining(["-map", "0:a:0", "-t", "1"]));
  });
});

describe("interpretDecodeRun — a fact about what came out", () => {
  const frame = "#format: frame checksums\n#dimensions 0: 1024x768\n0, 0, 0, 1, 2359296, 0a1b2c3d\n";
  it.each([
    ["one frame with dimensions", { status: 0, stdout: frame, stderr: "" }, { verdict: "decodable", width: 1024, height: 768 }],
    ["one frame although the decoder complained", { status: 0, stdout: frame, stderr: "[png @ 0x1] Invalid PNG signature 0x4141." }, { verdict: "decodable", width: 1024, height: 768 }],
    ["ffmpeg exit 1", { status: 1, stdout: "", stderr: "No JPEG data found" }, { verdict: "undecodable", reason: "decoder_exit" }],
    ["exit 0 but no frame line", { status: 0, stdout: "#format: frame checksums\n", stderr: "" }, { verdict: "undecodable", reason: "no_frame" }],
    ["a frame with a zero dimension", { status: 0, stdout: "#dimensions 0: 0x0\n0, 0, 0, 1, 0, 00000000\n", stderr: "" }, { verdict: "undecodable", reason: "no_dimensions" }],
    ["stderr overflow", { status: null, stdout: "", stderr: "", error: { code: "ENOBUFS" } }, { verdict: "undecodable" }],
    ["our own timeout", { status: null, signal: "SIGTERM", stdout: "", stderr: "", error: { code: "ETIMEDOUT" } }, { verdict: "unverified", reason: "timeout" }],
    ["ffmpeg could not start", { status: null, stdout: "", stderr: "", error: { code: "ENOENT", message: "spawn ffmpeg ENOENT" } }, { verdict: "unverified", reason: "decoder_unavailable" }],
  ] as const)("%s", (_label, run, expected) => {
    expect(interpretDecodeRun("image", { signal: null, ...run } as Parameters<typeof interpretDecodeRun>[1])).toMatchObject(expected);
  });

  it("audio needs a frame but no dimensions", () => {
    expect(interpretDecodeRun("audio", { status: 0, signal: null, stdout: "#sample_rate 0: 44100\n0, 0, 0, 1024, 4096, 0a1b2c3d\n", stderr: "" }).verdict).toBe("decodable");
  });
});

describe("the timeout scales with the file instead of being one fixed wall", () => {
  it("keeps the old base for small files, grows with size, and is capped", () => {
    expect(decodeTimeoutMs(0)).toBe(DECODE_TIMEOUT_BASE_MS);
    expect(decodeTimeoutMs(1024)).toBeLessThanOrEqual(DECODE_TIMEOUT_BASE_MS + 1);
    expect(decodeTimeoutMs(20 * 1024 * 1024)).toBeGreaterThan(decodeTimeoutMs(2 * 1024 * 1024));
    expect(decodeTimeoutMs(10 ** 12)).toBe(DECODE_TIMEOUT_CAP_MS);
    expect(decodeTimeoutMs(Number.NaN)).toBe(DECODE_TIMEOUT_BASE_MS);
  });

  it("the run really receives the scaled timeout, and a timeout is 'not verified', not 'unreadable'", async () => {
    const seen: number[] = [];
    const timedOut = { status: null, signal: "SIGTERM", stdout: "", stderr: "", error: { code: "ETIMEDOUT" } } as const;
    for (const size of [1024, 30 * 1024 * 1024]) {
      let thrown: unknown;
      try {
        await verifyGeneratedMediaDecodes(
          { kind: "image", stagedPath: path.join(work, "never-read.png"), byteLength: size, contentType: "image/png" },
          { run: async (_command, _args, options) => { seen.push(options.timeout); return timedOut; }, resolveFfmpeg: () => "ffmpeg" },
        );
      } catch (error) { thrown = error; }
      expect((thrown as Error).message).toContain("decode_unverified");
      expect(matchNomiErrorCode((thrown as Error).message)).toBe("output-unreadable");
    }
    expect(seen).toEqual([decodeTimeoutMs(1024), decodeTimeoutMs(30 * 1024 * 1024)]);
    expect(seen[1]).toBeGreaterThan(seen[0]);
    expect(logged.warn.map((entry) => entry[2])).toEqual([
      expect.objectContaining({ verdict: "unverified", reason: "timeout" }),
      expect.objectContaining({ verdict: "unverified", reason: "timeout" }),
    ]);
  });

  it("a missing decoder is 'not verified' too", async () => {
    await expect(verifyGeneratedMediaDecodes({ kind: "image", ...stage(png), contentType: "image/png" }, { resolveFfmpeg: () => "" }))
      .rejects.toThrow(/decode_unverified/);
  });
});

// 0.23.1 用户反馈「卡的时候点什么都没反应」：校验以前是 spawnSync，主进程在等 ffmpeg 的整段时间里
// 一个事件都处理不了（同步 IPC 把渲染层一起卡住、窗口不动）。不变式：校验进行中，主进程事件循环照转。
describe("the main process keeps answering while the decoder runs", () => {
  let mp4: Buffer;
  beforeAll(() => {
    const output = path.join(work, "loop-real.mp4");
    const result = spawnSync(resolveFfmpegPath(), [
      "-hide_banner", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25", "-t", "1",
      "-pix_fmt", "yuv420p", output,
    ], { timeout: 30_000, maxBuffer: 1 << 20 });
    if (result.status !== 0) throw new Error(`fixture ffmpeg failed: ${result.stderr?.toString() || "unknown"}`);
    mp4 = fs.readFileSync(output);
  });

  it("an event queued while a real video is being verified is served before the verdict", async () => {
    const order: string[] = [];
    setImmediate(() => order.push("main-loop-turned"));
    const pending = verifyGeneratedMediaDecodes({ kind: "video", ...stage(mp4), contentType: "video/mp4" });
    order.push("call-returned");
    const verdict = await pending;
    order.push("verdict");
    expect(verdict.verdict).toBe("decodable");
    // 同步实现下顺序是 call-returned → verdict（事件循环被 ffmpeg 占住，排着的事件只能等校验结束）。
    expect(order).toEqual(["call-returned", "main-loop-turned", "verdict"]);
  });

  it("a rejection also arrives asynchronously: a broken file never parks the loop either", async () => {
    const order: string[] = [];
    setImmediate(() => order.push("main-loop-turned"));
    const garbage = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(4000, 7)]);
    let thrown: unknown;
    try {
      const pending = verifyGeneratedMediaDecodes({ kind: "image", ...stage(garbage), contentType: "image/jpeg" });
      order.push("call-returned");
      await pending;
    } catch (error) { thrown = error; }
    order.push("verdict");
    expect(String((thrown as Error)?.message)).toContain("decode_failed");
    expect(order).toEqual(["call-returned", "main-loop-turned", "verdict"]);
  });
});

// 异步子进程的结局 → 事实：判决种类与以前 spawnSync 时一一对应（超时仍是「没验证成」，输出爆上限仍是「一团糟」）。
// 用真的子进程（node 自己）跑出每一种结局，不模拟 execFile 的错误形状。
describe("runDecoder turns every way a real child process ends into the same facts as before", () => {
  const node = (script: string) => [process.execPath, ["-e", script]] as const;
  it.each([
    ["killed by our timeout", node("setTimeout(() => {}, 10_000)"), 300, { verdict: "unverified", reason: "timeout" }],
    ["stderr over the output cap", node("process.stderr.write('x'.repeat(2 * 1024 * 1024))"), 10_000, { verdict: "undecodable", reason: "decoder_exit" }],
    ["a non-zero exit", node("process.exit(1)"), 10_000, { verdict: "undecodable", reason: "decoder_exit" }],
    ["a decoder that cannot start", ["nomi-no-such-decoder-binary", []] as const, 10_000, { verdict: "unverified", reason: "decoder_unavailable" }],
  ] as const)("%s", async (_label, [command, args], timeout, expected) => {
    const run = await runDecoder(command, [...args], { timeout });
    expect(interpretDecodeRun("image", run)).toMatchObject(expected);
  });
});

describe("review #165 — evidence and process bounds", () => {
  const input = () => ({ kind: "video" as const, ...stage(fs.readFileSync(path.resolve("tests/ux/fixtures/real-shot-640x360.mp4"))), contentType: "video/mp4" });
  const success = { status: 0, signal: null, frame: 150, stdout: "", stderr: "" };

  it("only video treats an explicit premature end as damage, even beyond the log excerpt", () => {
    const stderr = " ".padStart(500, "x") + "\n[matroska,webm @ 0x1] File ended prematurely\n";
    expect(interpretDecodeRun("video", { ...success, stderr })).toMatchObject({ reason: "incomplete_video" });
    expect(interpretDecodeRun("image", { ...success, stderr, stdout: "#dimensions 0: 8x8\n0, 0, 0, 1, 1, 0\n" }).verdict).toBe("decodable");
  });

  it("checks first-frame evidence when strict decode fails before the first progress report", async () => {
    const file = input();
    const verdict = await inspectMediaDecode(file, {
      run: async (command, args, options) => args.includes("-xerror")
        ? { ...success, status: 1, frame: 0, stdout: "", stderr: "corrupt packet" }
        : runDecoder(command, args, options),
    });
    expect(verdict).toMatchObject({ verdict: "undecodable", reason: "incomplete_video", message: "corrupt packet" });
  });

  it("maps audio, gives the probe its own time after a slow decode, and compares the audio index", async () => {
    const runs: { args: string[]; timeout: number; timeoutMode?: string }[] = [];
    const file = input();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const verdict = await inspectMediaDecode(file, {
        run: async (_command, args, options) => {
          runs.push({ args, ...options });
          if (!args.includes("-count_packets")) {
            vi.setSystemTime(Date.now() + decodeTimeoutMs(file.byteLength) + 60_000);
            return success;
          }
          return { ...success, stdout: JSON.stringify({ streams: [
            { codec_type: "video", nb_frames: "150", nb_read_packets: "150" },
            { codec_type: "audio", nb_frames: "230", nb_read_packets: "229" },
          ] }) };
        },
      });
      expect(runs[0]!.timeoutMode).toBe("stalled");
      expect(runs[0]!.args).toEqual(expect.arrayContaining(["0:V:0", "0:a?", "pipe:2"]));
      expect(runs[1]!.timeout).toBeGreaterThanOrEqual(DECODE_TIMEOUT_BASE_MS);
      expect(verdict).toMatchObject({ reason: "incomplete_video" });
    } finally { vi.useRealTimers(); }
  });

  it("respects extended and open-ended mdat sizes without scanning inside payloads", async () => {
    const file = input();
    const header = Buffer.alloc(16);
    header.writeUInt32BE(1);
    header.write("mdat", 4);
    header.writeBigUInt64BE(17n, 8);
    const bytes = fs.readFileSync(file.stagedPath);
    const inspect = (tail: Buffer) => inspectMediaDecode({ ...file, ...stage(Buffer.concat([bytes, tail])) });
    expect(await inspect(header)).toMatchObject({ reason: "incomplete_video", message: expect.stringContaining("mdat") });
    expect((await inspect(Buffer.concat([header, Buffer.from([1])]))).verdict).toBe("decodable");
    const openEnded = Buffer.alloc(8);
    openEnded.write("mdat", 4);
    expect((await inspect(Buffer.concat([openEnded, header]))).verdict).toBe("decodable");
  });

  // Isolate the index from codec behavior. The real fragmented fixtures exercise the decoder separately.
  const words = (...values: number[]) => {
    const buffer = Buffer.alloc(values.length * 4);
    values.forEach((value, i) => buffer.writeUInt32BE(value >>> 0, i * 4));
    return buffer;
  };
  const box = (name: string, ...parts: Buffer[]) => {
    const body = Buffer.concat(parts);
    return Buffer.concat([words(8 + body.length), Buffer.from(name), body]);
  };
  const checkIndex = (bytes: Buffer) => videoSampleFailure({ kind: "video", ...stage(bytes), contentType: "video/mp4" },
    async () => ({ ...success, stdout: JSON.stringify({ streams: [{ codec_type: "video" }] }) }));

  it.each(["trex", "tfhd", "trun"])("honors %s sample sizes, signed data offset and implicit second run", async source => {
    const defaults = box("moov", box("mvex", box("trex", words(0, 7, 1, 1, source === "trex" ? 3 : 9, 0))));
    const fragment = (base: number) => {
      const tfhd = box("tfhd", source === "trex" ? words(1, 7, 0, base) : words(0x1b, 7, 0, base, 1, 1, source === "tfhd" ? 3 : 8));
      const run = (first: boolean) => box("trun", words((first ? 5 : 0) | (source === "trun" ? 0xf00 : 0), 1,
        ...(first ? [-1, 0] : []), ...(source === "trun" ? [1, 3, 0, 0] : [])));
      return box("moof", box("traf", tfhd, run(true), run(false)));
    };
    const header = Buffer.concat([words(0), Buffer.from("mdat")]);
    const bytes = Buffer.concat([defaults, fragment(defaults.length + fragment(0).length + header.length + 1), header, Buffer.alloc(6)]);
    expect(await checkIndex(bytes)).toBeNull();
    expect(await checkIndex(bytes.subarray(0, -1))).toMatchObject({ reason: "incomplete_video", message: expect.stringContaining("trun") });
  });

  it.each([0, 1])("honors sidx v%i first_offset and all reference sizes", async version => {
    const reference = box("free", words(1));
    const index = box("sidx", words(version << 24, 7, 1, ...(version ? [0, 0, 0] : [0]), reference.length, 2,
      reference.length, 1, 0, 0x80000000 | reference.length, 1, 0));
    expect(await checkIndex(Buffer.concat([index, reference, reference, reference]))).toBeNull();
    expect(await checkIndex(Buffer.concat([index, reference, reference]))).toMatchObject({ reason: "incomplete_video", message: expect.stringContaining("sidx") });
  });

  it("allows genuinely advancing FFmpeg progress past the stall interval", async () => {
    const script = `
      let frame = 0;
      const t = setInterval(() => {
        process.stderr.write("frame=" + (++frame) + "\\nout_time_ms=" + frame * 100000 + "\\nprogress=continue\\n");
        if (frame === 9) clearInterval(t);
      }, 100)`;
    const result = await runDecoder(process.execPath, ["-e", script], { timeout: 600, timeoutMode: "stalled" });
    expect(interpretDecodeRun("video", result).verdict).toBe("decodable");
  });

  it("force-stops a stalled child even if it ignores SIGTERM", async () => {
    const marker = path.join(work, "child-pid");
    const script = `
      process.on("SIGTERM", () => {});
      process.stderr.on("error", () => {});
      require("fs").writeFileSync(${JSON.stringify(marker)}, String(process.pid));
      const timer = setInterval(() => process.stderr.write("frame=1\\nout_time_ms=1\\nprogress=continue\\n"), 50);
      setTimeout(() => { clearInterval(timer); require("fs").writeFileSync(${JSON.stringify(marker)}, "orphan"); }, 3000)`;
    const result = await runDecoder(process.execPath, ["-e", script], { timeout: 400, timeoutMode: "stalled" });
    expect(interpretDecodeRun("video", result)).toMatchObject({ verdict: "unverified", reason: "timeout" });
    const pid = Number(fs.readFileSync(marker, "utf8"));
    expect(pid).toBeGreaterThan(0);
    expect(() => process.kill(pid, 0)).toThrow();
  });
});

describe("ffmpeg's own words are recorded, not judged", () => {
  it("a picture that decoded with complaints is accepted and the raw message lands in the log", async () => {
    const stdout = "#format: frame checksums\n#dimensions 0: 512x512\n0, 0, 0, 1, 786432, 0a1b2c3d\n";
    const verdict = await verifyGeneratedMediaDecodes(
      { kind: "image", ...stage(png), contentType: "image/png" },
      { run: async () => ({ status: 0, signal: null, stdout, stderr: "[mjpeg @ 0x1] overread 8\n[mjpeg @ 0x1] unable to decode APP fields" }), resolveFfmpeg: () => "ffmpeg" },
    );
    expect(verdict.verdict).toBe("decodable");
    expect(logged.warn).toEqual([]);
    expect(logged.info).toHaveLength(1);
    expect(logged.info[0][1]).toBe("generated-media-decoded-with-warnings");
    expect(logged.info[0][2]).toMatchObject({ kind: "image", bytes: png.length, decoderMessage: expect.stringContaining("overread 8") });
  });

  it("a clean decode writes nothing", async () => {
    await decodes("image", png, "image/png");
    expect(logged.info).toEqual([]);
    expect(logged.warn).toEqual([]);
  });
});
