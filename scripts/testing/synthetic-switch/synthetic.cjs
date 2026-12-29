'use strict'
// Electron main preload. Never retain or call the native capture implementation.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { app, desktopCapturer, nativeImage } = require('electron')
const env = process.env
assert(process.platform === 'win32' && process.type === 'browser' && !app.isReady())
assert(env.RUNNER_ENVIRONMENT==='github-hosted' && env.CI==='true')
assert(env.NOMI_E2E === '1' && env.NOMI_E2E_SYNTHETIC_CREDENTIAL_STORAGE === '1')
assert(env.NOMI_TEST_NETWORK_GUARD === '1' && !env.NOMI_INTAKE_ENDPOINT && !env.NOMI_INTAKE_TOKEN)
assert(/^\d+$/.test(env.SWITCH_PORT) && globalThis.__switchGuard().active)
const out = env.SWITCH_PRIVATE
assert.equal(fs.realpathSync.native(out), out)
const log = path.join(out, 'synthetic.jsonl')
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const width = 640, height = 360
// Opaque neutral tiles have identical BGRA and RGBA bytes. They survive a PNG round trip.
const pixels = Buffer.alloc(width * height * 4)
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  const v = ((x >> 5) * 17 + (y >> 5) * 29 + 51) % 256
  pixels.writeUInt32LE(0xff000000 + v * 0x010101, (y * width + x) * 4)
}
const pixelSha256 = sha(pixels)
let armed = false, calls = 0, denied = 0, hold
app.once('before-quit',()=>{if(hold)hold.reject(new Error('No release after switching projects'))})
function record(kind, extra = {}) {
  const row = {kind, pid: process.pid, at: Date.now(), width, height, pixelSha256, calls, denied, ...extra}
  fs.appendFileSync(log, JSON.stringify(row) + '\n', {flag:kind === 'sealed' ? 'wx' : 'a'})
  return row
}
function sealed(handle) {
  const d = Object.getOwnPropertyDescriptor(desktopCapturer, 'getSources')
  assert(handle === desktopCapturer && require('electron').desktopCapturer === desktopCapturer)
  assert(d && d.value === synthetic && !d.writable && !d.configurable)
  const guard = globalThis.__switchGuard()
  assert(guard.active && !guard.quietViolations.length && !denied)
}
async function synthetic(options) {
  try {
    sealed(desktopCapturer)
    assert(armed && calls < 2 && options?.types?.length === 1 && options.types[0] === 'screen')
    for (const key of ['width', 'height']) {
      const n = options.thumbnailSize?.[key]
      assert(Number.isSafeInteger(n) && n > 0)
    }
    const thumbnail = nativeImage.createFromBitmap(Buffer.from(pixels), {width, height, scaleFactor: 1})
    assert(!thumbnail.isEmpty() && sha(thumbnail.toBitmap()) === pixelSha256)
    calls++
    if (calls === 2) {
      // Delay only the fake source. The application must reject a stale project binding itself.
      hold = Promise.withResolvers()
      record('held')
      await hold.promise
      hold = undefined
      sealed(desktopCapturer)
    }
    record('issued', { pngSha256: sha(thumbnail.toPNG()) })
    return [{ display_id:'7001', name:'synthetic-screen', id:'screen:7001:0', thumbnail }]
  } catch (error) {
    denied++
    record('denied')
    throw error
  }
}
Object.defineProperty(desktopCapturer, 'getSources', {value: synthetic, writable:false, configurable:false})
sealed(desktopCapturer)
record('sealed', { beforeReady: !app.isReady(), port: env.SWITCH_PORT })
Object.defineProperty(globalThis, '__switchCapture', {value(handle, action) {
  sealed(handle)
  assert(app.isReady() && path.resolve(app.getPath('userData')) === env.NOMI_ELECTRON_USER_DATA_DIR)
  if (action === 'arm') {
    assert(!armed && calls === 0)
    armed = true
  } else if (action === 'held') {
    return Boolean(armed && calls === 2 && hold)
  } else if (action === 'release') {
    assert(armed && calls === 2 && hold)
    const event = record('release')
    hold.resolve()
    return event
  } else {
    assert(action === 'end' && armed && !hold && calls === 2)
    armed = false
  }
  return record(action)
}, configurable:false, writable:false})
