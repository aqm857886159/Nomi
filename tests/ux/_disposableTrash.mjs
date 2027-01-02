import fs from 'node:fs'
import path from 'node:path'

// 唯一的例外：自己建一个一次性磁盘映像当项目所在的盘，真删、真还原，用完卸载删掉——映像卷有自己的废纸篓，
// 用户真实的废纸篓一个字节都不碰。新增例外要在这里写清理由。
export const HERMETIC_REAL_TRASH = new Map([
  ['tests/system/real-trash-roundtrip.mjs', '一次性磁盘映像卷上的废纸篓，收尾断言它是空的'],
])
export const DISPOSABLE_TRASH_WALKS = new Map([
  ['tests/ux/asset-liveness-storyboard-ref.walk.mjs', '版本删除后再经素材库真删的闭环：macOS 项目放在一次性 APFS 映像卷，核对该卷自己的 .Trashes；退出时卸载；其它系统本机跳过'],
  ['tests/ux/asset-library-interactions.walk.mjs', 'macOS 上两个测试项目放在一次性磁盘映像卷上（它自己的废纸篓，⑤ 核对文件进了那里，收尾卸载）；CI 的 runner 用完即毁；其它系统本机跑跳过 ⑤⑥ 真删'],
])

// 只给上述脚本在这次启动创建的临时项目根签发一次范围。普通走查、未知调用方、非隔离和本机 CI=1 不发。
export function disposableTrashScope(caller, projectsDir, tempRoot) {
  if (!projectsDir || !tempRoot || !(HERMETIC_REAL_TRASH.has(caller) || DISPOSABLE_TRASH_WALKS.has(caller))) return ''
  const parent = path.dirname(projectsDir)
  if (!['projects', 'projects with spaces'].includes(path.basename(projectsDir))) return ''
  const identity = fs.lstatSync(projectsDir, { bigint: true })
  if (!identity.isDirectory() || identity.ino === 0n) return ''
  const root = fs.realpathSync.native(projectsDir)
  if (process.platform === 'darwin') {
    const expected = ['NomiTrashRoundtrip', 'NomiLivenessWalk', 'NomiAssetWalk'].map(prefix => '/Volumes/' + prefix + '-' + process.pid)
    if (!expected.includes(parent) || root !== projectsDir || identity.dev === fs.statSync('/Volumes', { bigint: true }).dev) return ''
  } else {
    if (!DISPOSABLE_TRASH_WALKS.has(caller) || process.env.RUNNER_ENVIRONMENT !== 'github-hosted'
      || process.env.GITHUB_ACTIONS !== 'true' || process.env.CI !== 'true') return ''
    if (parent !== tempRoot || path.dirname(root) !== fs.realpathSync.native(tempRoot)) return ''
  }
  return JSON.stringify({ root, base: projectsDir, dev: String(identity.dev), ino: String(identity.ino) })
}
