// 「证据判对不对」要的本地输入（2026-10-21）：PR 当前 head、报告 / 原始结果怎么读、拍板图清单与治理棘轮基线。
// 判据在 scripts/pr-body-criteria.mjs（纯函数，输入由调用方给）；这里只是 CI / 推送前（check-pr-judgement）没有显式注入时的默认取法。
//
// 谁能读什么：
//   · 仓库内的文件（docs/…、tests/perf/results/…）：从 PR head（git show <headSha>:路径，和 headSha 同源）读；
//   · 外部链接：返回 undefined（只核正文贴的「通过 + 提交号」）；
//   · PR 当前 head：pull_request 事件的 pull_request.head.sha（CI 检出的 HEAD 是合并提交，不是 PR head）；没有事件就取本地 HEAD。
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { SELF_WRITTEN_FILE, selfWrittenExpansion } from '../self-written-lib.mjs'
import { loadManifests } from '../check-board-parity.mjs'
import { readTreeSnapshot } from './walkthroughBaselineGuard.mjs'
import {
  BOARD_ASSET_PATH,
  BOARD_TEXT_ASSET,
  SUPPRESSIONS_FILE,
  collectArtboardBlobs,
} from './governanceRatchets.mjs'

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

/**
 * 报告引用是仓库内相对路径（CI 与本机都能读）还是本机绝对路径 / 外部链接（CI 读不到）。
 * Windows 分隔符、父目录一并认（V-gates S7）。
 */
export const isRepoRelativeRef = (ref) => {
  const text = String(ref)
  return !/^(?:https?:|[a-z]:[\\/]|[\\/])/i.test(text) && !text.split(/[\\/]/).includes('..')
}

/**
 * CI / 推送前（check-pr-judgement 没有显式注入时）的默认取法。读文件统一取 PR head（git show <headSha>:路径），和 headSha 同源——
 * CI 的检出是合并提交，不是 PR head，直接读工作树会读到另一个版本。取不到 PR head 的对象（浅克隆）= 读不到。
 */
