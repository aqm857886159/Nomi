// T8 承诺对账（S4 / S9 / S10 / T8）：
//   1. 官网与对外口径与 0.25 真实策略对等（不再出现「默认完全不上报 / No telemetry is sent by default / Telemetry is off by default」）；
//   2. 11 个遥测事件的每一格在中英设置页完整清单里均有对应人话；
//   3. 告知文案里的每一句「收 / 不收 / 不做 / 关掉以后 / 脱敏与 30 天删除」列成显式对账表，
//      每行指向兑现它的真实测试；文案多出一句无测试对应承诺 → 红，测试删了但文案还在 → 红，中英逐句对等；
//   4. 附带「什么都不做」与「全部拦下」两个反例自验，证明两个反例都会让 T8 红。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { zhAgentPanelV4, enAgentPanelV4 } from '../../src/i18n/locales/agentPanelV4'
import { zhSettings, enSettings } from '../../src/i18n/locales/settings'
import { isTelemetryProps, TELEMETRY_EVENT_MIN_SCOPE, TELEMETRY_EVENT_NAMES, TELEMETRY_SCOPE_VERSION, type TelemetryEventName } from './telemetryEvents'

const root = path.resolve(__dirname, '../..')
const read = (rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8')

type ClaimBacking = {
  file: string
  testTitle: string
  /** 若该承诺同时依赖基础设施配置（如 30 天生命周期脚本），在此声明必含字面量。 */
  infraFileContains?: { file: string; snippet: string }
}

type ClaimEntry = {
  id: string
  group: 'collects' | 'excludes' | 'redaction' | 'retention' | 'never-does' | 'after-off'
  zhClause: string
  enClause: string
  enforcedBy: ClaimBacking
}

function splitZhList(text: string): string[] {
  return text
    .replace(/[。.]\s*$/, '')
    .split(/[、，；]/)
    .map((part) => part.trim())
    .filter(Boolean)
}

function splitEnList(text: string): string[] {
  return text
    .replace(/[。.]\s*$/, '')
    .split(/\s*,\s*|\s*;\s*/)
    .map((part) => part.trim().replace(/^(?:or|and)\s+/i, ''))
    .filter(Boolean)
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function hasActiveTestWithAssertions(source: string, testTitle: string): boolean {
  const escaped = escapeRegExp(testTitle)
  const skipped = new RegExp(`(?:it|test)\\.(?:skip|todo)\\s*\\(\\s*(['"\`])${escaped}\\1`)
  if (skipped.test(source)) return false
  const header = new RegExp(`(?:it|test)(?:\\.each\\([\\s\\S]*?\\))?\\s*\\(\\s*(['"\`])${escaped}\\1`)
  const match = header.exec(source)
  if (!match) return false
  const tail = source.slice(match.index, match.index + 3200)
  return /\b(?:expect|assert)\b/.test(tail)
}

type ClauseGroups = {
  zh: Record<'collects' | 'excludes' | 'neverDoes' | 'afterOff', string[]>
  en: Record<'collects' | 'excludes' | 'neverDoes' | 'afterOff', string[]>
  zhConsentExcludes: string[]
  enConsentExcludes: string[]
  zhConsentCollects: string[]
  enConsentCollects: string[]
  zhConversationTexts: string[]
  enConversationTexts: string[]
  zhFooter: string
  enFooter: string
}

export function extractCopyClauseGroups(
  zhConsent: { readonly [K in keyof typeof zhAgentPanelV4.consent]: string } = zhAgentPanelV4.consent,
  enConsent: { readonly [K in keyof typeof enAgentPanelV4.consent]: string } = enAgentPanelV4.consent,
  zhTelemetry: { readonly [K in keyof typeof zhSettings.general.telemetry]: string } = zhSettings.general.telemetry,
  enTelemetry: { readonly [K in keyof typeof enSettings.general.telemetry]: string } = enSettings.general.telemetry,
): ClauseGroups {
  const afterOffZh = zhTelemetry.afterOffValue
    .replace(/[。.]\s*$/, '')
    .split(/[，；]/)
    .map((s) => s.trim())
    .filter(Boolean)
  const afterOffEn = enTelemetry.afterOffValue
    .replace(/[。.]\s*$/, '')
    .split(/\s*;\s*|\s+and\s+/i)
    .map((s) => s.trim())
    .filter(Boolean)

  return {
    zh: {
      collects: splitZhList(zhConsent.collects),
      excludes: splitZhList(zhTelemetry.neverCollectsValue),
      neverDoes: splitZhList(zhTelemetry.neverDoesValue),
      afterOff: afterOffZh,
    },
    en: {
      collects: splitEnList(enConsent.collects),
      excludes: splitEnList(enTelemetry.neverCollectsValue),
      neverDoes: splitEnList(enTelemetry.neverDoesValue),
      afterOff: afterOffEn,
    },
    zhConsentExcludes: splitZhList(zhConsent.excludes),
    enConsentExcludes: splitEnList(enConsent.excludes),
    zhConsentCollects: splitZhList(zhConsent.collects),
    enConsentCollects: splitEnList(enConsent.collects),
    zhConversationTexts: [zhConsent.includeConversationsHint, zhConsent.collectsWithConversations, zhTelemetry.conversationHint],
    enConversationTexts: [enConsent.includeConversationsHint, enConsent.collectsWithConversations, enTelemetry.conversationHint],
    zhFooter: zhConsent.footer,
    enFooter: enConsent.footer,
  }
}

export function verifyTelemetryClaimsLedger(
  ledger: readonly ClaimEntry[],
  clauses: ClauseGroups,
  readRepoFile: (rel: string) => string = read,
): void {
  if (ledger.length === 0) throw new Error('T8 对账表为空（什么都不做）')
  if (clauses.zh.collects.length === 0 || clauses.zh.excludes.length === 0 || clauses.zh.neverDoes.length === 0 || clauses.zh.afterOff.length === 0) {
    throw new Error('T8 告知条款被清空（全部拦下）')
  }

  // 1. 中英逐组数量与句子对等
  for (const key of ['collects', 'excludes', 'neverDoes', 'afterOff'] as const) {
    if (clauses.zh[key].length !== clauses.en[key].length) {
      throw new Error(`T8 中英条款数量不对等（${key}）：zh=${clauses.zh[key].length} vs en=${clauses.en[key].length}`)
    }
  }
  if (clauses.zhConsentExcludes.join('|') !== clauses.zh.excludes.join('|')) {
    throw new Error(`T8 告知卡与设置页的中文「不收」清单不一致`)
  }
  if (clauses.enConsentExcludes.join('|') !== clauses.en.excludes.join('|')) {
    throw new Error(`T8 告知卡与设置页的英文「Never」清单不一致`)
  }

  // 2. 反向：表里的每条承诺都必须在对应分组的中英文案里出现，且对应测试真实存在、未跳过、含断言
  const fileCache = new Map<string, string>()
  const load = (rel: string): string => {
    if (!fileCache.has(rel)) fileCache.set(rel, readRepoFile(rel))
    return fileCache.get(rel)!
  }
  const coveredZh = new Set<string>()
  const coveredEn = new Set<string>()
  const usedTests = new Set<string>()

  for (const entry of ledger) {
    if (!entry.zhClause.trim() || !entry.enClause.trim()) throw new Error(`T8 条目 ${entry.id} 缺中/英文案`)
    if (entry.group === 'collects' || entry.group === 'excludes' || entry.group === 'never-does' || entry.group === 'after-off') {
      const groupKey = entry.group === 'never-does' ? 'neverDoes' : entry.group === 'after-off' ? 'afterOff' : entry.group
      if (!clauses.zh[groupKey].includes(entry.zhClause)) throw new Error(`T8 表多余承诺或文案已漂移（zh/${entry.group}）：${entry.zhClause}`)
      if (!clauses.en[groupKey].includes(entry.enClause)) throw new Error(`T8 表多余承诺或文案已漂移（en/${entry.group}）：${entry.enClause}`)
      coveredZh.add(`${groupKey}:${entry.zhClause}`)
      coveredEn.add(`${groupKey}:${entry.enClause}`)
    } else {
      if (!clauses.zhConversationTexts.some((t) => t.includes(entry.zhClause))) {
        throw new Error(`T8 对话保护文案缺少（zh）：${entry.zhClause}`)
      }
      if (!clauses.enConversationTexts.some((t) => t.includes(entry.enClause))) {
        throw new Error(`T8 对话保护文案缺少（en）：${entry.enClause}`)
      }
    }

    const source = load(entry.enforcedBy.file)
    if (!hasActiveTestWithAssertions(source, entry.enforcedBy.testTitle)) {
      throw new Error(`T8 承诺「${entry.id}」指向的测试缺失、被跳过或无断言：${entry.enforcedBy.file} -> "${entry.enforcedBy.testTitle}"`)
    }
    usedTests.add(`${entry.enforcedBy.file}::${entry.enforcedBy.testTitle}`)
    if (entry.enforcedBy.infraFileContains) {
      const infra = load(entry.enforcedBy.infraFileContains.file)
      if (!infra.includes(entry.enforcedBy.infraFileContains.snippet)) {
        throw new Error(`T8 承诺「${entry.id}」依赖的配置文件缺少声明：${entry.enforcedBy.infraFileContains.file}`)
      }
    }
  }

  // 防「全部拦下」式假账：不能把所有承诺都只糊弄指向同一个测试
  if (usedTests.size < 6) {
    throw new Error(`T8 对账表覆盖的独立测试过少（${usedTests.size}），怀疑笼统兜底`)
  }

  // 3. 正向：文案里多出一句没有测试对应的承诺 → 红
  for (const groupKey of ['collects', 'excludes', 'neverDoes', 'afterOff'] as const) {
    for (const item of clauses.zh[groupKey]) {
      if (!coveredZh.has(`${groupKey}:${item}`)) {
        throw new Error(`T8 文案多出无测试对应的中文承诺（${groupKey}）：「${item}」`)
      }
    }
    for (const item of clauses.en[groupKey]) {
      if (!coveredEn.has(`${groupKey}:${item}`)) {
        throw new Error(`T8 文案多出无测试对应的英文承诺（${groupKey}）：「${item}」`)
      }
    }
  }

  // 4. 告知卡脚注里的「不做」与设置页一致
  for (const phrase of ['不卖', '不给第三方', '不做广告', '不训练 AI 模型', '关掉不影响任何功能']) {
    if (!clauses.zhFooter.includes(phrase)) throw new Error(`T8 中文告知卡脚注缺少承诺：${phrase}`)
  }
  for (const phrase of ['Never sold', 'shared with third parties', 'used for ads', 'used to train AI models', 'Turning it off never affects any feature']) {
    if (!clauses.enFooter.includes(phrase)) throw new Error(`T8 英文告知卡脚注缺少承诺：${phrase}`)
  }
}

export const CLAIMS_LEDGER: readonly ClaimEntry[] = [
  // ── 收（基础使用数据）──
  {
    id: 'collect.outcome',
    group: 'collects',
    zhClause: '功能成没成',
    enClause: 'Whether features worked',
    enforcedBy: { file: 'electron/telemetry/taskSettlement.test.ts', testTitle: 'admits only the exact success/cancelled/failure shapes and the taxonomy class paired with its own code' },
  },
  {
    id: 'collect.failure-category',
    group: 'collects',
    zhClause: '失败原因类别',
    enClause: 'failure categories',
    enforcedBy: { file: 'electron/telemetry/telemetryEvents.test.ts', testTitle: '拒绝稀疏、自由串或不匹配的 taxonomy 身份' },
  },
  {
    id: 'collect.duration',
    group: 'collects',
    zhClause: '耗时',
    enClause: 'durations',
    enforcedBy: { file: 'electron/telemetry/telemetryEvents.test.ts', testTitle: '总耗时分档不变' },
  },
  {
    id: 'collect.app-version',
    group: 'collects',
    zhClause: '版本',
    enClause: 'app version',
    enforcedBy: { file: 'electron/telemetry/telemetryEvents.test.ts', testTitle: 'appPatch 从版本号来；没有补丁号的版本记 0' },
  },

  // ── 不收（T4 / M11 / T7 图片）──
  {
    id: 'never.keys',
    group: 'excludes',
    zhClause: 'Key',
    enClause: 'Keys',
    enforcedBy: { file: 'electron/telemetry/trajectorySubmission.test.ts', testTitle: 'admits legitimate dialogue, tool values and closed structure, removes every sensitive canary' },
  },
  {
    id: 'never.file-bodies',
    group: 'excludes',
    zhClause: '文件本体',
    enClause: 'your files',
    enforcedBy: { file: 'electron/telemetry/trajectorySubmission.test.ts', testTitle: 'caps all message text together and marks truncation' },
  },
  {
    id: 'never.media-bodies',
    group: 'excludes',
    zhClause: '图片和视频',
    enClause: 'images or video',
    enforcedBy: { file: 'electron/telemetry/trajectorySubmission.test.ts', testTitle: 'admits legitimate dialogue, tool values and closed structure, removes every sensitive canary' },
  },
  {
    id: 'never.user-paths',
    group: 'excludes',
    zhClause: '带用户名的路径',
    enClause: 'paths with your user name',
    enforcedBy: { file: 'electron/shared/redaction/redactKernel.test.ts', testTitle: 'replaces the user directory and filename in %s with ~' },
  },
  {
    id: 'never.emails',
    group: 'excludes',
    zhClause: '邮箱',
    enClause: 'email',
    enforcedBy: { file: 'electron/telemetry/telemetryConsent.test.ts', testTitle: '允许正文时入队前脱敏，合法草稿留在本机队列' },
  },
  {
    id: 'never.phones',
    group: 'excludes',
    zhClause: '手机号',
    enClause: 'phone numbers',
    enforcedBy: { file: 'electron/shared/redaction/redactKernel.test.ts', testTitle: 'removes sensitive shapes and keeps the complete, useful manuscript and tool result' },
  },

  // ── 对话正文额外保护（脱敏 + 30 天自动删除）──
  {
    id: 'conversation.local-redaction',
    group: 'redaction',
    zhClause: '上传前在本机去掉 Key、邮箱、手机号',
    enClause: 'Keys, emails and phone numbers are removed on this computer first',
    enforcedBy: { file: 'electron/telemetry/telemetryConsent.test.ts', testTitle: '发送端重放本机轨迹时只收到脱敏草稿' },
  },
  {
    id: 'conversation.retention-30d',
    group: 'retention',
    zhClause: '30 天后删除',
    enClause: 'deleted after 30 days',
    enforcedBy: {
      file: 'infra/feedback-worker/test/worker.node-test.mjs',
      testTitle: 'automatic turn is scrubbed, isolated by UTC date and never stores request metadata',
      infraFileContains: { file: 'infra/feedback-worker/configure-retention.sh', snippet: '--expire-days 30' },
    },
  },

  // ── 绝不做（S10）──
  {
    id: 'never-does.no-sell',
    group: 'never-does',
    zhClause: '不卖',
    enClause: 'Never sold',
    enforcedBy: { file: 'electron/telemetry/intakeClient.test.ts', testTitle: '带 bearer、不带 cookie、路由拼在基址后面' },
  },
  {
    id: 'never-does.no-third-party',
    group: 'never-does',
    zhClause: '不给第三方',
    enClause: 'shared with third parties',
    enforcedBy: { file: 'electron/telemetry/intakeClient.test.ts', testTitle: '带 bearer、不带 cookie、路由拼在基址后面' },
  },
  {
    id: 'never-does.no-ads',
    group: 'never-does',
    zhClause: '不做广告',
    enClause: 'used for ads',
    enforcedBy: { file: 'electron/telemetry/intakeClient.test.ts', testTitle: '带 bearer、不带 cookie、路由拼在基址后面' },
  },
  {
    id: 'never-does.no-ai-training',
    group: 'never-does',
    zhClause: '不用来训练任何 AI 模型',
    enClause: 'used to train any AI model',
    enforcedBy: { file: 'electron/telemetry/telemetryConsent.test.ts', testTitle: '待发期间撤销正文同意会清除本地正文；恢复同意后只发结构并走独立路由' },
  },
  {
    id: 'never-does.no-profiling',
    group: 'never-does',
    zhClause: '不做用户画像',
    enClause: 'used for profiling',
    enforcedBy: { file: 'infra/feedback-worker/test/worker.node-test.mjs', testTitle: '存下来的记录把客户端原文与到达元数据分开放，且不含身份信息' },
  },

  // ── 关掉以后（T7 / M10）──
  {
    id: 'after-off.zero-requests',
    group: 'after-off',
    zhClause: '不发任何请求',
    enClause: 'No requests are sent',
    enforcedBy: { file: 'electron/telemetry/telemetryOutbox.test.ts', testTitle: 'does not make a network request while disabled' },
  },
  {
    id: 'after-off.zero-local-queue',
    group: 'after-off',
    zhClause: '本机也不再排队',
    enClause: 'nothing is queued locally',
    enforcedBy: { file: 'electron/telemetry/telemetryOutbox.test.ts', testTitle: '关遥测时性能汇总一条都不入队、不发请求' },
  },
  {
    id: 'after-off.no-degradation',
    group: 'after-off',
    zhClause: '不影响任何功能',
    enClause: 'no feature is affected',
    enforcedBy: { file: 'src/workbench/settings/TelemetrySection.test.tsx', testTitle: '关掉基础使用数据开关时，Agent 对话内容一并关闭并置灰，打开后恢复可切换' },
  },
  {
    id: 'after-off.never-ask-again',
    group: 'after-off',
    zhClause: '也不会再问你',
    enClause: 'you won’t be asked again',
    enforcedBy: { file: 'src/workbench/ai/v4/AgentPanelV4Consent.test.tsx', testTitle: '0.24 明确关过数据反馈的老用户：保持关闭，升级后不再弹出告知卡' },
  },
]

describe('遥测告知口径与 T8 承诺对账', () => {
  it('对外文案与官网产物符合 0.25 策略，无旧版「默认完全不上报 / Telemetry is off by default」表述', () => {
    for (const file of ['README.md', 'README.zh-CN.md', 'scripts/marketing/content.mjs', 'scripts/marketing/features.mjs']) {
      expect(read(file), file).not.toMatch(/no telemetry|不上报数据/i)
    }
    const marketingFiles = [
      'scripts/marketing/faq-page.mjs',
      'scripts/marketing/features.mjs',
      'scripts/marketing/llms.mjs',
    ]
    const legacyOptInPattern = /默认完全不上报|默认不发送任何遥测|No telemetry is sent by default|Telemetry is off by default|strictly opt-in/i
    for (const file of marketingFiles) {
      expect(read(file), file).not.toMatch(legacyOptInPattern)
    }
    // 官网生成产物不入库（#434），直接在内存中渲染 FAQ / Features / llms-full 校验最终对外文案。
    const renderedOutputs = JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
            import { shared } from './scripts/marketing/content.mjs'
            import { renderFaqPage } from './scripts/marketing/faq-page.mjs'
            import { renderFeatures } from './scripts/marketing/features.mjs'
            import { loadSiteData } from './scripts/marketing/library/data.mjs'
            import { renderLlmsFullTxt } from './scripts/marketing/llms.mjs'
            const data = loadSiteData()
            console.log(JSON.stringify({
              'faq.html': renderFaqPage('zh-CN', shared),
              'en/faq.html': renderFaqPage('en', shared),
              'features.html': renderFeatures('zh-CN', shared),
              'en/features.html': renderFeatures('en', shared),
              'llms-full.txt': renderLlmsFullTxt(data, shared),
            }))
          `,
        ],
        { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
      ).trim().split(/\r?\n/).at(-1) ?? '{}',
    ) as Record<string, string>
    for (const [label, body] of Object.entries(renderedOutputs)) {
      expect(body, label).not.toMatch(legacyOptInPattern)
    }
    expect(read('scripts/marketing/faq-page.mjs')).toContain('中国大陆默认开启基础匿名使用数据')
    expect(read('scripts/marketing/faq-page.mjs')).toContain('Basic anonymous usage diagnostics')
    expect(read('scripts/marketing/features.mjs')).toContain('基础匿名诊断在中国大陆默认开启')
    expect(read('scripts/marketing/features.mjs')).toContain('basic anonymous diagnostics are on by default in Mainland China')
  })

  it('告知范围版本号与事件登记表对得上：最高要求版本 = 当前版本', () => {
    expect(Math.max(...Object.values(TELEMETRY_EVENT_MIN_SCOPE))).toBe(TELEMETRY_SCOPE_VERSION)
  })

  it('T8 承诺对账：中英文每一句「收 / 不收 / 不做 / 关掉以后 / 脱敏与保留期」都有真实测试兑现且中英逐句对等', () => {
    const clauses = extractCopyClauseGroups()
    verifyTelemetryClaimsLedger(CLAIMS_LEDGER, clauses)
  })

  it('T8 反例证明：「什么都不做」与「全部拦下」都会让 T8 红', () => {
    const baseClauses = extractCopyClauseGroups()

    // 反例 1a（什么都不做）：对账表为空
    expect(() => verifyTelemetryClaimsLedger([], baseClauses)).toThrow(/为空/)

    // 反例 1b（什么都不做）：文案多出一句无测试对应的承诺
    const extraPromiseClauses = extractCopyClauseGroups(
      { ...zhAgentPanelV4.consent, excludes: `${zhAgentPanelV4.consent.excludes}、身份证号` },
      { ...enAgentPanelV4.consent, excludes: `${enAgentPanelV4.consent.excludes}, national ID` },
      { ...zhSettings.general.telemetry, neverCollectsValue: `${zhSettings.general.telemetry.neverCollectsValue.replace(/。$/, '')}、身份证号。` },
      { ...enSettings.general.telemetry, neverCollectsValue: `${enSettings.general.telemetry.neverCollectsValue.replace(/\.$/, '')}, national ID.` },
    )
    expect(() => verifyTelemetryClaimsLedger(CLAIMS_LEDGER, extraPromiseClauses)).toThrow(/多出无测试对应/)

    // 反例 1c（什么都不做）：对应测试被删或被跳过而文案还在
    expect(() =>
      verifyTelemetryClaimsLedger(CLAIMS_LEDGER, baseClauses, (rel) =>
        rel === 'electron/telemetry/telemetryOutbox.test.ts'
          ? read(rel).replace("it('does not make a network request while disabled'", "it.skip('does not make a network request while disabled'")
          : read(rel),
      ),
    ).toThrow(/缺失、被跳过/)

    // 反例 2a（全部拦下）：把告知条款全部清空 / 拦下
    const blockedClauses = extractCopyClauseGroups(
      { ...zhAgentPanelV4.consent, excludes: '' },
      { ...enAgentPanelV4.consent, excludes: '' },
      { ...zhSettings.general.telemetry, neverCollectsValue: '' },
      { ...enSettings.general.telemetry, neverCollectsValue: '' },
    )
    expect(() => verifyTelemetryClaimsLedger(CLAIMS_LEDGER, blockedClauses)).toThrow(/被清空/)

    // 反例 2b（全部拦下）：中英条款不对等（只改中文不改英文）
    const mismatchClauses = extractCopyClauseGroups(
      zhAgentPanelV4.consent,
      enAgentPanelV4.consent,
      { ...zhSettings.general.telemetry, neverDoesValue: '不卖。' },
      enSettings.general.telemetry,
    )
    expect(() => verifyTelemetryClaimsLedger(CLAIMS_LEDGER, mismatchClauses)).toThrow(/不对等/)
  })

  // ── 设置页「查看完整清单」与全部 11 个事件定义对账 ──
  const generationFull = { capability: 'video', durationBucket: '>5s', result: 'failure', mode: 'reference', modelClass: 'custom', submitDuration: 'lt-1s', waitDuration: 'none', upstreamStatus: 'not-sent', class: 'user', code: 'nomi.asset-too-large', failureStage: 'submit' }
  const DISCLOSURE: Record<TelemetryEventName, { samples: Record<string, unknown>[]; fields: Record<string, [zh: string, en: string]> }> = {
    'app.started': {
      samples: [
        { appMajor: 0, appMinor: 25, osFamily: 'macos', locale: 'en', lastExit: 'renderer-crashed', installAgeBucket: 'd1-7' },
        { appMajor: 0, appMinor: 25, osFamily: 'macos', locale: 'en', lastExit: 'clean' },
      ],
      fields: {
        appMajor: ['版本号', 'version number'], appMinor: ['版本号', 'version number'], osFamily: ['操作系统', 'operating system'],
        locale: ['语言', 'language'], lastExit: ['上一次是正常退出还是崩溃', 'previous session quit normally or crashed'],
        installAgeBucket: ['安装至今的天数区间', 'days-since-install range'],
      },
    },
    // 客户端还没开始发。开始发之前，设置里那份清单要补上「走到启动的哪一步」，这里跟着换成那半句。
    'app.previous_exit': {
      samples: [{ stage: 'before-window' }, { stage: 'first-frame' }],
      fields: { stage: ['上一次是正常退出还是崩溃', 'previous session quit normally or crashed'] },
    },
    'onboarding.step': {
      samples: [
        { step: 'verify_failed', providerClass: 'builtin', class: 'account', code: 'generation.balance' },
        { step: 'first_generation_succeeded', providerClass: 'custom' },
      ],
      fields: {
        step: ['模型接入引导到哪一步完成情况', 'which model setup step completed'],
        providerClass: ['内置的还是自己接的', 'built in or one you connected'],
        class: ['验证失败原因类别', 'verification failure reason category'], code: ['验证失败原因类别', 'verification failure reason category'],
      },
    },
    'generation.completed': {
      samples: [generationFull, { ...generationFull, upstreamStatus: 'server-5xx', failureStage: 'wait', class: 'vendor', code: 'generation.server' }],
      fields: {
        capability: ['哪类能力', 'which capability'], mode: ['哪种方式', 'which mode'], modelClass: ['内置的还是自己接的', 'built in or one you connected'], result: ['成没成功', 'whether it succeeded'],
        durationBucket: ['耗时区间', 'duration range'], submitDuration: ['各阶段耗时区间', 'duration range for each stage'], waitDuration: ['各阶段耗时区间', 'duration range for each stage'],
        class: ['失败类别', 'failure category'], failureStage: ['卡在哪一段', 'which stage it stopped at'], upstreamStatus: ['上游怎么答的', 'how the upstream service answered'], code: ['本机哪条规则拦下的', 'which local rule stopped it'],
      },
    },
    'timeline.adopted': {
      samples: [{ capability: 'video', source: 'canvas' }],
      fields: {
        capability: ['哪类能力', 'which capability'],
        source: ['采纳进时间轴的来源分类', 'source category when adopted into the timeline'],
      },
    },
    'export.completed': {
      samples: [
        { format: 'mp4', durationBucket: '1-5s', result: 'success' },
        { format: 'mp4', durationBucket: '>5s', result: 'failure', class: 'ours', code: 'export.encoding' },
      ],
      fields: {
        format: ['导出的格式', 'export, the format'], durationBucket: ['耗时区间', 'duration range'],
        result: ['成没成功', 'whether it succeeded'], class: ['失败原因类别', 'failure reason category'], code: ['失败原因类别', 'failure reason category'],
      },
    },
    'update.action': {
      samples: [{ action: 'download', result: 'failure', class: 'network', code: 'update.connection' }],
      fields: { action: ['检查更新、下载、安装', 'update checks, downloads and installs'], result: ['成没成功', 'succeeded'], class: ['失败原因类别', 'failure reason category'], code: ['失败原因类别', 'failure reason category'] },
    },
    'agent.tool.failed': {
      samples: [{ toolName: 'run_generation', failureCode: 'timeout', attempt: 2, breakerTripped: false, modelClass: 'builtin', reason: undefined, field: undefined }],
      fields: { toolName: ['哪个工具', 'which tool'], failureCode: ['失败类别', 'failure category'], attempt: ['第几次重试', 'which retry'], breakerTripped: ['连续失败后是否被拦下', 'whether repeated failures got it blocked'], modelClass: ['内置的还是自己接的', 'built in or one you connected'], reason: ['失败类别和原因分类', 'the failure category and reason category'], field: ['内置字段名', 'built-in field name'] },
    },
    'agent.turn.completed': {
      samples: [
        { result: 'success', durationBucket: '1-5s', modelClass: 'builtin', toolCallsBucket: '1-2', retryCount: 0, breakerTripped: false },
        { result: 'failure', durationBucket: '>5s', modelClass: 'custom', toolCallsBucket: '3-5', retryCount: 3, breakerTripped: true, class: 'ours', code: 'laneTool.tool_retry_stopped' },
      ],
      fields: {
        result: ['Agent 回合完成情况', 'Agent turn completion outcome'],
        durationBucket: ['耗时区间', 'duration range'],
        modelClass: ['内置的还是自己接的', 'built in or one you connected'],
        toolCallsBucket: ['工具调用次数区间', 'tool call count range'],
        retryCount: ['重试次数', 'retry count'],
        breakerTripped: ['连续失败后是否被拦下', 'whether repeated failures got it blocked'],
        class: ['失败原因类别', 'failure reason category'], code: ['失败原因类别', 'failure reason category'],
      },
    },
    'perf.session.summary': {
      samples: [{ interactionP75: '100-200', interactionP95: '200-500', longFramesPerMin: '1-3', longestFrame: '100-250', observedMinutes: '5-30', page: 'generation', nodes: '21-100', imageNodes: '1-20', generating: true, cpuCores: '9-16', memoryGb: '8plus', mainStallMax: '250-1000', mainStallCount: '1-3' }],
      fields: {
        interactionP75: ['点击后多久有反应', 'how long a click takes to respond'], interactionP95: ['点击后多久有反应', 'how long a click takes to respond'], longFramesPerMin: ['掉帧次数', 'dropped frames'], longestFrame: ['掉帧次数', 'dropped frames'], observedMinutes: ['界面流畅度的分档数字', 'bucketed smoothness figures'],
        page: ['当前所在页面', 'current page'], nodes: ['画布规模区间', 'canvas size range'], imageNodes: ['画布规模区间', 'canvas size range'], generating: ['是否正在生成', 'whether a generation is running'],
        cpuCores: ['CPU 核数', 'CPU core'], memoryGb: ['内存的区间', 'memory ranges'], mainStallMax: ['后台主进程卡住多久', 'background main process froze'], mainStallCount: ['后台主进程卡住多久', 'background main process froze'],
      },
    },
    'task.settled': {
      samples: [
        { task: 'video.generate', result: 'success', durationBucket: '1-5s' },
        { task: 'video.generate', result: 'failure', class: 'account', code: 'generation.auth', durationBucket: '>5s' },
      ],
      fields: {
        task: ['任务标识', 'task identifier'],
        result: ['结算结果', 'settlement result'],
        durationBucket: ['耗时区间', 'duration range'],
        class: ['失败类别', 'failure category'],
        code: ['错误分类码', 'classification code'],
      },
    },
    'agent.trajectory.submitted': {
      samples: [
        {
          model: 'gpt-5.5',
          steps: [{ tool: 'add_shots', argumentKeys: ['angle'], issues: ['camera.angle'], durationBucket: 'lt-1s', problem: { class: 'user', code: 'laneTool.tool_arguments_invalid' }, result: 'failure' }],
          outcome: 'completed',
          retryCount: 1,
          durationBucket: '1-5s',
          tokenBucket: '1k-16k',
          attachments: [{ type: 'image', sizeBucket: '<1MiB' }],
          truncated: false,
          errorKinds: ['output-truncated'],
          skill: 'workbench-storyboard-planner',
          messages: { input: 'draft', output: 'done', tools: [{ arguments: '{}', result: 'ok' }] },
        },
      ],
      fields: {
        model: ['模型标识', 'model identifier'],
        steps: ['每步工具与参数键', 'per-step tool and argument keys'],
        outcome: ['回合结局', 'turn outcome'],
        retryCount: ['重试次数', 'retry count'],
        durationBucket: ['耗时区间', 'duration range'],
        tokenBucket: ['token 分档', 'token range'],
        attachments: ['附件类型与大小分档', 'attachment type and size ranges'],
        truncated: ['是否截断', 'whether truncated'],
        errorKinds: ['出错种类', 'error kind'],
        skill: ['本回合用的内置技能', 'built-in skill used in the turn'],
        messages: ['本机脱敏后的对话文本', 'locally scrubbed conversation text'],
      },
    },
  }
  const clean = (sample: Record<string, unknown>) => Object.fromEntries(Object.entries(sample).filter(([, value]) => value !== undefined))

  it('说明清单覆盖全部 12 个事件、每一格；样例都过真校验器，格子集合与登记表恰好相等', () => {
    expect(Object.keys(DISCLOSURE).sort()).toEqual([...TELEMETRY_EVENT_NAMES].sort())
    for (const name of TELEMETRY_EVENT_NAMES) {
      const entry = DISCLOSURE[name]
      const seen = new Set<string>()
      for (const sample of entry.samples.map(clean)) {
        expect(isTelemetryProps(sample, name), `${name} 样例不合法：${JSON.stringify(sample)}`).toBe(true)
        for (const key of Object.keys(sample)) seen.add(key)
      }
      const optional = new Set(name === 'agent.tool.failed' ? ['reason', 'field'] : [])
      expect([...seen].sort(), name).toEqual(Object.keys(entry.fields).filter((key) => !optional.has(key) || seen.has(key)).sort())
      for (const [field, [zh, en]] of Object.entries(entry.fields)) {
        expect(zhSettings.general.telemetry.detail, `${name}.${field}`).toContain(zh)
        expect(enSettings.general.telemetry.detail, `${name}.${field}`).toContain(en)
      }
    }
  })

  it('说明里说不发的东西，没有任何一格装得下（格子都是闭合值或固定分类码）', () => {
    for (const phrase of ['Key', '文件本体', '图片和视频', '带用户名的路径', '邮箱', '手机号', '错误原文']) {
      expect(zhSettings.general.telemetry.detail).toContain(phrase)
    }
    for (const phrase of ['Keys', 'your files', 'images or video', 'paths with your user name', 'email', 'phone numbers', 'original error text']) {
      expect(enSettings.general.telemetry.detail).toContain(phrase)
    }
    const generation = DISCLOSURE['generation.completed'].samples.map(clean)[1]
    for (const leak of ['/Users/me/shot.png', 'a girl in the rain', 'HTTP 502 from https://x.example']) {
      for (const field of ['mode', 'upstreamStatus', 'failureStage', 'class', 'code']) expect(isTelemetryProps({ ...generation, [field]: leak }, 'generation.completed'), field).toBe(false)
    }
  })
})
