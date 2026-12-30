#!/usr/bin/env node
// 门岗（PR 正文判据族，推送前与云端 PR Body 共用；档位见用法）：
// 判据全在 scripts/pr-body-criteria.mjs（与 scripts/lib/prBodyBlockers.mjs / scripts/pr-judgement-lib.mjs），
// 推送档与云端 PR Body 合并档调同一份；这里只负责从本地 git 取数（支持 PR_JUDGEMENT_HEAD_REF 以运行主干版判据审 PR 头）：
//   · PR 正文：scripts/lib/prBody.mjs 的唯一取法（pull_request 事件里必查、取不到 = 红；本地没有 PR 就跳过）；
//   · 改动文件 / 状态 / package.json 被删行 / 逃逸账本被删条目（条目文件被删）：对 merge-base(HEAD, origin/main) 做 git diff
//     （scripts/lib/prChanges.mjs，输出格式钉死，本机的 color.ui / diff.noprefix 等配置改不了）；
//   · 标题（判 feat / fix）和创建时间与正文一次取回。草稿可用 NOMI_PR_TITLE 指定拟用标题，取不到创建时间按已生效处理。
//
// 用法：
//   node scripts/check-pr-judgement.mjs --stage=push    推送档（推送前钩子用环境变量指定同一档）；Quality Gate 不判正文
//   node scripts/check-pr-judgement.mjs --stage=merge   「PR Body」检查（.github/workflows/pr-body.yml）：合并档，正文一改就重判
//   node scripts/check-pr-judgement.mjs                 没写档位：CI 里按合并档；本机看 NOMI_PR_JUDGEMENT_STAGE（推送前钩子写 push）；本地无 PR 正文时跳过
//   node scripts/check-pr-judgement.mjs --gaps          体检：列出路由表里所有「工具还没建」的缺口
//
// 环境变量（给测试用）：PR_JUDGEMENT_BASE_REF 可信 base；PR_JUDGEMENT_REPO_ROOT 覆盖仓库根；PR_JUDGEMENT_CREATED_AT 覆盖 PR 创建时间；NOMI_PR_BODY 指定正文（见 prBody.mjs）。
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { ESCAPE_LEDGER_DIR, escapeIdOfPath } from './escape-ledger-lib.mjs'
import { gitPaths } from './lib/gitPaths.mjs'
import { readTreeTexts } from './lib/walkthroughBaselineGuard.mjs'
import { resolvePullRequestBody } from './lib/prBody.mjs'
import { evaluatePrBody, ledgerChanges, resolveJudgementStage } from './pr-body-criteria.mjs'
import { knownScenarios, scenarioEntriesFromReader } from './perf-scenarios-lib.mjs'
import { evaluatePlans, evaluatePullRequest, referencedPlans, scopePlansToChanged } from './prior-art-lib.mjs'
import { GENERATED_ALLOWLIST_FILE, checkGeneratedWeight, loadRoutingTable, ROUTING_FILE, toolGaps } from './pr-judgement-lib.mjs'
import { permissionListDrift } from './lib/bottomLinePaths.mjs'
import { resolveEffectiveAllowlist } from './lib/governanceRatchets.mjs'
import defaultAllowlist from '../docs/engineering/generated-allowlist.json' with { type: 'json' }
import { SELF_WRITTEN_FILE, registryChanges, selfWrittenGrowth } from './self-written-lib.mjs'
import { newDependencies, prChanges } from './lib/prChanges.mjs'

const repoRoot = process.env.PR_JUDGEMENT_REPO_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const git = (args) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })

function resolveHead() {
  const explicit = process.env.PR_JUDGEMENT_HEAD_REF?.trim()
  if (explicit && !/^0+$/.test(explicit)) {
    try { return git(['rev-parse', '--verify', `${explicit}^{commit}`]).trim() } catch { /* 往下找 */ }
  }
  return 'HEAD'
}

function resolveBase(headRef = 'HEAD') {
  const explicit = process.env.PR_JUDGEMENT_BASE_REF?.trim()
  if (explicit && !/^0+$/.test(explicit)) {
    try { git(['rev-parse', '--verify', `${explicit}^{commit}`]); return explicit } catch { /* 往下找 */ }
  }
  try { return git(['merge-base', headRef, 'origin/main']).trim() } catch { return null }
}

