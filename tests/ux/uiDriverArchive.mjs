// 常驻驱动（ui.mjs / ui-driver.mjs）的证据归档边界：
// 隔离实例退出删临时目录之前，把 user-data/logs/** 与 projects/**/.nomi/runs/** 拷进证据目录（out），
// 避免排障 / 审计用的原始日志与 run.json 随 tempRoot 一起丢失。
import fs from 'node:fs'
import path from 'node:path'

export const LOGS_ARCHIVE_SUBDIR = 'logs'
export const RUNS_ARCHIVE_SUBDIR = 'runs-archive'

const SKIP_PROJECT_SCAN_DIRS = new Set(['node_modules', '.git'])
const MAX_COLLISION_ATTEMPTS = 10_000

function isDirectorySafe(dir) {
  if (!dir) return false
  try {
    return fs.statSync(dir).isDirectory()
  } catch {
    return false
  }
}

function isSameOrInside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

function sameFileBytes(fileA, fileB) {
  try {
    const statA = fs.statSync(fileA)
    const statB = fs.statSync(fileB)
    if (!statA.isFile() || !statB.isFile() || statA.size !== statB.size) return false
    return Buffer.compare(fs.readFileSync(fileA), fs.readFileSync(fileB)) === 0
  } catch {
    return false
  }
}

/** 落到 destRoot/<relPath>；同名且内容一致则幂等跳过，同名但内容不同则加后缀避免覆盖已有证据。 */
function resolveArchiveDestination(destRoot, relPath, srcFile) {
  const target = path.join(destRoot, relPath)
  if (!fs.existsSync(target)) return { action: 'copy', target }
  if (sameFileBytes(srcFile, target)) return { action: 'skip', target }
  const parsed = path.parse(target)
  for (let index = 1; index <= MAX_COLLISION_ATTEMPTS; index += 1) {
    const candidate = path.join(parsed.dir, `${parsed.name}.archived-${index}${parsed.ext}`)
    if (!fs.existsSync(candidate)) return { action: 'copy', target: candidate }
    if (sameFileBytes(srcFile, candidate)) return { action: 'skip', target: candidate }
  }
  throw new Error(`archive destination collision limit reached for ${relPath}`)
}

function copyTreeFiles(sourceDir, baseDir, destRoot, onCopied, recordWarning) {
  if (!isDirectorySafe(sourceDir)) return
  if (isSameOrInside(sourceDir, destRoot)) {
    recordWarning(`skip archive overlap: ${destRoot} is inside ${sourceDir}`)
    return
  }
  let entries
  try {
    entries = fs.readdirSync(sourceDir, { withFileTypes: true })
  } catch (error) {
    recordWarning(`read dir failed (${sourceDir}): ${String(error?.message || error)}`)
    return
  }
  for (const entry of entries) {
    const full = path.join(sourceDir, entry.name)
    if (entry.isDirectory()) {
      copyTreeFiles(full, baseDir, destRoot, onCopied, recordWarning)
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full)
      try {
        const resolved = resolveArchiveDestination(destRoot, rel, full)
        if (resolved.action === 'skip') continue
        fs.mkdirSync(path.dirname(resolved.target), { recursive: true })
        fs.copyFileSync(full, resolved.target)
        onCopied()
      } catch (error) {
        recordWarning(`copy failed (${rel}): ${String(error?.message || error)}`)
      }
    }
  }
}

function archiveProjectRuns(searchRoot, baseDir, destRoot, onCopied, recordWarning) {
  if (!isDirectorySafe(searchRoot)) return
  if (isSameOrInside(searchRoot, destRoot)) {
    recordWarning(`skip archive overlap: ${destRoot} is inside ${searchRoot}`)
    return
  }
  let entries
  try {
    entries = fs.readdirSync(searchRoot, { withFileTypes: true })
  } catch (error) {
    recordWarning(`read dir failed (${searchRoot}): ${String(error?.message || error)}`)
    return
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || SKIP_PROJECT_SCAN_DIRS.has(entry.name)) continue
    const full = path.join(searchRoot, entry.name)
    if (entry.name === '.nomi') {
      const runsDir = path.join(full, 'runs')
      if (isDirectorySafe(runsDir)) {
        copyTreeFiles(runsDir, baseDir, destRoot, onCopied, recordWarning)
      }
      continue
    }
    archiveProjectRuns(full, baseDir, destRoot, onCopied, recordWarning)
  }
}

