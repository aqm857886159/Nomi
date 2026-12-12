// Exercise Chromium's real paused decoder and the production Canvas2D compositor.
// The fixture generator only encodes three solid source frames, never the timeline.
import { writeFileSync } from 'node:fs'
import { cpus, loadavg } from 'node:os'
import { parseArgs } from 'node:util'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { chromium } from 'playwright'
import ffmpeg from '@ffmpeg-installer/ffmpeg'

const { values } = parseArgs({ options: { runs: { type: 'string' }, out: { type: 'string' } } })
const underLoad = () => loadavg()[0] >= cpus().length
const busyAtStart = underLoad()
const runs = Number(values.runs ?? 1)
const responseMs = Array(runs).fill(0)
const failures = []
const entry = fileURLToPath(new URL('../../src/workbench/export/timelineWebmExport.ts', import.meta.url))
const bundle = await build({
  configFile: false, logLevel: 'error', define: { 'process.env.NODE_ENV': '"production"' },
  build: { lib: { entry, formats: ['iife'], name: 'framesApi' }, write: false },
})
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  await page.addScriptTag({ content: bundle[0].output[0].code })
  for (const fps of [30, 60]) {
    const bytes = execFileSync(ffmpeg.path, [
      '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', '64x64', '-r', String(fps),
      '-i', 'pipe:0', '-c:v', 'libvpx', '-pix_fmt', 'yuv420p', '-f', 'webm', 'pipe:1',
    ], { input: Buffer.from([0, 1, 2].flatMap(channel => Array.from({ length: 64 * 64 * 3 }, (_, i) => i % 3 === channel ? 255 : 0))) })
    const results = await page.evaluate(async ({ fps, src, runs }) => {
      const signal = new AbortController().signal
      const clip = { id: 'a', type: 'video', startFrame: 0, endFrame: 3, offsetStartFrame: 0, url: src }
      const timeline = { fps, tracks: [{ type: 'video', clips: [clip] }], textClips: [] }
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      const samples = []
      for (let index = 0; index < runs * 3; index++) {
        const frame = index % 3
        const start = performance.now()
        const { image } = await window.framesApi.renderTimelineFrame(timeline, frame, '16:9', signal)
        const elapsed = performance.now() - start
        const decoded = new Image()
        decoded.src = 'data:image/jpeg;base64,' + image.data
        await decoded.decode()
        ctx.drawImage(decoded, decoded.width / 2, decoded.height / 2, 1, 1, 0, 0, 1, 1)
        samples.push({ elapsed, rgb: [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3) })
      }
      return samples
    }, { fps, runs, src: 'data:video/webm;base64,' + bytes.toString('base64') })
    console.log({ fps, samples: JSON.stringify(results) })
    if (results.length !== runs * 3) {
      throw new Error(`Expected ${runs * 3} decoded frame samples at ${fps} fps, got ${results.length}`)
    }
    results.forEach(({ rgb, elapsed }, index) => {
      const frame = index % 3
      if (frame === 0 && rgb.every(v => v > 200)) {
        failures.push(`blank white first frame at ${fps} fps: ${JSON.stringify(rgb)}`)
      } else if (!rgb.every((value, i) => i === frame ? value > 220 : value < 40)) {
        failures.push(`wrong RGB sample at ${fps} fps frame ${frame}: ${JSON.stringify(rgb)}`)
      }
      const run = Math.floor(index / 3)
      responseMs[run] = Math.max(responseMs[run], elapsed)
    })
  }
  if (failures.length > 0) {
    throw new Error(`Timeline frame readback mismatches (${failures.length}):\n${failures.join('\n')}`)
  }
} finally {
  await browser.close()
}
if (values.out) {
  const noisy = busyAtStart || underLoad()
  writeFileSync(values.out, JSON.stringify({ runs, noisy, metrics: { response: responseMs } }))
}
