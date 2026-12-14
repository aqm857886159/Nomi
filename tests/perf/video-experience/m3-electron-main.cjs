/* global module, process, __dirname, console, Response, URL, Buffer, setTimeout */
const { app, BrowserWindow, protocol } = module.require('electron')
const { randomUUID } = module.require('node:crypto')
const fs = module.require('node:fs')
const path = module.require('node:path')

const dir = process.env.VIDEO_PROBE_ROOT
const runs = Number(process.env.VIDEO_PROBE_RUNS)
const runId = randomUUID()
app.setPath('userData', dir)
app.setPath('sessionData', dir)
app.commandLine.appendSwitch('disable-background-networking')
protocol.registerSchemesAsPrivileged([{ scheme: 'video-probe', privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true,
} }])

function registerLocalMedia(session) {
  const frameSize = 1920 * 1080 * 1.5
  session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, done) => done({ cancel: true }))
  session.protocol.handle('video-probe', ({ url }) => {
    const request = new URL(url)
    if (request.hostname !== 'local') return new Response(null, { status: 403 })
    if (request.pathname === '/') return new Response(fs.readFileSync(path.join(__dirname, 'm3-probe.html')),
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
    if (request.pathname === '/sample') return new Response(fs.readFileSync(path.join(dir, 'probe-3s.mp4')),
      { headers: { 'Content-Type': 'video/mp4' } })
    const match = /^\/raw\/([0-9]{1,2})$/.exec(request.pathname)
    if (!match || +match[1] >= 90) return new Response(null, { status: 404 })
    const fd = fs.openSync(path.join(dir, 'lossless.i420'), 'r')
    try {
      const bytes = Buffer.allocUnsafe(frameSize)
      if (fs.readSync(fd, bytes, 0, frameSize, +match[1] * frameSize) !== frameSize) throw new Error('short_frame')
      return new Response(bytes)
    } finally {
      fs.closeSync(fd)
    }
  })
}

// A preference, a vendor ID and even a working encoder do not prove a hardware encode.
// Only count implementation-specific encode trace events during this isolated encode.
async function traceEncoder(contents, hardware) {
  const debug = contents.debugger
  const events = new Set()
  try {
    const gpu = await app.getGPUInfo('complete')
    const devices = gpu.gpuDevice ?? []
    hardware.integrated = devices.length === 1 && devices[0].vendorId === 0x8086 &&
      /\b(?:UHD|Iris|HD Graphics)\b/i.test(devices[0].deviceString || gpu.auxAttributes?.glRenderer || '')
    hardware.adapters = devices.map(d => ({ vendorId: d.vendorId, deviceId: d.deviceId, active: d.active,
      driverVersion: d.driverVersion?.match(/^[\d.]+/)?.[0] }))
    debug.attach()
    const { promise: complete, resolve: finish } = Promise.withResolvers()
    debug.on('message', (_, method, params) => {
      if (method === 'Tracing.tracingComplete') finish()
      if (method !== 'Tracing.dataCollected') return
      for (const item of params.value) {
        if (/^(D3D12VideoEncodeAccelerator|D3D12VideoEncoderDelegate|D3D12VideoEncoderWrapper)::Encode(?:Task|Frame)?$/.test(item.name)) {
          events.add(item.name)
        }
      }
    })
    await debug.sendCommand('Tracing.start', { categories: 'media,gpu,disabled-by-default-media',
      transferMode: 'ReportEvents' })
    return async () => {
      try {
        await debug.sendCommand('Tracing.end')
        await Promise.race([complete, new Promise(resolve => setTimeout(resolve, 3000))])
        hardware.events = [...events]
        if (events.size > 0) hardware.status = 'verified'
      } catch {
        hardware.status = 'hardware_unverified'
      } finally {
        if (debug.isAttached()) debug.detach()
      }
    }
  } catch {
    if (debug.isAttached()) debug.detach()
    hardware.traceUnavailable = true
    return null
  }
}

async function probe() {
  await app.whenReady()
  const win = new BrowserWindow({
    show: false, focusable: false, width: 1920, height: 1080,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false,
      backgroundThrottling: false, partition: 'video-probe-' + runId },
  })
  const contents = win.webContents
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', event => event.preventDefault())
  registerLocalMedia(contents.session)
  try {
    await win.loadURL('video-probe://local/')
    const tracks = JSON.parse(fs.readFileSync(path.join(dir, 'tracks.json'), 'utf8'))
    const run = (fn, ...args) => contents.executeJavaScript(`window.probe.${fn}(...${JSON.stringify(args)})`)
    const result = await run('play', tracks, runs)
    result.backgroundThrottling = contents.getBackgroundThrottling()
    result.electron = process.versions.electron
    result.chromium = process.versions.chrome
    result.hardware = { status: 'hardware_unverified', integrated: false }
    const endTrace = await traceEncoder(contents, result.hardware)
    try {
      result.encode = await run('encode')
    } finally {
      await endTrace?.()
    }
    const video = result.encode.video
    if (video.status === 'passed') {
      fs.writeFileSync(path.join(dir, 'wc.h264'), Buffer.concat(video.chunks.map(s => Buffer.from(s, 'base64'))))
      delete video.chunks
    }
    fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(result))
  } finally {
    if (!win.isDestroyed()) win.destroy()
  }
}

probe().then(() => app.exit(0), (error) => { console.error(error?.stack || error); app.exit(1) })