export function checkPriorArtAlongside({ base, head = 'HEAD', files, body, show }) {
  // 方案、登记表与 numstat 取同一对提交。未改登记表也要检查已有实现。
  const changedPlans = new Set(files.filter((file) => file.status !== 'D' && file.path.startsWith('docs/plan/') && file.path.endsWith('.md')).map((file) => file.path))
  const plans = new Map()
  for (const file of new Set([...changedPlans, ...referencedPlans(body)])) {
    const markdown = show(head, file)
    if (markdown !== null) plans.set(file, markdown)
    else if (changedPlans.has(file)) return [`读不到改动的方案：${file}`]
  }
  const fileExists = (candidate) => show(head, candidate) !== null
  const errors = evaluatePlans({ plans: scopePlansToChanged(plans, changedPlans), fileExists })
  const registration = files.find((file) => file.path === SELF_WRITTEN_FILE)
  const parseRegistry = (raw) => {
    if (raw === null) return null
    try {
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
    } catch {
      return null
    }
  }
  const registry = parseRegistry(show(head, SELF_WRITTEN_FILE))
  const baseRegistry = registration ? parseRegistry(show(base, SELF_WRITTEN_FILE)) : registry
  if (!registry || (registration && registration.status !== 'A' && !baseRegistry)) {
    errors.push(`读不到 ${SELF_WRITTEN_FILE}，无法判定通用代码范围`)
  } else {
    const registryChanged = registration && registryChanges(baseRegistry, registry).changed
    errors.push(...evaluatePullRequest({ body, files, registry, baseRegistry, registryChanged, plans, fileExists }))
  }
  return errors
}

