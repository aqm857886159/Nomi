import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { verifyBuild } from '../../scripts/package-build-stamp.mjs'

function artifactsExist(repoRoot, requiredArtifacts) {
  return requiredArtifacts.every((rel) => fs.existsSync(path.isAbsolute(rel) ? rel : path.join(repoRoot, rel)))
}

/**
 * 构建戳只有一个主人：`package-build-stamp.mjs`（dist 与 dist-electron 同一个 build-stamp.json）。
 * 这里不再另记一份戳——另记的那份在干净检出里必然缺失，量具一重建就把主戳抹掉，
 * 后面所有走真 Electron 的场景都被「构建产物比源码旧」拒跑（夜跑冒烟首次实跑 74/95 因此没数）。
 * 过期 = 必需产物缺失，或主戳与当前源码不一致。
 */
export function isElectronDistStale({ repoRoot, requiredArtifacts, verify = verifyBuild }) {
  if (!artifactsExist(repoRoot, requiredArtifacts)) return true
  try {
    verify(repoRoot)
    return false
  } catch {
    return true
  }
}

/** 过期就走仓库唯一的整包构建（同 `pnpm run build`：写回两处主戳），而不是只重建 dist-electron。 */
export function ensureFreshElectronDist({
  repoRoot,
  requiredArtifacts,
  verify = verifyBuild,
  rebuild = () => {
    execFileSync(process.execPath, [path.join(repoRoot, 'scripts/package-build-stamp.mjs'), 'build'], {
      cwd: repoRoot,
      stdio: 'inherit',
    })
  },
}) {
  if (!isElectronDistStale({ repoRoot, requiredArtifacts, verify })) return false
  rebuild()
  return true
}