// 把隔离实例的 user-data/logs 与 projects/<proj>/.nomi/runs 归档到证据目录 out 下：
//   · <userDataDir>/logs -> <out>/logs
//   · <projectsDir>/<proj>/.nomi/runs -> <out>/runs-archive
// 缺目录 / 部分缺失 / 单个文件不可读都不抛错，尽量拷贝其余文件并记录告警。
export function archiveDriverEvidence({
  tempRoot = null,
  out = null,
  userDataDir = null,
  projectsDir = null,
  onWarning = null,
} = {}) {
  const summary = {
    logsCopied: 0,
    runsCopied: 0,
    logsDir: out ? path.join(out, LOGS_ARCHIVE_SUBDIR) : null,
    runsDir: out ? path.join(out, RUNS_ARCHIVE_SUBDIR) : null,
    errors: [],
  }
  if (!out) return summary

  const recordWarning = (message) => {
    summary.errors.push(message)
    try {
      onWarning?.(message)
    } catch { /* ignore warning sink failure */ }
  }

  const resolvedUserDataDir = userDataDir || (tempRoot ? path.join(tempRoot, 'user-data') : null)
  const resolvedProjectsDir = projectsDir || (tempRoot ? path.join(tempRoot, 'projects') : null)
  const sourceLogsDir = resolvedUserDataDir ? path.join(resolvedUserDataDir, 'logs') : null

  if (sourceLogsDir && isDirectorySafe(sourceLogsDir)) {
    copyTreeFiles(sourceLogsDir, sourceLogsDir, summary.logsDir, () => {
      summary.logsCopied += 1
    }, recordWarning)
  }

  if (resolvedProjectsDir && isDirectorySafe(resolvedProjectsDir)) {
    archiveProjectRuns(resolvedProjectsDir, resolvedProjectsDir, summary.runsDir, () => {
      summary.runsCopied += 1
    }, recordWarning)
  }

  const oldUserDir = tempRoot ? path.join(tempRoot, 'old-user') : null
  if (
    oldUserDir
    && isDirectorySafe(oldUserDir)
    && (!resolvedProjectsDir || path.resolve(oldUserDir) !== path.resolve(resolvedProjectsDir))
  ) {
    archiveProjectRuns(oldUserDir, tempRoot, summary.runsDir, () => {
      summary.runsCopied += 1
    }, recordWarning)
  }

  return summary
}

/**
 * 隔离临时目录的唯一收尾边界：先归档日志与 run.json，再执行清理。
 * 无论归档是否发生异常，都会继续清理 `tempRoot`，不阻断 `down()` 收尾。
 */
export function archiveAndCleanupTempRoot({
  tempRoot = null,
  out = null,
  userDataDir = null,
  projectsDir = null,
  cleanup = (dir) => fs.rmSync(dir, { recursive: true, force: true }),
  onWarning = null,
} = {}) {
  let summary = {
    logsCopied: 0,
    runsCopied: 0,
    logsDir: out ? path.join(out, LOGS_ARCHIVE_SUBDIR) : null,
    runsDir: out ? path.join(out, RUNS_ARCHIVE_SUBDIR) : null,
    errors: [],
  }
  try {
    if (out && (tempRoot || userDataDir || projectsDir)) {
      summary = archiveDriverEvidence({ tempRoot, out, userDataDir, projectsDir, onWarning })
    }
  } catch (error) {
    const message = String(error?.message || error)
    summary.errors.push(message)
    try {
      onWarning?.(message)
    } catch { /* ignore warning sink failure */ }
  } finally {
    if (tempRoot) {
      try {
        cleanup(tempRoot)
      } catch (error) {
        const message = `cleanup tempRoot failed (${tempRoot}): ${String(error?.message || error)}`
        summary.errors.push(message)
        try {
          onWarning?.(message)
        } catch { /* ignore warning sink failure */ }
      }
    }
  }
  return summary
}