function main() {
  if (process.argv.includes('--gaps')) {
    const gaps = toolGaps(loadRoutingTable(repoRoot))
    console.log(`测试路由体检：${gaps.length} 个工具缺口（tool: missing；PR 可写「未验证：工具未建」，但缺口在这里一直挂着）：`)
    for (const gap of gaps) console.log(`  · [${gap.category}] ${gap.id}：${gap.label}\n      ${gap.toolRef}`)
    return 0
  }
  // 档位先定（写错的 --stage 当场报错，不等取到正文才发现）
  const stage = resolveJudgementStage(process.env, process.argv.slice(2))
  const parseAllowlist = (raw) => {
    if (raw === null) return null
    try { return JSON.parse(raw) } catch { return 'invalid-json' }
  }
  const headRef = resolveHead()
  const pr = resolvePullRequestBody({ cwd: repoRoot })
  if (!pr.available) {
    if (pr.required) {
      console.error(`✖ PR 正文取不到，无法判功能分类 / 验收证据 / 规则与门岗范围：${pr.reason}`)
      return 1
    }
    const baseForWeight = resolveBase(headRef)
    if (baseForWeight) {
      const showForWeight = (ref, file) => { try { return git(['show', `${ref}:${file}`]) } catch { return null } }
      const { files: weightFiles } = prChanges({ git, base: baseForWeight, head: headRef, contentScope: '^$' })
      const touchedAllowlist = weightFiles.some((file) => file.path === GENERATED_ALLOWLIST_FILE)
      const baseAllowlist = parseAllowlist(showForWeight(baseForWeight, GENERATED_ALLOWLIST_FILE))
      const headAllowlist = touchedAllowlist
        ? (weightFiles.find((file) => file.path === GENERATED_ALLOWLIST_FILE)?.status === 'D' ? 'deleted' : parseAllowlist(showForWeight(headRef, GENERATED_ALLOWLIST_FILE)))
        : undefined
      const resolved = resolveEffectiveAllowlist({ files: weightFiles, baseAllowlist, headAllowlist, fallbackAllowlist: defaultAllowlist })
      const weight = checkGeneratedWeight(weightFiles, resolved.allowlist, { headAllowlist: resolved.headAllowlist, unapprovedGlobs: resolved.unapprovedGlobs })
      if (!weight.ok) {
        for (const line of weight.lines) console.log(line)
        console.error('✖ 请修正上述文件或登记表后重新提交。')
        return 1
      }
    }
    console.log(`⏭️ PR 正文判据跳过（${pr.reason}）`)
    return 0
  }
  const base = resolveBase(headRef)
  const title = pr.title ?? process.env.NOMI_PR_TITLE
  const createdAt = pr.createdAt ?? process.env.PR_JUDGEMENT_CREATED_AT ?? null
  const show = (ref, file) => { try { return git(['show', `${ref}:${file}`]) } catch { return null } }
  let result
  let checkedFiles
  if (!base) {
    if (Array.isArray(pr.files) && pr.files.length > 0) {
      checkedFiles = pr.files
      const fallbackTable = loadRoutingTable(repoRoot)
      result = evaluatePrBody({
        title,
        body: pr.body,
        files: pr.files,
        comments: pr.comments,
        createdAt,
        stage,
        paidStrict: stage === 'merge',
        table: fallbackTable,
        evidence: { headSha: pr.headRefOid ?? null },
      })
    } else {
      console.error('✖ 拿不到可信 base（merge-base(HEAD, origin/main)）且无 PR 文件列表，无法判改动范围——不拿算不出来当通过')
      return 1
    }
  } else {
    // 新增行按文件取（AbortController 只在非测试文件里认，#1038）；文件表 / 新增行 / package.json 被删行共用 prChanges
    // 政策表（路由表）取 base 版本：PR 不能放宽自己的路由要求（G-perfreg 分工：政策取 main，可扩充数据取 PR 头）
    const policyTable = JSON.parse(show(base, ROUTING_FILE) ?? 'null')
    if (!policyTable) {
      console.error(`✖ 拿不到 base 上的路由政策表（${ROUTING_FILE}），无法判——不拿 PR 头上的版本顶替`)
      return 1
    }
    const { files, addedByFile, removedByFile } = prChanges({ git, base, head: headRef, contentScope: policyTable.abortSignal?.scope })
    checkedFiles = files
    // 逃逸账本一条一个文件：条目被删 = 条目文件在 base 有、HEAD 没有；转 fixed 看两版（同一份 ledgerChanges）。
    const ledger = { transitions: [], ids: [], removed: [] }
    if (files.some((file) => escapeIdOfPath(file.path))) {
      const changes = ledgerChanges(files, (file, side) => show(side === 'base' ? base : headRef, file))
      ledger.transitions = changes.transitions
      ledger.removed = changes.removed
      ledger.ids = gitPaths(['ls-tree', '--name-only', headRef, `${ESCAPE_LEDGER_DIR}/`], { cwd: repoRoot }).map((name) => escapeIdOfPath(name)).filter(Boolean)
    }
    // 性能场景 id：基线登记表（base 版本）∪ 本 PR 新增 / 改动的场景文件（PR 头版本）
    const scenarioRe = /^tests\/perf\/scenarios\/[^/]+\.json$/
    const baseScenarios = new Map(readTreeTexts(repoRoot, base, ['tests/perf/scenarios/'], scenarioRe)
      .map((entry) => [path.posix.basename(entry.path), entry.text]))
    const scenarios = knownScenarios({
      baseEntries: scenarioEntriesFromReader([...baseScenarios.keys()], (name) => baseScenarios.get(name)),
      prFiles: files.filter((file) => file.status !== 'D' && scenarioRe.test(file.path)).map((file) => ({ file: file.path, content: show(headRef, file.path) })),
      removedFiles: files.filter((file) => file.status === 'D' && scenarioRe.test(file.path)).map((file) => file.path),
    })
    const touchedAllowlist = files.some((file) => file.path === GENERATED_ALLOWLIST_FILE)
    const baseAllowlist = parseAllowlist(show(base, GENERATED_ALLOWLIST_FILE))
    const headAllowlist = touchedAllowlist
      ? (files.find((file) => file.path === GENERATED_ALLOWLIST_FILE)?.status === 'D' ? 'deleted' : parseAllowlist(show(headRef, GENERATED_ALLOWLIST_FILE)))
      : undefined
    // 自写净增：两边都按 PR 头的登记表量（补登记一个旧文件不算变多）。登记表写坏了就抛错，不当成 0。
    const registryText = show(headRef, SELF_WRITTEN_FILE) // 没有登记表就没有登记范围（登记表缺失由 check:self-written 拦）
    const growth = registryText === null ? null : selfWrittenGrowth({ git, base, head: headRef, registry: JSON.parse(registryText) })
    const newDependencyNames = newDependencies({ git, base, head: headRef })
    result = evaluatePrBody({
      selfWrittenGrowth: growth, newDependencyNames, requireDeclarations: process.argv.includes('--require-declarations'),
      title, body: pr.body, files, comments: pr.comments, baseAllowlist, headAllowlist, addedByFile, removedByFile,
      ledger, createdAt, stage, paidStrict: stage === 'merge', scenarios, table: policyTable,
    })
  }
  const labels = result.bottomLine?.labels ?? []
  console.log(`PR 正文判据（${stage === 'merge' ? '合并档' : '推送档'}，正文取自 ${pr.source}）：底线命中 = ${labels.length ? labels.join('、') : '（无）'}`)
  for (const line of result.lines) console.log(line)
  const drift = permissionListDrift(checkedFiles, (file) => show(headRef, file))
  if (drift.length) {
    for (const line of drift) console.error(`✖ ${line}`)
    return 1
  }
  if (result.blocked) {
    // 合并档跑在「PR Body」检查里，正文一改（edited）它自动重判；推送档只在推送前的钩子里跑。
    if (stage === 'merge' && process.env.GITHUB_ACTIONS === 'true') {
      // 固定文本，绝不把 PR 提供的标题、正文和评论写入工作流指令。
      console.error(result.awaitingReview
        ? '::error title=PR Body / review::当前提交只缺非作者的验收结论。已有意见时把原文和出处写回独立验收。'
        : '::error title=PR Body / author::请先处理上面列出的阻断项。正文改动会自动重判。')
    } else if (!result.weight.ok) console.error('✖ 请修正上述文件或登记表后重新提交。')
    else console.error(stage === 'merge'
      ? '✖ PR 正文判据（合并档）没过：在 GitHub 上把 PR 正文改好即可，「PR Body」检查会自动重判，不必重推、不必点重跑。'
      : '✖ PR 正文判据（推送档）没过：改好 PR 正文再推；已经推了的，「PR Body」检查会自动重判。')
    return 1
  }
  console.log(`✅ PR 正文判据通过（${stage === 'merge' ? '合并档' : '推送档'}）`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main()
