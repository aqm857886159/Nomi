// 点「停」以后，窗口这边真收得到吗——四条写（文稿、画布、时间轴、导出）加两条读，每条过一遍真的窗口隔离层。
// 2026-12-23：四条写把 AbortSignal 递过隔离层，到窗口那边只剩空壳（没有 aborted，也没有 throwIfAborted）。
// 停不下来谁都没发现；导出头一次真用它，Agent 导出就全断了。单测里两边在同一个世界，看不出来，所以这条要起真 Electron。
//
// 真的：electron/preload.ts、窗口侧协调器 projectCanvasReadSurface.ts、contextIsolation + sandbox。
// 假的：主进程那头只发请求、发取消；六条的执行者都一样——先 throwIfAborted，再等取消。
//
// 用法：node tests/ux/surface-cancel-across-bridge.walk.mjs（自己打包，不用先构建）
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { stationTimeout } from './_station-budget.mjs'

const need = createRequire(import.meta.url)
const { build } = createRequire(need.resolve('vite/package.json'))('esbuild')
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const root = makeTempDir('nomi-surface-cancel-')
const approved = { receiptProposalId: 'receipt-a', approvalId: 'approval-a', actionHash: 'action-a' }
const ROUTES = {
  documentWrite: ['registerDocumentWriteSource', { documentId: 'doc-a', operation: 'append', content: '一句' }],
  'canvasWrite:execute': ['registerCanvasWriteExecuteSource', { input: { operation: 'set_node_prompt', nodeId: 'node-a', prompt: '雨夜' }, ...approved }],
  timelineWrite: ['registerTimelineWriteSource', { input: { operation: 'undo_timeline_edit', changeId: 'timeline:v1:receipt-a', expectedRevision: 'revision-a' }, ...approved }],
  exportWrite: ['registerExportWriteSource', { input: { operation: 'export_timeline', expectedRevision: 'revision-a' }, ...approved }],
  timelineRead: ['registerTimelineReadSource', { input: { operation: 'preview_timeline', startFrame: 0, endFrame: 1 } }],
  assetRead: ['registerAssetReadSource', { input: { operation: 'get_media', assetId: 'asset-a' } }],
}

const page = `
  import { createProjectCanvasReadSurfaceCoordinator } from ${JSON.stringify(path.join(repoRoot, 'src/workbench/project/projectCanvasReadSurface.ts'))}
  const coordinator = createProjectCanvasReadSurfaceCoordinator({ getSurfaceBridge: () => window.nomiDesktop.surface, createSurfaceInstanceId: () => 'surface-a' })
  window.running = []
  for (const [route, [register]] of Object.entries(${JSON.stringify(ROUTES)})) coordinator[register](({ signal }) => {
    try { signal.throwIfAborted() } catch (error) { console.error(route + ' ' + error); throw error }
    window.running.push(route)
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  })
  window.opened = (async () => {
    const epoch = coordinator.beginHydration()
    await epoch.waitUntilSuspended()
    return epoch.commitCanvasRead('project-a')
  })()
`
const main = `
  const { app, BrowserWindow, ipcMain } = require('electron')
  const path = require('node:path')
  app.setPath('userData', path.join(__dirname, 'profile'))
  if (process.platform === 'darwin') app.setActivationPolicy('prohibited')
  const routes = ${JSON.stringify(ROUTES)}
  const binding = { version: 1, bindingId: 'binding-a', binding: { projectId: 'project-a', immutableProjectUuid: '00000000-0000-4000-8000-000000000001', projectGeneration: 1 },
    webContentsId: 1, processId: 2, frameRoutingId: 3, origin: 'file://', surfaceInstanceId: 'surface-a', portRevision: 1, nonce: 'nonce-a' }
  ipcMain.handle('nomi:surface:suspend', () => ({ ok: true, value: { suspension: { version: 1, suspensionId: 'suspension-a', surfaceInstanceId: 'surface-a', portRevision: 1, nonce: 'nonce-a' } } }))
  ipcMain.handle('nomi:surface:commitCanvasRead', () => ({ ok: true, value: { binding } }))
  void app.whenReady().then(async () => {
    const win = new BrowserWindow({ show: false, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false } })
    win.webContents.on('console-message', ({ message }) => console.error(message))
    await win.loadFile(path.join(__dirname, 'page.html'))
    await win.webContents.executeJavaScript('window.opened.then(() => true)')
    const replies = {}
    for (const [route, [, request]] of Object.entries(routes)) {
      const reply = new Promise((resolve) => ipcMain.once('nomi:surface:' + route + ':reply', (_event, payload) => resolve(payload)))
      win.webContents.send('nomi:surface:' + route + ':request', { requestId: route, binding, target: {}, preconditions: {}, ...request })
      // 执行者一进来就报错的话，这里已经有回话了；不再等它开始。
      const running = async () => {
        for (let tries = 0; tries < 200; tries += 1) {
          if (await win.webContents.executeJavaScript('window.running.includes(' + JSON.stringify(route) + ')')) return null
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
        return { error: { code: '10 秒没开始，请求没被认出来' } }
      }
      const early = await Promise.race([reply, running()])
      if (!early) win.webContents.send('nomi:surface:request:cancel', { requestId: route, binding })
      replies[route] = early ? { early: early.error } : (await reply).error
    }
    console.log('REPLIES ' + JSON.stringify(replies))
    app.quit()
  }).catch((error) => { console.error(error); app.exit(1) })
`

try {
  fs.writeFileSync(path.join(root, 'main.cjs'), main)
  fs.writeFileSync(path.join(root, 'page.html'), '<!doctype html><meta charset="utf-8"><script src="page.js"></script>')
  const shared = { bundle: true, logLevel: 'error', absWorkingDir: repoRoot, jsx: 'automatic', loader: { '.css': 'empty' } }
  await build({ ...shared, entryPoints: [path.join(repoRoot, 'electron/preload.ts')], outfile: path.join(root, 'preload.cjs'), platform: 'node', format: 'cjs', external: ['electron'] })
  await build({ ...shared, stdin: { contents: page, resolveDir: repoRoot, loader: 'ts' }, outfile: path.join(root, 'page.js'), platform: 'browser', format: 'iife', define: { 'import.meta.env': '{}' } })
  const child = spawn(need('electron'), [path.join(root, 'main.cjs')], { stdio: ['ignore', 'pipe', 'pipe'], timeout: stationTimeout({ operations: 4 }) })
  let out = '', err = ''
  child.stdout.on('data', (chunk) => { out += chunk })
  child.stderr.on('data', (chunk) => { err += chunk })
  await new Promise((resolve) => child.once('exit', resolve))
  const said = /^REPLIES (.*)$/m.exec(out)
  if (!said) throw new Error(`WALK FAIL: 没跑到最后\n${err.slice(-2_000)}`)
  const replies = JSON.parse(said[1])
  const deaf = Object.keys(ROUTES).filter((route) => replies[route]?.code !== 'capability_cancelled')
  if (deaf.length) throw new Error(`WALK FAIL: 这几条点了取消，窗口这边收不到：${JSON.stringify(Object.fromEntries(deaf.map((route) => [route, replies[route]])))}\n${err.slice(-2_000)}`)
  for (const route of Object.keys(ROUTES)) console.log(`  ✓ ${route}：点取消，窗口这边收得到，回的是「已取消」`)
} finally {
  cleanupTestTemp(root)
}
