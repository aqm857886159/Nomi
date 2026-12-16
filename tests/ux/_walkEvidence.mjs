import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { makeTempDir } from '../../scripts/_test-temp.mjs'

/** 不给 --out 时证据目录在系统临时区里的名字前缀；夜跑红了收图（scripts/nightly-walk-summary.mjs）按它找。 */
export const WALK_EVIDENCE_PREFIX = 'nomi-walk-'
/** 驱动不给 --out 时的默认落点（uiDriverOptions.mjs 的 defaultEvidenceDir）在系统临时区里的目录名；同样归证据目录的主人管。 */
export const DRIVER_EVIDENCE_ROOT = 'nomi-verify'
/**
 * 系统临时区里哪些顶层目录是走查证据：驱动默认落点，和 walkEvidenceDir 新建的（前缀后正好是 mkdtemp 的 6 个随机字符）。
 * 同前缀的别的东西不算，例如 _walkInstances.mjs 的 nomi-walk-instances。夜跑红了收图（scripts/nightly-walk-summary.mjs）按它找。
 */
export const isEvidenceTempDir = (name) => name === DRIVER_EVIDENCE_ROOT || (name.startsWith(WALK_EVIDENCE_PREFIX) && name.length === WALK_EVIDENCE_PREFIX.length + 6)

/** 证据目录这个参数在命令行上的写法只在这里出现：要把目录交给驱动或子进程，展开它，不手写参数名（eslint.config.mjs 拦）。 */
export const walkEvidenceArgs = (dir) => ['--out', dir]

/**
 * 走查的证据目录：命令行给了 --out 就用它（`--out x` 和 `--out=x` 都收，给多次以最后一个为准，和驱动 parseDriverArgs 一样），
 * 没给就用 configured，再没有就在系统临时区新建一个保留的。走查自己的其它参数照旧由它自己读，这里只取 out。
 */
export function walkEvidenceDir({ argv = process.argv.slice(2), configured, absolute = false, checkouts = [] } = {}) {
  const given = parseArgs({ args: argv, options: { out: { type: 'string' } }, strict: false, allowPositionals: true }).values.out
  // 给了 --out 却没有目录（光一个 --out、--out=、后面紧跟另一个参数）就停：悄悄落到临时区，跑的人会以为证据在他点名的地方。
  if (given !== undefined && (typeof given !== 'string' || !given || given.startsWith('--'))) throw new Error('--out requires a directory')
  const requested = given ?? configured
  if (!requested) return makeTempDir(WALK_EVIDENCE_PREFIX, { retain: true })
  assert(!absolute || path.isAbsolute(requested), 'Evidence must name an absolute directory')
  const out = path.resolve(requested)
  for (const checkout of checkouts) {
    const relative = path.relative(checkout, out)
    assert(relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative), 'Evidence must stay outside the checkout')
  }
  fs.mkdirSync(out, { recursive: true })
  return out
}
