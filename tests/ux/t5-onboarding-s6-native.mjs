// Playwright's Electron driver (and Playwright 1.66+ connectOverCDP, which unconditionally
// sends Emulation.setFocusEmulationEnabled even with noDefaults: true) pins the renderer
// in the focused/visible state. Relay the loopback CDP socket without that one command so
// the two runs measure Chromium's real native page visibility events on hide/restore.
import path from 'node:path'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { chromium } from 'playwright'
import WebSocket, { WebSocketServer } from 'ws'
import { stationTimeout } from './_station-budget.mjs'
import { buildWorld } from './_world.mjs'
import { buildNomiLaunchEnv, CREDENTIAL_STORAGE_MODULE, prepareCredentialSource, prepareHostConfigDir,
  prepareLocalStorageSeed, repoRoot, spawnQuietElectron } from './_launchApp.mjs'

async function startFocusPassThroughCdpRelay(upstreamEndpoint) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  const sockets = new Set()
  server.on('connection', (client) => {
    const upstream = new WebSocket(upstreamEndpoint)
    sockets.add(client)
    sockets.add(upstream)
    const pending = []
    const forward = (text) => {
      if (upstream.readyState === WebSocket.OPEN) upstream.send(text)
      else pending.push(text)
    }
    upstream.on('open', () => {
      for (const text of pending.splice(0)) upstream.send(text)
    })
    upstream.on('message', (data) => {
      if (client.readyState === WebSocket.OPEN) client.send(data.toString())
    })
    client.on('message', (data) => {
      const text = data.toString()
      try {
        const msg = JSON.parse(text)
        if (msg?.method === 'Emulation.setFocusEmulationEnabled' && typeof msg.id === 'number') {
          if (client.readyState === WebSocket.OPEN) {
            client.send(JSON.stringify({ id: msg.id, ...(msg.sessionId ? { sessionId: msg.sessionId } : {}), result: {} }))
          }
          return
        }
      } catch { /* forward raw payload */ }
      forward(text)
    })
    const teardown = () => {
      sockets.delete(client)
      sockets.delete(upstream)
      if (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING) client.close()
      if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) upstream.close()
    }
    client.on('close', teardown)
    client.on('error', teardown)
    upstream.on('close', teardown)
    upstream.on('error', teardown)
  })
  const address = server.address()
  const { pathname } = new URL(upstreamEndpoint)
  return {
    endpoint: `ws://127.0.0.1:${address.port}${pathname}`,
    close: async () => {
      for (const socket of sockets) socket.terminate()
      sockets.clear()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

export async function launchVisibilityWalk({ initialLocalStorage, env, viewportSize, mainRequire }) {
  const world = buildWorld({ projects: [] })
  const hostConfigDir = path.join(world.rootDir, 'host-config')
  prepareHostConfigDir(hostConfigDir)
  const credential = prepareCredentialSource({ ...world, isolate: true, explicit: true, env, args: [] })
  const child = spawnQuietElectron([
    '-r', CREDENTIAL_STORAGE_MODULE, '-r', path.join(repoRoot, 'tests/ux/t5-onboarding-s6-visibility.cjs'), ...mainRequire.flatMap((file) => ['-r', file]),
    ...prepareLocalStorageSeed(world.rootDir, initialLocalStorage), '.', ...credential.args,
    '--remote-debugging-port=0', '--user-data-dir=' + world.userDataDir,
  ], { cwd: repoRoot, stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    env: buildNomiLaunchEnv({ ...world, hostConfigDir, capabilityDir: path.join(world.rootDir, 'capability'),
      extraEnv: credential.env, fixtureCredentials: true }) })
  const exited = once(child, 'exit')
  let browser
  let relay
  const close = async () => {
    try { await browser?.close() } finally {
      try { await relay?.close() } finally {
        if (child.exitCode === null && child.signalCode === null) child.kill()
        await exited
        world.cleanup()
      }
    }
  }
  try {
    const lines = createInterface({ input: child.stderr })
    const endpoint = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => lines.close(), stationTimeout({ operations: 2 }))
      lines.on('line', (line) => {
        const match = /^DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[\w-]+)$/.exec(line)
        if (match) { resolve(match[1]); lines.close() }
      })
      lines.once('close', () => {
        clearTimeout(timeout)
        reject(new Error('Electron did not announce its loopback DevTools endpoint'))
      })
    })
    child.stderr.resume()
    relay = await startFocusPassThroughCdpRelay(endpoint)
    browser = await chromium.connectOverCDP(relay.endpoint, { noDefaults: true })
    const context = browser.contexts()[0]
    const win = context.pages()[0] ?? await context.waitForEvent('page')
    await win.setViewportSize(viewportSize)
    return { win, close, nativeVisibility: (action) => child.send(action) }
  } catch (error) { await close(); throw error }
}
