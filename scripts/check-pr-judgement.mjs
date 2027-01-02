#!/usr/bin/env node
// 门岗（PR 底线签字判据，推送前与云端 PR Body 共用）：
// 判据全在 scripts/pr-body-criteria.mjs（与 scripts/lib/prBodyBlockers.mjs / scripts/lib/bottomLinePaths.mjs）；
// 云端通过 PR_BODY_REPORT_CHECK_RUN=1 把结论写到 exact head_sha 上的 CheckRun「PR Body」：
//   · 草稿 / 没签 / 底线改动后待重签 → 黄（queued），挡合并，runner 退出 0 不报红；
//   · 未碰底线 / 非作者已签 → 绿（completed/success），runner 退出 0；
//   · 不通过 / 签错提交 / 作者自签 / 密钥泄露 / 判据报错 → 红（completed/failure），runner 退出 1。
//
// 用法：
//   node scripts/check-pr-judgement.mjs --stage=push    推送档（推送前钩子 / pr:open）
//   node scripts/check-pr-judgement.mjs --stage=merge   合并档（.github/workflows/pr-body.yml）
//   node scripts/check-pr-judgement.mjs --gaps          体检：列出路由表里「工具还没建」的缺口
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { comparisonTarget, prMergeBase } from './check-fresh-base.mjs'
import { baseRevision } from './lib/baseRevision.mjs'
import { permissionListDrift } from './lib/bottomLinePaths.mjs'
import { resolveEffectiveAllowlist } from './lib/governanceRatchets.mjs'
import { isTrustedMergifyQueuePr, verifyMergifyBatchPrBodies } from './lib/mergifyQueue.mjs'
import { resolvePullRequestBody } from './lib/prBody.mjs'
import { reportPrBodyCheckRun } from './lib/prBodyCheck.mjs'
import { newDependencies, prChanges } from './lib/prChanges.mjs'
import { evaluatePrBody, resolveJudgementStage } from './pr-body-criteria.mjs'
import { GENERATED_ALLOWLIST_FILE, checkGeneratedWeight, loadRoutingTable, toolGaps } from './pr-judgement-lib.mjs'
import { SELF_WRITTEN_FILE, selfWrittenGrowth } from './self-written-lib.mjs'
import defaultAllowlist from '../docs/engineering/generated-allowlist.json' with { type: 'json' }

const repoRoot = process.env.PR_JUDGEMENT_REPO_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const git = (args) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
const SHA40_RE = /^[0-9a-f]{40}$/i

function resolveHead() {
  const explicit = process.env.PR_JUDGEMENT_HEAD_REF?.trim()
  if (explicit && !/^0+$/.test(explicit)) return baseRevision(repoRoot, explicit)
  return 'HEAD'
}

function resolveBase(headRef, target) {
  const explicit = process.env.PR_JUDGEMENT_BASE_REF?.trim()
  if (explicit && !/^0+$/.test(explicit)) return baseRevision(repoRoot, explicit)
  if (target) return prMergeBase(repoRoot, headRef, target)
  try { return prMergeBase(repoRoot, headRef) } catch { return null }
}

function shouldReportCheckRun(headSha) {
  if (process.env.PR_BODY_REPORT_CHECK_RUN !== '1') return null
  const repo = (process.env.GH_REPO || process.env.GITHUB_REPOSITORY || '').trim()
  const headRepo = (process.env.PR_HEAD_REPO || '').trim()
  if (!repo || !SHA40_RE.test(headSha)) return null
  // fork PR 的 GITHUB_TOKEN 只有只读权限，写不了 CheckRun；保持分支保护 fail-closed。
  if (headRepo && headRepo.toLowerCase() !== repo.toLowerCase()) return null
  return { repo, headSha }
}

function reportOutcome(target, { outcome, title, summary }) {
  if (!target) return
  reportPrBodyCheckRun({ repo: target.repo, headSha: target.headSha, outcome, title, summary, cwd: repoRoot })
}

