import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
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

export function walkEvidenceDir({ argv = process.argv.slice(2), configured, absolute = false, checkouts = [] } = {}) {
  const flag = argv.indexOf('--out')
  const requested = flag < 0 ? configured : argv[flag + 1]
  if (flag >= 0 && (!requested || requested.startsWith('--'))) throw new Error('--out requires a directory')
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
