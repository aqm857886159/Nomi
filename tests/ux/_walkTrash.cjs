// 走查主进程的第一道文件保护。产品入口、桥和菜单用的都是同一个 Electron shell。
const { shell } = module.require('electron')
const fs = module.require('node:fs')
const path = module.require('node:path')
const scope = process.env.NOMI_WALK_TRASH_SCOPE ? JSON.parse(process.env.NOMI_WALK_TRASH_SCOPE) : null
delete process.env.NOMI_WALK_TRASH_SCOPE
const move = shell.trashItem.bind(shell)
const projectsDir = process.env.NOMI_PROJECTS_DIR

function below(root, target) {
  const rel = path.relative(root, target)
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)
}

function admitted(target) {
  if (!scope || scope.base !== projectsDir || typeof target !== 'string' || !path.isAbsolute(target) || !below(scope.base, target)) return false
  const root = fs.lstatSync(scope.base, { bigint: true })
  if (!root.isDirectory() || String(root.dev) !== scope.dev || String(root.ino) !== scope.ino) return false
  const entry = fs.lstatSync(target, { bigint: true })
  if (entry.isSymbolicLink() || String(entry.dev) !== scope.dev) return false
  const real = fs.realpathSync.native(target)
  return below(scope.root, real) && real === path.join(scope.root, path.relative(scope.base, target))
}

// 修改实际对象，早于任何走查自备模块。安装失败直接拦启动，拒绝时不带路径，也不谎报删除成功。
Object.defineProperty(shell, 'trashItem', {
  configurable: false, writable: false,
  async value(target) {
    if (!admitted(target)) throw Object.assign(new Error('System trash is unavailable in this walk'), { code: 'NOMI_WALK_TRASH_BLOCKED' })
    return move(target)
  },
})
