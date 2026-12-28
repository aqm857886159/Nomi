/**
 * 本地转写 —— 引擎吃的那种声音：16k 单声道 16 位。
 *
 * whisper 内部就是这个采样率，给更高的只是更大。裸 PCM 好切（一秒固定这么多字节），
 * 送进引擎前才补上 wav 的头。
 */
import { spawn } from "node:child_process";
import { ensureExecutable } from "../export/ensureExecutable";
import { localSpeechFailure } from "./localSpeechErrors";
import type { Span } from "./localSpeechSegments";

const SAMPLE_RATE = 16_000;
const BYTES_PER_SAMPLE = 2;
const bytesAt = (seconds: number) => Math.round(seconds * SAMPLE_RATE) * BYTES_PER_SAMPLE;

export const secondsOf = (pcm: Uint8Array): number => pcm.byteLength / BYTES_PER_SAMPLE / SAMPLE_RATE;
export const cut = (pcm: Buffer, { start, end }: Span): Buffer => pcm.subarray(bytesAt(start), bytesAt(end));

export function wavOf(pcm: Uint8Array): Buffer {
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + pcm.byteLength, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); // PCM
  head.writeUInt16LE(1, 22); // 单声道
  head.writeUInt32LE(SAMPLE_RATE, 24);
  head.writeUInt32LE(SAMPLE_RATE * BYTES_PER_SAMPLE, 28);
  head.writeUInt16LE(BYTES_PER_SAMPLE, 32);
  head.writeUInt16LE(BYTES_PER_SAMPLE * 8, 34);
  head.write("data", 36);
  head.writeUInt32LE(pcm.byteLength, 40);
  return Buffer.concat([head, pcm]);
}

/** 跑一次 ffmpeg：交回它写出来的声音和写在 stderr 里的日志。 */
export function runFfmpeg(ffmpegPath: string, args: string[]): Promise<{ sound: Buffer; log: string }> {
  return new Promise((resolve, reject) => {
    ensureExecutable(ffmpegPath);
    const child = spawn(ffmpegPath, args, { windowsHide: true });
    const sound: Buffer[] = [];
    let log = "";
    child.stdout?.on("data", (chunk: Buffer) => sound.push(chunk));
    child.stderr?.on("data", (chunk) => { log += String(chunk); });
    child.on("error", (error) => reject(localSpeechFailure("audio-unreadable", error.message)));
    child.on("close", (code) => {
      if (code === 0) resolve({ sound: Buffer.concat(sound), log });
      else reject(localSpeechFailure("audio-unreadable", `ffmpeg exit ${code}: ${log.trim().slice(-200)}`));
    });
  });
}

/** 从音轨里取一段出来。 */
export async function soundOf(ffmpegPath: string, inputPath: string, span: Span): Promise<Buffer> {
  const { sound } = await runFfmpeg(ffmpegPath, [
    "-ss", span.start.toFixed(3),
    "-t", (span.end - span.start).toFixed(3),
    "-i", inputPath,
    "-vn",
    "-ac", "1",
    "-ar", String(SAMPLE_RATE),
    "-f", "s16le",
    "-",
  ]);
  return sound;
}