export function localEvidenceInputs({ root = process.env.PR_JUDGEMENT_REPO_ROOT || defaultRoot, env = process.env } = {}) {
  const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
  const headFromEvent = () => {
    if ((env.GITHUB_EVENT_NAME !== 'pull_request' && env.GITHUB_EVENT_NAME !== 'pull_request_target') || !env.GITHUB_EVENT_PATH) return null
    if (env.PR_JUDGEMENT_REPO_ROOT && env.GITHUB_WORKSPACE && path.resolve(env.PR_JUDGEMENT_REPO_ROOT) !== path.resolve(env.GITHUB_WORKSPACE)) return null
    try { return JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'))?.pull_request?.head?.sha ?? null } catch { return null }
  }
  const headSha = (() => {
    const explicitHead = env.PR_JUDGEMENT_HEAD_REF?.trim()
    if (explicitHead && !/^0+$/.test(explicitHead)) {
      try { return git(['rev-parse', '--verify', `${explicitHead}^{commit}`]).trim() || null } catch { /* 往下找 */ }
    }
    const fromEvent = headFromEvent()
    if (fromEvent) return fromEvent
    try { return git(['rev-parse', 'HEAD']).trim() || null } catch { return null }
  })()
  const showAt = (sha, ref) => {
    if (!sha) return null
    try { return git(['show', `${sha}:${String(ref).split('\\').join('/')}`]) } catch { return null }
  }
  const showAtHead = (ref) => showAt(headSha, ref)
  let cachedBaseSha = undefined
  const baseSha = () => {
    if (cachedBaseSha !== undefined) return cachedBaseSha
    const explicit = env.PR_JUDGEMENT_BASE_REF?.trim()
    for (const ref of [explicit && !/^0+$/.test(explicit) ? explicit : null, 'origin/main']) {
      if (!ref) continue
      try { cachedBaseSha = git(['merge-base', headSha, ref]).trim(); return cachedBaseSha } catch { /* 往下找 */ }
    }
    cachedBaseSha = null
    return null
  }
  const boardsCache = new Map()
  const manifestsAt = (sha) => { try { return sha ? boardsAtHead({ git, sha, cache: boardsCache }) : null } catch { return null } }
  return {
    headSha,
    selfWritten: () => registrationsAt(git, baseSha(), headSha),
    boards: () => manifestsAt(headSha),
    baseBoards: () => manifestsAt(baseSha()),
    suppressions: () => suppressionsAt({ git, sha: headSha }),
    baseSuppressions: () => suppressionsAt({ git, sha: baseSha() }),
    headRelation: (accepted, head, opts = {}) => checkHeadAncestry({ git, accepted, head, ...opts }),
    readRaw: (ref) => (isRepoRelativeRef(ref) ? showAtHead(ref) : null),
    readReport: (ref) => (isRepoRelativeRef(ref) ? showAtHead(ref) : undefined),
  }
}

/**
 * 验收之后允许免重验的非产品路径：文档、测试、非棘轮登记表 / 基线 JSON（不含 src/electron 产品源码、不含治理棘轮文件，且禁止符号链接）。
 */
export const EVIDENCE_EXTENSIONS = /\.(?:json|md|txt|csv|log)$/i
// 样张合同（拍板清单）与三类云端治理棘轮文件（性能场景政策 / ESLint 抑制冻结 / 机器产出白名单）绝不算「非产品免重验路径」，
// 「通过」之后再改其中任何一类都必须按新 HEAD 重验。
const GOVERNANCE_RATCHET_PATH_RE = /^(?:docs\/design\/boards\/|tests\/perf\/scenarios\/|eslint-suppressions\.json$|docs\/engineering\/generated-allowlist\.json$)/i
const NON_PRODUCT_REVIEW_PATTERNS = Object.freeze([
  /^docs\/.+\.(?:md|json|jsonl|txt|csv|log)$/i,
  /\.md$/i,
  /\.(?:test|spec|node-test|e2e)\.[^.]+$/i,
  /(?:^|\/)(?:tests?|__tests__|fixtures|__fixtures__|testSupport)\//i,
  /^scripts\/[^/]*(?:baseline|allowlist|ledger)[^/]*\.json$/i,
])

function registrationsAt(git, base, head) {
  if (!base || !head) return undefined
  const read = (ref) => JSON.parse(git(['show', ref + ':' + SELF_WRITTEN_FILE]))
  try { return { base: read(base), head: read(head) } } catch { return undefined }
}

export function isNonProductReviewPath(filePath, registrations) {
  const normalized = String(filePath ?? '').replaceAll('\\', '/')
  if (normalized === SELF_WRITTEN_FILE) return selfWrittenExpansion(registrations?.()) === null
  if (GOVERNANCE_RATCHET_PATH_RE.test(normalized)) return false
  return NON_PRODUCT_REVIEW_PATTERNS.some((re) => re.test(normalized))
}

/**
 * 把 `git diff` 输出规范化为与行号/对象哈希无关的补丁指纹（等价于 `git patch-id --stable`，
 * 纯函数、零额外子进程，兼容单测注入的 git(args) 桩）。
 */
function canonicalPatchHash(diffText) {
  const hash = crypto.createHash('sha256')
  for (const raw of String(diffText ?? '').split(/\r?\n/)) {
    if (raw.startsWith('index ') || raw.startsWith('@@ ') || raw.startsWith('--- ') || raw.startsWith('+++ ')) continue
    if (raw.startsWith('diff --git ') || raw.startsWith('+') || raw.startsWith('-') || raw.startsWith('Binary files ')) {
      hash.update(raw)
      hash.update('\n')
    }
  }
  return hash.digest('hex')
}

/** 计算 base..tip 之间「产品代码」改动的稳定内容指纹；仅改非产品路径返回 'EMPTY'。 */
export function productDiffFingerprint({ git, base, tip }) {
  const changed = String(git(['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z', base, tip]))
    .split('\0')
    .filter(Boolean)
    .filter((file) => !isNonProductReviewPath(file, () => registrationsAt(git, base, tip)))
    .sort()
  if (changed.length === 0) return { ok: true, files: [], hash: 'EMPTY' }
  const diff = String(git(['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '-U0', base, tip, '--', ...changed]))
  return { ok: true, files: changed, hash: canonicalPatchHash(diff) }
}

/**
 * 基于内容的验收有效性判定（验过的东西不因提交号变化而重验，只有产品代码真变了才重验）：
 *   0. accepted == head → 直接通过；
 *   1. 并进来的只有主干、自己的产品改动一字未变（rebase 或 merge 主干，比较 base1..accepted 与 base2..head 的产品补丁指纹完全一致）→ 通过；
 *   2. 一车多份合车：从 merge-base(main, head)..head 沿第一父链，每个合并提交等于 `git merge-tree --write-tree p1 p2` 自动结果，
 *      且所有并入分支均在 acceptedHeads 中（或仅追加非产品提交 / 主干提交）→ 整车自动通过；
 *   3. accepted 是 head 祖先，且 accepted..head 仅含干净合主干、干净合已验分支、或只改文档/测试/登记表的提交（非符号链接）→ 通过。
 *   其余（产品代码改动、人工解冲突）→ fail-closed 返回 { ok: false, reason }；浅克隆 / 缺提交 → { unknown: true, reason }。
 */
export function checkHeadAncestry({ git, accepted, head, mainRef = 'origin/main', acceptedHeads = null }) {
  const run = (args) => { try { return { ok: true, out: String(git(args)).trim() } } catch (error) { return { ok: false, status: error?.status } } }
  const shallow = run(['rev-parse', '--is-shallow-repository'])
  if (shallow.ok && shallow.out === 'true') return { unknown: true, reason: '浅克隆，算不了祖先关系' }
  const resolve = (sha) => run(['rev-parse', '--verify', '--quiet', `${sha}^{commit}`])
  const a = resolve(accepted)
  const h = resolve(head)
  if (!h.ok) return { unknown: true, reason: `本地没有 PR head ${String(head).slice(0, 9)}（先 fetch）` }
  if (!a.ok) return { ok: false, reason: `本仓库里没有验收 HEAD ${String(accepted).slice(0, 12)} 这个提交` }
  if (a.out === h.out) return { ok: true, note: '验收 HEAD = PR 当前 head' }

  const resolvedAcceptedSet = new Set([a.out])
  if (Array.isArray(acceptedHeads)) {
    for (const candidate of acceptedHeads) {
      const r = resolve(candidate)
      if (r.ok) resolvedAcceptedSet.add(r.out)
    }
  }

  const commitOnlyNonProduct = (sha) => {
    const files = run(['diff-tree', '-z', '--raw', '--no-commit-id', '-r', sha])
    if (!files.ok) return { ok: false, unknown: true, reason: `取不到提交 ${sha.slice(0, 9)} 的改动文件` }
    const tokens = files.out.split(String.fromCharCode(0)).filter(Boolean)
    const outside = []
    for (let i = 0; i + 1 < tokens.length; i += 2) {
      const file = tokens[i + 1]
      const symlink = /^:\d+ 120000 /.test(tokens[i]) || /^:120000 /.test(tokens[i])
      if (symlink || !isNonProductReviewPath(file, () => registrationsAt(git, sha + '^', sha))) outside.push(file)
    }
    return { ok: outside.length === 0, outside }
  }

  const isCleanAutoMerge = (sha, first, second) => {
    const merged = run(['merge-tree', '--write-tree', first, second])
    if (!merged.ok) {
      return merged.status === 1
        ? { ok: false, reason: `合并提交 ${sha.slice(0, 9)} 存在冲突、经人工解决：需按新 HEAD 重验` }
        : { unknown: true, reason: 'git merge-tree 不可用（需要 git ≥ 2.38）' }
    }
    const actual = run(['rev-parse', `${sha}^{tree}`])
    if (!actual.ok || merged.out.split('\n')[0] !== actual.out) {
      return { ok: false, reason: `合并提交 ${sha.slice(0, 9)} 不是干净的自动合并（树与 merge-tree 不一致，含人工改动）：需按新 HEAD 重验` }
    }
    return { ok: true }
  }

  const isOnMain = (sha) => run(['merge-base', '--is-ancestor', sha, mainRef])

  // 检查一条链上的提交是否全部由干净自动合并（主干或已验分支）与纯非产品提交组成
  const verifyChain = (fromSha, toSha, { allowAcceptedParents = false } = {}) => {
    const listed = run(['rev-list', '--first-parent', '--parents', `${fromSha}..${toSha}`])
    if (!listed.ok) return { unknown: true, reason: '取不到验收之后的提交列表' }
    const commits = listed.out.split('\n').filter(Boolean).map((row) => row.split(' '))
    let mainMerges = 0
    let trainMerges = 0
    let nonProductCommits = 0
    let usedAccepted = resolvedAcceptedSet.has(fromSha)
    for (const [sha, ...parents] of commits) {
      const short = sha.slice(0, 9)
      if (resolvedAcceptedSet.has(sha)) {
        usedAccepted = true
        continue
      }
      if (parents.length === 2) {
        const [first, second] = parents
        const auto = isCleanAutoMerge(sha, first, second)
        if (!auto.ok) return auto
        const onMain = isOnMain(second)
        if (onMain.ok) {
          mainMerges += 1
          continue
        }
        if (allowAcceptedParents && resolvedAcceptedSet.has(second)) {
          trainMerges += 1
          usedAccepted = true
          continue
        }
        if (onMain.status !== 1) return { unknown: true, reason: `没有 ${mainRef} 引用，核不了 ${short} 合的是不是主干` }
        return { ok: false, reason: `合并提交 ${short} 并入了未经验收的分支 ${second.slice(0, 9)}：需按新 HEAD 重验` }
      }
      if (parents.length === 1) {
        const check = commitOnlyNonProduct(sha)
        if (check.unknown) return check
        if (!check.ok) {
          return {
            ok: false,
            reason: `验收之后非合并提交 ${short} 改动了产品代码（${check.outside.slice(0, 2).join('、')}${check.outside.length > 2 ? ' 等' : ''}）：需按新 HEAD 重验`,
          }
        }
        nonProductCommits += 1
        continue
      }
      return { ok: false, reason: `验收之后的提交 ${short} 是根提交或多路合并：需按新 HEAD 重验` }
    }
    if (!usedAccepted) return { ok: false, reason: '合车链上未包含任何已验收的分支提交' }
    return { ok: true, mainMerges, trainMerges, nonProductCommits }
  }

  // 路径 A（情形 3 + 干净合 main / 干净合已验分支）：accepted 是 head 的祖先
  const isAncestor = run(['merge-base', '--is-ancestor', a.out, h.out]).ok
  let ancestorFailure = null
  if (isAncestor) {
    const chain = verifyChain(a.out, h.out, { allowAcceptedParents: true })
    if (chain.ok) {
      const parts = []
      if (chain.mainMerges > 0) parts.push(`${chain.mainMerges} 次干净合并主干`)
      if (chain.trainMerges > 0) parts.push(`${chain.trainMerges} 次合车自动合并`)
      if (chain.nonProductCommits > 0) parts.push(`${chain.nonProductCommits} 个文档/测试/登记表提交`)
      return { ok: true, note: `验收 HEAD 是 PR head 的祖先，之后只有 ${parts.join('、') || '无产品代码改动'}` }
    }
    if (chain.unknown) return chain
    ancestorFailure = chain.reason
  }

  // 路径 B（情形 2 · 合车）：从 merge-base(main, head) 到 head 的第一父链全部是 merge-tree 自动合并的已验分支 + 非产品提交
  const headBase = run(['merge-base', mainRef, h.out])
  if (headBase.ok) {
    const train = verifyChain(headBase.out, h.out, { allowAcceptedParents: true })
    if (train.ok && train.trainMerges > 0) {
      return {
        ok: true,
        note: `合车自动核验通过：${train.trainMerges} 个并入分支均已通过验收且每个合并提交等于 merge-tree 自动结果`,
      }
    }
    // 路径 C（情形 1 · rebase 主干且产品代码改动一字未变）：仅当 accepted 不是 head 祖先（分支经 rebase 重写历史）时，
    // 对比 base1..accepted 与 base2..head 的产品代码补丁指纹；祖先链已明确判红（改动产品代码 / 符号链接 / 人工解冲突）绝不放过。
    const acceptedBase = run(['merge-base', mainRef, a.out])
    if (!isAncestor && acceptedBase.ok) {
      try {
        const reviewedFp = productDiffFingerprint({ git, base: acceptedBase.out, tip: a.out })
        const currentFp = productDiffFingerprint({ git, base: headBase.out, tip: h.out })
        const sameFiles = reviewedFp.files.length === currentFp.files.length
          && reviewedFp.files.every((file, index) => file === currentFp.files[index])
        if (sameFiles && reviewedFp.hash === currentFp.hash) {
          return { ok: true, note: '仅同步主干或改动文档/测试/登记表，产品代码改动与验收 HEAD 一字未变' }
        }
      } catch {
        // 回落到明确失败原因
      }
    }
  }

  return {
    ok: false,
    reason: ancestorFailure ?? `验收 HEAD ${a.out.slice(0, 9)} 与 PR 当前 head ${h.out.slice(0, 9)} 的产品代码改动不一致：需按新 HEAD 重验`,
  }
}

/** 某个提交上的 eslint-suppressions.json：文件不存在 = {}（还没有存量）；提交本身取不到 = null。 */
export function suppressionsAt({ git, sha }) {
  if (!sha) return null
  try { git(['rev-parse', '--verify', '--quiet', `${sha}^{commit}`]) } catch { return null }
  let text
  try { text = git(['show', `${sha}:${SUPPRESSIONS_FILE}`]) } catch { return {} }
  try { return JSON.parse(text) } catch { return null }
}

/** PR 的 base / head 分别取证（按 SHA 记忆化）。清单交给 loadManifests，引用只在同一提交的板源和预览里查找。 */
export function boardsAtHead({ git, sha, cache = null }) {
  if (cache && sha && cache.has(sha)) return cache.get(sha)
  const tmp = fs.mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), 'pr-boards-'))
  try {
    // 固定到同一棵树。文件清单保留全部资源的对象号，文本由现有批量读口按字节取，图片不解包。
    const gitDir = String(git(['rev-parse', '--absolute-git-dir'])).replace(/\r?\n$/, '')
    const { entries, texts } = readTreeSnapshot(gitDir, sha, ['docs/design/boards/'], BOARD_TEXT_ASSET)
    const textOf = (name) => {
      if (!texts.has(name)) throw new Error(`取不到拍板文件：${name}`)
      return texts.get(name)
    }
    const assets = new Map()
    const artboardDirs = new Set()
    const boards = []
    for (const [name, oid] of entries) {
      if (/^docs\/design\/boards\/[^/]+\/[^/]+\.board\.json$/.test(name)) {
        const target = path.join(tmp, name)
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(target, textOf(name))
        const dirRel = path.posix.dirname(name)
        const boardName = path.posix.basename(name, '.board.json')
        boards.push({ dirRel, boardName })
      } else {
        const match = BOARD_ASSET_PATH.exec(name)
        if (match && oid) {
          assets.set(name, oid)
          if (/\.(?:html|svg)$/i.test(name)) artboardDirs.add(match[1])
        }
      }
    }
    const manifests = loadManifests(path.join(tmp, 'docs/design/boards/2026-10-08'))
    for (const { dirRel, boardName } of boards) {
      const manifest = manifests[boardName]
      if (!manifest || manifest.ambiguous) continue
      delete manifest.__artboardBlobs
      // 与 check-board-parity 的 boardDirHasArtboard 同口径，只决定认领是否要锚点，不参与批准哈希。
      Object.defineProperty(manifest, '__hasArtboard', {
        value: artboardDirs.has(dirRel), enumerable: false, configurable: true, writable: true,
      })
      const repoPath = (file) => file.startsWith('docs/design/boards/') ? file : `${dirRel}/${file}`
      const blobs = { get: (file) => assets.get(repoPath(file)) }
      const readText = (file) => textOf(repoPath(file))
      const artboardBlobs = collectArtboardBlobs({ boardName, manifest, dirRel, blobs, readText })
      if (Object.keys(artboardBlobs).length) manifest.__artboardBlobs = artboardBlobs
    }
    if (cache && sha) cache.set(sha, manifests)
    return manifests
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}
