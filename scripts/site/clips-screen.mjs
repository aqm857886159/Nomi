// 认一个成片画面上的字：开头、每一秒、正中、结尾各取一帧。判什么算红在 ../marketing/library/clip-screen.mjs。
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { modelKey } from '../marketing/library/clip-screen.mjs'
import { probe, sha256File } from './clips-media.mjs'

const SOURCE = fileURLToPath(new URL('clips-ocr.swift', import.meta.url))

function ocrBinary(workdir) {
  if (process.platform !== 'darwin') throw new Error('认画面上的字要在 macOS 上跑（用系统自带的 Vision）')
  const binary = path.join(workdir, `clips-ocr-${sha256File(SOURCE).slice(0, 12)}`)
  if (!existsSync(binary)) {
    mkdirSync(workdir, { recursive: true })
    execFileSync('swiftc', ['-O', SOURCE, '-o', binary], { stdio: ['ignore', 'ignore', 'inherit'] })
  }
  return binary
}

export function frameTimes(duration) {
  const times = [0.3, duration / 2, duration - 0.3]
  for (let second = 1; second < duration - 0.6; second += 1) times.push(second)
  return [...new Set(times.map((time) => Number(time.toFixed(1))))].sort((a, b) => a - b)
}

/** 返回清单里 screen 字段的值。 */
export function readClipScreen(file, workdir) {
  const binary = ocrBinary(workdir)
  const times = frameTimes(probe(file).duration)
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nomi-clip-frames-'))
  try {
    const frames = times.map((time) => {
      const png = path.join(dir, `${time}.png`)
      execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-ss', String(time), '-i', file, '-frames:v', '1', png])
      return png
    })
    const results = execFileSync(binary, frames, { encoding: 'utf8' }).trim().split('\n').map((line) => JSON.parse(line))
    const seen = new Map()
    results.forEach((texts, index) => {
      for (const text of texts) {
        const key = modelKey(text)
        if (key && !seen.has(key)) seen.set(key, [times[index], text])
      }
    })
    return { sha256: sha256File(file), names: [...seen.values()] }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
