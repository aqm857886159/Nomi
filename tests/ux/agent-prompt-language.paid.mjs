#!/usr/bin/env node
// 真模型付费走查 · 「生成提示词跟界面语言走（#1894）+ Agent 会用 search_library（#1896）」
// **只由协调跑；实现线一次都不许跑（含探测模式）。**
//
//   pnpm build
//   NOMI_SPEND_OK=1 node tests/ux/agent-prompt-language.paid.mjs
//
// 三条用例，每条起一个全新的隔离应用（互不串语言、会话或缓存）：
//   1. en 界面：「Draft one 5-second shot of a candle being lit in a dark room. Don't generate yet.」
//      → 读 Agent 第一次 draft_shots 写下的生成提示词，判定英文（汉字占比 < 5%，空草稿判红）。
//   2. zh 界面：「起草一个 5 秒镜头：暗房里一支蜡烛被点亮。先别生成。」
//      → 判定中文（汉字占比 > 30%，空草稿判红）。
//   3. zh 界面：「帮我在提示词库里找一条烛光氛围的提示词，然后照着它起草一个镜头，先别生成。」
//      → 事件日志里出现成功的 search_library 调用，且草稿提示词或回复用到了返回条目的标题或特征关键词。
//
// 绝不生成媒体：
//   · openPaidWalk 只授权真实资料里用户选的单个文本对话模型（real-profile 凭据密文拷进隔离副本，跑完即删，密钥不经脚本、不进日志）；
//   · 出网放行名单只含该文本模型供应商；
//   · 主进程入口额外挂载 agent-prompt-language-guard.cjs，任何非文本大脑的生成创建 POST（哪怕同在 api.apimart.ai 下）当场 ECONNREFUSED 拦下并记 blocked；
//   · 隔离目录里真实供应商的图/视频/音频生成模型全部停用，且每轮结束后逐项核对 Run 作业数=0、节点运行数=0、媒体花费=0。
// 报告落盘：docs/evidence/2026-12-13-agent-prompt-language/paid/report.json（零密钥、零本机绝对路径）。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { PAID_UNVERIFIED_EXIT_CODE } from './_paidNetwork.mjs'
import { openPaidWalk } from './_paidRun.mjs'
import { createRuntimeWalk } from './agent-runtime-walk-support.mjs'
import {
  PROMPT_LANGUAGE_CASES,
  assertCleanEvidenceText,
  installConsoleSanitizer,
  resolvePaidBrainOrRefuse,
  sanitizeEvidenceText,
  sanitizeEvidenceValue,
} from './agent-prompt-language-judge.mjs'
import {
  BRAIN_ONLY_GUARD_PATH,
  lockSpendKeepingLoopbackDrafts,
  runSinglePromptLanguageAppCase,
} from './agent-prompt-language-steps.mjs'

const SCRIPT = 'agent-prompt-language.paid.mjs'
/** 付费留档进仓库：证据摘要的家（演练写自己的证据目录，不写这里）。 */
const EVIDENCE_DIR = fileURLToPath(new URL('../../docs/evidence/2026-12-13-agent-prompt-language/paid', import.meta.url))

installConsoleSanitizer()

const { brain, source: brainSource } = resolvePaidBrainOrRefuse(SCRIPT)
const startedAt = new Date().toISOString()
const cases = []
const topFailures = []
let sawRehearsal = false
let sawUnverified = false
let lastPaid = null