function checkRunTitle(outcome, result, drift) {
  if (outcome === 'draft') return '草稿：转正式后再检查'
  const labels = result?.bottomLine?.labels ?? []
  if (outcome === 'pass') return labels.length ? `通过：非作者已核对底线（${labels.join('、')}）` : '通过：未碰底线'
  if (outcome === 'waiting') {
    const files = (result?.bottomLine?.hits ?? []).map((h) => h.path)
    const sample = files.slice(0, 2).join('、') + (files.length > 2 ? ` 等 ${files.length} 份` : '')
    return `等非作者核对：${labels.join('、')}${sample ? `（${sample}）` : ''}`
  }
  const firstFail = (drift[0] ?? result?.lines?.find((l) => l.startsWith('✖')) ?? '判据未通过').replace(/^✖\s*/, '')
  return `不通过：${firstFail}`
}

function main() {
  if (process.argv.includes('--gaps')) {
    const gaps = toolGaps(loadRoutingTable(repoRoot))
    console.log(`测试路由体检：${gaps.length} 个工具缺口（tool: missing；PR 可写「未验证：工具未建」，但缺口在这里一直挂着）：`)
    for (const gap of gaps) console.log(`  · [${gap.category}] ${gap.id}：${gap.label}\n      ${gap.toolRef}`)
    return 0
  }
  const stage = resolveJudgementStage(process.env, process.argv.slice(2))
  const parseAllowlist = (raw) => {
    if (raw === null) return null
    try { return JSON.parse(raw) } catch { return 'invalid-json' }
  }
  const headRef = resolveHead()
  const resolvedHeadSha = SHA40_RE.test(headRef) ? headRef : (() => { try { return git(['rev-parse', '--verify', `${headRef}^{commit}`]).trim() } catch { return '' } })()
  const checkTarget = shouldReportCheckRun(resolvedHeadSha)

  try {
    // Mergify 并车草稿由机器人自动开出，先于普通草稿分流，按官方 Git note 逐份核原 PR。
    if (isTrustedMergifyQueuePr({
      eventName: process.env.GITHUB_EVENT_NAME,
      authorLogin: process.env.PR_AUTHOR_LOGIN,
      headRef: process.env.PR_HEAD_REF,
      headRepoFullName: process.env.PR_HEAD_REPO,
      repository: process.env.GH_REPO || process.env.GITHUB_REPOSITORY,
    })) {
      const batch = verifyMergifyBatchPrBodies({
        cwd: repoRoot,
        headSha: headRef,
        repo: process.env.GH_REPO || process.env.GITHUB_REPOSITORY,
        batchPrNumber: process.env.NOMI_PR_NUMBER,
      })
      for (const line of batch.lines) (batch.ok ? console.log : console.error)(line)
      reportOutcome(checkTarget, {
        outcome: batch.ok ? 'pass' : 'failure',
        title: batch.ok ? `通过：批次内 ${batch.members.length} 份原 PR 均已绿` : '不通过：批次内原 PR 未全部通过 PR Body',
        summary: batch.lines.join('\n'),
      })
      return batch.ok ? 0 : 1
    }

    const pr = resolvePullRequestBody({ cwd: repoRoot })
    if (!pr.available) {
      if (pr.required) {
        const msg = `✖ PR 正文取不到，无法核对底线与签字：${pr.reason}`
        console.error(msg)
        reportOutcome(checkTarget, { outcome: 'failure', title: '判据出错：取不到 PR 正文', summary: msg })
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
        const resolved = resolveEffectiveAllowlist({ files: weightFiles, baseAllowlist, headAllowlist, fallbackAllowlist: defaultAllowlist, approved: true })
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

    const isDraft = pr.isDraft === true || (pr.isDraft === undefined && /^(?:1|true)$/i.test(process.env.PR_IS_DRAFT ?? ''))
    if (isDraft) {
      const msg = '⏳ 草稿请求不报红，转正式（Ready for review）后自动核对底线与签字。'
      console.log(msg)
      reportOutcome(checkTarget, { outcome: 'draft', title: '草稿：转正式后再检查', summary: msg })
      return 0
    }

    const base = resolveBase(headRef, comparisonTarget(repoRoot, pr))
    const title = pr.title ?? process.env.NOMI_PR_TITLE
    const createdAt = pr.createdAt ?? process.env.PR_JUDGEMENT_CREATED_AT ?? null
    const show = (ref, file) => { try { return git(['show', `${ref}:${file}`]) } catch { return null } }
    let result
    let checkedFiles
    if (!base) {
      if (Array.isArray(pr.files) && pr.files.length > 0) {
        checkedFiles = pr.files
        result = evaluatePrBody({
          title,
          body: pr.body,
          files: pr.files,
          comments: pr.comments,
          createdAt,
          stage,
          evidence: { headSha: pr.headRefOid ?? null },
        })
      } else {
        const msg = '✖ 拿不到可信 base（merge-base(HEAD, origin/main)）且无 PR 文件列表，无法判改动范围（fail-closed）'
        console.error(msg)
        reportOutcome(checkTarget, { outcome: 'failure', title: '判据出错：拿不到比对基线', summary: msg })
        return 1
      }
    } else {
      process.env.PR_JUDGEMENT_BASE_REF = base
      const { files, addedByFile } = prChanges({ git, base, head: headRef, contentScope: '^$' })
      checkedFiles = files
      const touchedAllowlist = files.some((file) => file.path === GENERATED_ALLOWLIST_FILE)
      const baseAllowlist = parseAllowlist(show(base, GENERATED_ALLOWLIST_FILE))
      const headAllowlist = touchedAllowlist
        ? (files.find((file) => file.path === GENERATED_ALLOWLIST_FILE)?.status === 'D' ? 'deleted' : parseAllowlist(show(headRef, GENERATED_ALLOWLIST_FILE)))
        : undefined
      const newDependencyNames = newDependencies({ git, base, head: headRef })
      const registryText = show(headRef, SELF_WRITTEN_FILE)
      const growth = registryText === null ? null : selfWrittenGrowth({ git, base, head: headRef, registry: JSON.parse(registryText) })
      result = evaluatePrBody({
        selfWrittenGrowth: growth,
        newDependencyNames,
        title,
        body: pr.body,
        files,
        comments: pr.comments,
        baseAllowlist,
        headAllowlist,
        addedByFile,
        createdAt,
        stage,
      })
    }

    const drift = permissionListDrift(checkedFiles, (file) => show(headRef, file))
    const outcome = drift.length > 0 ? 'failure' : result.status
    const labels = result.bottomLine?.labels ?? []
    const summaryLines = [
      `PR 正文判据（${stage === 'merge' ? '合并档' : '推送档'}，正文取自 ${pr.source}）：底线命中 = ${labels.length ? labels.join('、') : '（无）'}`,
      ...result.lines,
      ...drift.map((line) => `✖ ${line}`),
    ]
    for (const line of summaryLines) console.log(line)

    reportOutcome(checkTarget, {
      outcome,
      title: checkRunTitle(outcome, result, drift),
      summary: summaryLines.join('\n'),
    })

    if (outcome === 'pass') {
      console.log(`✅ PR 正文判据通过（${stage === 'merge' ? '合并档' : '推送档'}）`)
      return 0
    }
    if (outcome === 'waiting') {
      console.log('⏳ 在等非作者核对（黄灯，不是红）。非作者在评论或正文写「通过 <提交号>」后会自动变绿。')
      // 云端已把同名 CheckRun 设为 queued（黄灯挡合并），runner 退出 0 避免挂红叉；本机合并档命令行仍返回 1 提示未就绪。
      return checkTarget ? 0 : 1
    }
    if (drift.length) {
      for (const line of drift) console.error(`✖ ${line}`)
    } else if (!result.weight.ok) {
      console.error('✖ 请修正上述文件或登记表后重新提交。')
    } else {
      console.error(stage === 'merge'
        ? '✖ PR 正文判据（合并档）未通过：处理上方问题后会自动重判。'
        : '✖ PR 正文判据（推送档）未通过：请修正后重试。')
    }
    return 1
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error).split('\n')[0]
    console.error(`✖ PR 正文判据执行出错：${message}`)
    try {
      reportOutcome(checkTarget, { outcome: 'failure', title: '判据执行出错（fail-closed）', summary: message })
    } catch { /* 上报失败不掩盖主错 */ }
    return 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main()
