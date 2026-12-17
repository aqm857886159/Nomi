// Preload in the two real CLI processes. Only the Electron launch is substituted.
import fs from 'node:fs'
import path from 'node:path'
import { registerHooks } from 'node:module'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './_launchApp.mjs' && context.parentURL?.endsWith('/ui-driver.mjs')) {
      return { url: import.meta.url, shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
})

export async function launchNomiApp() {
  // 驱动每条命令开头先取活窗口（_liveWindow.mjs）：替身也要像真 ElectronApplication 一样列得出窗口。
  const win = { on() {}, isClosed: () => false, url: () => 'file:///index.html#/', async waitForLoadState() {}, async waitForTimeout() {} }
  return {
    app: { process: () => process, on() {}, windows: () => [win] },
    win,
    async close() {},
  }
}
export function exitIfWalkSkipped(error) { throw error }
export function cleanupTempRoot(root) { if (root) fs.rmSync(root, { recursive: true, force: true }) }

const dir = process.env.NOMI_UI_DIR
const jsonFiles = ['req.json', 'res.json', 'state.json']
const write = fs.writeFileSync
function recordFirstVisible(name, bytes) {
  const snapshot = path.join(dir, 'first-' + name)
  try {
    write(snapshot, bytes, { flag: 'wx' })
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error
  }
}
// Force a read between open/truncate and write. The reader sees no partial JSON
// when the writer stages elsewhere. This schedule needs only one small message.
fs.writeFileSync = function (file, data, ...options) {
  if (typeof file === 'string' && path.dirname(file) === dir && jsonFiles.includes(path.basename(file))) {
    write(file, '', ...options)
    recordFirstVisible(path.basename(file), fs.readFileSync(file))
  }
  return write(file, data, ...options)
}

const rename = fs.renameSync
fs.renameSync = function (source, target) {
  if (path.dirname(target) !== dir || !jsonFiles.includes(path.basename(target))) return rename(source, target)
  if (process.env.NOMI_TEST_CRASH_AT_STATE === '1') process.kill(process.pid, 'SIGKILL')
  // Record only the first visible inode bytes so a later rename cannot mask an earlier partial write.
  recordFirstVisible(path.basename(target), fs.readFileSync(source))
  return rename(source, target)
}