for (const caseSpec of PROMPT_LANGUAGE_CASES) {
  const paid = await openPaidWalk(SCRIPT, `agent-prompt-language-${caseSpec.id}`, [brain], {
    recordAllowedBodies: true,
    lockSpendTo: lockSpendKeepingLoopbackDrafts,
    createWalk: (name, options) => createRuntimeWalk(name, {
      ...options,
      mainRequire: [BRAIN_ONLY_GUARD_PATH],
    }),
  })
  lastPaid = paid
  if (paid.rehearsal) sawRehearsal = true

  let caseError
  let caseRecord = null
  try {
    const outcome = await runSinglePromptLanguageAppCase({
      walk: paid.walk,
      paid,
      caseSpec,
      brain,
      rawModelLabel: () => paid.label(brain.vendorKey, brain.modelKey) || brain.modelKey,
    })
    caseRecord = outcome.record
    if (!caseRecord.passed) {
      throw new Error(`${caseSpec.id} 未通过：${caseRecord.problems.join('；')}`)
    }
  } catch (error) {
    caseError = error
    const cleanError = sanitizeEvidenceText(String(error?.message ?? error).slice(0, 600))
    if (!caseRecord) {
      caseRecord = {
        id: caseSpec.id,
        uiLocale: caseSpec.uiLocale,
        model: `${brain.vendorKey}/${brain.modelKey}`,
        promptPreview: '',
        cjkRatio: 0,
        cjkPercent: '0.0%',
        calledSearchLibrary: false,
        tokenUsage: paid.walk.report.spend?.text ?? { replies: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        passed: false,
        problems: [cleanError],
      }
    }
  } finally {
    const verdict = await paid.finish(caseError)
    if (!paid.rehearsal && verdict?.status === 'unverified') {
      sawUnverified = true
      caseRecord.unverified = sanitizeEvidenceText(verdict.reason ?? verdict.verdict ?? 'unverified')
    } else if (!paid.rehearsal && (caseError || !caseRecord?.passed)) {
      topFailures.push(`${caseSpec.id}: ${(caseRecord?.problems ?? [sanitizeEvidenceText(caseError?.message ?? 'failed')]).join('；')}`)
    }
    if (caseRecord) cases.push(caseRecord)
  }

  // 夜间批量演练（NOMI_PAID_REHEARSAL=no-key）在第一条走到大脑请求即已落好演练收据，无需再连起三次窗口。
  if (paid.rehearsal) break
}

const totals = cases.reduce((acc, item) => ({
  replies: acc.replies + (Number(item.tokenUsage?.replies) || 0),
  input: acc.input + (Number(item.tokenUsage?.input) || 0),
  output: acc.output + (Number(item.tokenUsage?.output) || 0),
  cacheRead: acc.cacheRead + (Number(item.tokenUsage?.cacheRead) || 0),
  cacheWrite: acc.cacheWrite + (Number(item.tokenUsage?.cacheWrite) || 0),
  total: acc.total + (Number(item.tokenUsage?.total) || 0),
}), { replies: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 })

const resultStatus = topFailures.length > 0
  ? 'failed'
  : sawUnverified
    ? 'unverified'
    : 'passed'

writePaidEvidence(lastPaid ?? { rehearsal: sawRehearsal }, {
  script: SCRIPT,
  startedAt,
  finishedAt: new Date().toISOString(),
  result: resultStatus,
  brainModel: `${brain.vendorKey}/${brain.modelKey}`,
  brainSource,
  mediaSpendCalls: 0,
  totals: { tokenUsage: totals },
  cases,
  failure: topFailures.length > 0 ? topFailures.join(' ｜ ') : null,
})

if (!sawRehearsal) {
  if (topFailures.length > 0) {
    console.error(`[prompt-language-paid] 不过：${topFailures.join(' ｜ ')}`)
    process.exitCode = 1
  } else if (sawUnverified) {
    console.log('[prompt-language-paid] 未验证（上游服务商余额或额度不足）')
    process.exitCode = PAID_UNVERIFIED_EXIT_CODE
  } else {
    console.log(`[prompt-language-paid] 3/3 全部通过 · 模型=${brain.vendorKey}/${brain.modelKey} · 总 token=${totals.total}`)
    process.exitCode = 0
  }
}

function writePaidEvidence(paid, rawReport) {
  if (paid.rehearsal) return
  const sanitized = sanitizeEvidenceValue(rawReport)
  const text = `${JSON.stringify(sanitized, null, 2)}\n`
  assertCleanEvidenceText(text)
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true })
  const file = path.join(EVIDENCE_DIR, 'report.json')
  fs.writeFileSync(file, text)
  console.log('[prompt-language-paid] 证据已写入 docs/evidence/2026-12-13-agent-prompt-language/paid/report.json')
}
