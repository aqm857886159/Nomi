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

import { loadManifests } from '../check-board-parity.mjs'
import { bottomLineRulesOf } from './bottomLinePaths.mjs'
import { baseRevision, mergeBase } from './baseRevision.mjs'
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
    try {
      cachedBaseSha = explicit && !/^0+$/.test(explicit) ? baseRevision(root, explicit) : mergeBase(root, headSha, 'origin/main')
    } catch { cachedBaseSha = null }
    return cachedBaseSha
  }
  const boardsCache = new Map()
  const manifestsAt = (sha) => { try { return sha ? boardsAtHead({ git, sha, cache: boardsCache }) : null } catch { return null } }
  return {
    headSha,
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
 * 判一个路径算不算「别处」（非底线）：
 *   · 只要命中底线四样（钱 / 放行权限 / 改存盘格式 / 动用户文件）就不算别处；
 *   · 符号链接在调用处单独拦截（宁可多签不许漏签）；
 *   · 其余文件（普通界面、文档、测试、非底线业务与脚本）都算别处。
 */
export function isNonProductReviewPath(filePath) {
  const normalized = String(filePath ?? '').replaceAll('\\', '/')
  return bottomLineRulesOf(normalized).length === 0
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

function parseRawDiffEntries(rawText) {
  const tokens = String(rawText ?? '').split('\0').filter(Boolean)
  const out = []
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const meta = tokens[i]
    const file = tokens[i + 1].replaceAll('\\', '/')
    const symlink = /^:\d+ 120000 |^:120000 /.test(meta)
    out.push({ file, symlink })
  }
  return out
}

/** 计算 base..tip 之间「底线文件（含符号链接）」改动的稳定内容指纹；未碰底线返回 'EMPTY'。 */
export function productDiffFingerprint({ git, base, tip }) {
  const raw = String(git(['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--raw', '-z', base, tip]))
  const changed = parseRawDiffEntries(raw)
    .filter(({ file, symlink }) => symlink || !isNonProductReviewPath(file))
    .map(({ file }) => file)
    .sort()
  if (changed.length === 0) return { ok: true, files: [], hash: 'EMPTY' }
  const diff = String(git(['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '-U0', base, tip, '--', ...changed]))
  return { ok: true, files: changed, hash: canonicalPatchHash(diff) }
}

/**
 * 基于内容的底线签字有效性判定（上次签过以后只动了别处，签字继续算数；动了底线文件才重签）：
 *   · valid（ok: true）：签字提交 = 当前 head；或之后只改了非底线文件 / 干净合主干 / 变基后底线补丁一字未变；
 *   · outdated（ok: false, state: 'outdated'）：签字提交是当前 head 的祖先，但之后又改了底线文件或人工解冲突碰到树变化 → 变回等待（黄）；
 *   · mismatch（ok: false, state: 'mismatch'）：签字提交不存在，或不是祖先且底线补丁对不上 → 红；
 *   · unknown（ok: false, unknown: true）：浅克隆或缺提交算不了历史 → 红（fail-closed）。
 */
export function checkHeadAncestry({ git, accepted, head, mainRef = 'origin/main', acceptedHeads = null, mode = 'approval' }) {
  const run = (args) => { try { return { ok: true, out: String(git(args)).trim() } } catch (error) { return { ok: false, status: error?.status } } }
  const shallow = run(['rev-parse', '--is-shallow-repository'])
  if (shallow.ok && shallow.out === 'true') return { ok: false, state: 'unknown', unknown: true, reason: '浅克隆，算不了提交历史' }
  const resolve = (sha) => run(['rev-parse', '--verify', '--quiet', `${sha}^{commit}`])
  const a = resolve(accepted)
  const h = resolve(head)
  if (!h.ok) return { ok: false, state: 'unknown', unknown: true, reason: `本地没有 PR head ${String(head).slice(0, 9)}（先 fetch）` }
  if (!a.ok) return { ok: false, state: 'mismatch', reason: `本仓库里没有签字提交 ${String(accepted).slice(0, 12)}` }
  if (a.out === h.out) return { ok: true, state: 'valid', note: '签字提交 = PR 当前 head' }

  const resolvedAcceptedSet = new Set([a.out])
  if (Array.isArray(acceptedHeads)) {
    for (const candidate of acceptedHeads) {
      const r = resolve(candidate)
      if (r.ok) resolvedAcceptedSet.add(r.out)
    }
  }

  const commitBottomLineFiles = (sha) => {
    const files = run(['diff-tree', '-z', '--raw', '--no-commit-id', '-r', sha])
    if (!files.ok) return { ok: false, unknown: true, reason: `取不到提交 ${sha.slice(0, 9)} 的改动文件` }
    const touched = parseRawDiffEntries(files.out)
      .filter(({ file, symlink }) => mode === 'veto' || symlink || !isNonProductReviewPath(file))
      .map(({ file }) => file)
    return { ok: touched.length === 0, touched }
  }

  const isCleanAutoMerge = (sha, first, second) => {
    const merged = run(['merge-tree', '--write-tree', first, second])
    if (!merged.ok) {
      return merged.status === 1
        ? { ok: false, conflict: true, reason: `合并提交 ${sha.slice(0, 9)} 存在冲突、经人工解决` }
        : { ok: false, unknown: true, reason: 'git merge-tree 不可用（需要 git ≥ 2.38）' }
    }
    const actual = run(['rev-parse', `${sha}^{tree}`])
    if (!actual.ok || merged.out.split('\n')[0] !== actual.out) {
      return { ok: false, conflict: true, reason: `合并提交 ${sha.slice(0, 9)} 不是干净的自动合并（含人工改动）` }
    }
    return { ok: true }
  }

  const isOnMain = (sha) => run(['merge-base', '--is-ancestor', sha, mainRef])

  const mergeBottomLineTouched = (sha, first, second) => {
    const d1 = run(['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--raw', '-z', first, sha])
    const d2 = run(['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--raw', '-z', second, sha])
    if (!d1.ok || !d2.ok) return { unknown: true, reason: `取不到合并提交 ${sha.slice(0, 9)} 的差异` }
    const fromP2 = new Set(parseRawDiffEntries(d2.out).map((e) => e.file))
    // 与两父提交都不同的文件即人工解冲突改动过的文件；保守起见凡命中的底线文件或符号链接一律要求重签。
    const resolved = parseRawDiffEntries(d1.out)
      .filter(({ file, symlink }) => (symlink || !isNonProductReviewPath(file)) && fromP2.has(file))
      .map(({ file }) => file)
    return { ok: resolved.length === 0, touched: resolved }
  }

  const verifyChain = (fromSha, toSha, { allowAcceptedParents = false } = {}) => {
    const listed = run(['rev-list', '--first-parent', '--parents', `${fromSha}..${toSha}`])
    if (!listed.ok) return { ok: false, unknown: true, reason: '取不到签字之后的提交列表' }
    const commits = listed.out.split('\n').filter(Boolean).map((row) => row.split(' '))
    let mainMerges = 0
    let trainMerges = 0
    let otherCommits = 0
    let usedAccepted = resolvedAcceptedSet.has(fromSha)
    const changedBottomLine = []
    for (const [sha, ...parents] of commits) {
      const short = sha.slice(0, 9)
      if (resolvedAcceptedSet.has(sha)) {
        usedAccepted = true
        continue
      }
      if (parents.length === 2) {
        const [first, second] = parents
        const auto = isCleanAutoMerge(sha, first, second)
        if (auto.unknown) return auto
        const onMain = isOnMain(second)
        if (auto.ok) {
          if (onMain.ok) { mainMerges += 1; continue }
          if (allowAcceptedParents && resolvedAcceptedSet.has(second)) { trainMerges += 1; usedAccepted = true; continue }
          if (onMain.status !== 1) return { ok: false, unknown: true, reason: `没有 ${mainRef} 引用，核不了 ${short} 合的是不是主干` }
          const diff = run(['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--raw', '-z', first, sha])
          if (!diff.ok) return { ok: false, unknown: true, reason: `取不到合并提交 ${short} 的改动文件` }
          const hit = parseRawDiffEntries(diff.out).filter(({ file, symlink }) => symlink || !isNonProductReviewPath(file)).map(({ file }) => file)
          if (hit.length) changedBottomLine.push(...hit)
          else otherCommits += 1
          continue
        }
        // 人工解冲突的合并提交：只要有底线文件涉入冲突，或合并后底线补丁相对签字时有变化，一律要求重签（宁可多签不许漏签）。
        const touched = mergeBottomLineTouched(sha, first, second)
        if (touched.unknown) return touched
        if (!touched.ok) {
          changedBottomLine.push(...touched.touched)
          continue
        }
        const b1 = run(['merge-base', mainRef, first])
        const b2 = run(['merge-base', mainRef, sha])
        if (!b1.ok || !b2.ok) return { ok: false, state: 'outdated', changedFiles: [], reason: `${auto.reason}，无法确认底线文件未变` }
        const fp1 = productDiffFingerprint({ git, base: b1.out, tip: first })
        const fp2 = productDiffFingerprint({ git, base: b2.out, tip: sha })
        const same = fp1.files.length === fp2.files.length && fp1.files.every((f, i) => f === fp2.files[i]) && fp1.hash === fp2.hash
        if (!same) {
          changedBottomLine.push(...new Set([...fp1.files, ...fp2.files]))
          continue
        }
        mainMerges += 1
        continue
      }
      if (parents.length === 1) {
        const check = commitBottomLineFiles(sha)
        if (check.unknown) return check
        if (!check.ok) changedBottomLine.push(...check.touched)
        else otherCommits += 1
        continue
      }
      return { ok: false, state: 'outdated', changedFiles: [], reason: `签字之后的提交 ${short} 是根提交或多路合并` }
    }
    if (!usedAccepted) return { ok: false, state: 'mismatch', reason: '合车链上未包含任何已签字的分支提交' }
    if (changedBottomLine.length > 0) {
      const unique = [...new Set(changedBottomLine)]
      return {
        ok: false,
        state: 'outdated',
        changedFiles: unique,
        reason: `签字（${a.out.slice(0, 9)}）之后又改了底线文件（${unique.slice(0, 3).join('、')}${unique.length > 3 ? ` 等 ${unique.length} 份` : ''}）`,
      }
    }
    return { ok: true, mainMerges, trainMerges, otherCommits }
  }

  // 路径 A：accepted 是 head 的祖先（同分支追加提交 / 合并主干）
  const isAncestor = run(['merge-base', '--is-ancestor', a.out, h.out]).ok
  if (isAncestor) {
    const chain = verifyChain(a.out, h.out, { allowAcceptedParents: true })
    if (chain.ok) {
      const parts = []
      if (chain.mainMerges > 0) parts.push(`${chain.mainMerges} 次合并主干`)
      if (chain.trainMerges > 0) parts.push(`${chain.trainMerges} 次合车自动合并`)
      if (chain.otherCommits > 0) parts.push(`${chain.otherCommits} 个非底线提交`)
      return { ok: true, state: 'valid', note: `签字后只动了别处（${parts.join('、') || '无底线改动'}），签字继续算数` }
    }
    return chain
  }

  // 路径 B：合车（train 分支干净合并多份已签字分支）
  const headBase = run(['merge-base', mainRef, h.out])
  if (headBase.ok) {
    const train = verifyChain(headBase.out, h.out, { allowAcceptedParents: true })
    if (train.ok && train.trainMerges > 0) {
      return {
        ok: true,
        state: 'valid',
        note: `合车自动核验通过：${train.trainMerges} 个并入分支均已签字且合并干净`,
      }
    }
    // 路径 C：变基同步主干（rebase 重写提交号），底线文件补丁指纹一字未变 → 继续算数
    const acceptedBase = run(['merge-base', mainRef, a.out])
    if (acceptedBase.ok) {
      try {
        const reviewedFp = productDiffFingerprint({ git, base: acceptedBase.out, tip: a.out })
        const currentFp = productDiffFingerprint({ git, base: headBase.out, tip: h.out })
        const sameFiles = reviewedFp.files.length === currentFp.files.length
          && reviewedFp.files.every((file, index) => file === currentFp.files[index])
        if (sameFiles && reviewedFp.hash === currentFp.hash) {
          return { ok: true, state: 'valid', note: '变基同步主干后底线文件改动一字未变，签字继续算数' }
        }
        const overlaps = reviewedFp.files.some((file) => currentFp.files.includes(file))
        if (overlaps) {
          const changed = [...new Set([...reviewedFp.files, ...currentFp.files])]
          return {
            ok: false,
            state: 'outdated',
            changedFiles: changed,
            reason: `签字（${a.out.slice(0, 9)}）之后变基并改了底线文件（${changed.slice(0, 3).join('、')}${changed.length > 3 ? ` 等 ${changed.length} 份` : ''}）`,
          }
        }
      } catch {
        // 回落到提交对不上
      }
    }
  }

  return {
    ok: false,
    state: 'mismatch',
    reason: `签字提交 ${a.out.slice(0, 9)} 与 PR 当前 head ${h.out.slice(0, 9)} 对不上`,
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
