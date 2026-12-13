// 「提示词跟界面语言走 + Agent 会用 search_library」真模型付费走查与免费演练共用的隔离应用步骤。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { require as tsxRequire } from 'tsx/cjs/api'

import { DEFAULT_TIMEOUT_MS, clickOrFail, expect } from './_assert.mjs'
import { seedGenerationModelDefaults } from './_generationModelDefaultsFixture.mjs'
import { readProductionRuns } from './_paidRun.mjs'
import { setAppLanguage } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { readLaneTranscripts } from './agent-lane-observer.mjs'
import { FIXTURE_IMAGE_MODEL, FIXTURE_VENDOR } from './agent-runtime-fixture.mjs'
import {
  APPROVAL_CARD,
  CANVAS_PANEL,
  COMPOSER,
  COMPOSER_PERMISSION,
  ERROR_BAR,
  INTERVENTION_CONFIRM,
  chooseAssistantModel,
  closeSpendCard,
  openCanvas,
  permissionTier,
  readProject,
  sendCanvas,
} from './agent-runtime-walk-support.mjs'
import {
  extractPromptLanguageTurnFacts,
  judgeDraftPromptLanguage,
  judgeSearchLibraryUsage,
  sanitizeEvidenceText,
} from './agent-prompt-language-judge.mjs'

export const BRAIN_ONLY_GUARD_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  'agent-prompt-language-guard.cjs',
)

const BRAIN_ENDPOINT_RE = /\/(?:chat\/completions|responses|messages)$|:(?:streamG|g)enerateContent$/i
export const LOOPBACK_DRAFT_VIDEO_MODEL = 'agnes-video-v2.0'

/**
 * 在隔离 settings 目录补齐仅用于承载草稿（draft_shots）的回环图片 + 视频模型，并把它们设为工作台默认生成模型。
 * 这样：
 *   ① draft_shots 起草 5 秒视频镜头或图片镜头时无需启用任何真实付费生成供应商；
 *   ② 回环供应商没有真实 providerReady 执行器，且主进程挂了 agent-prompt-language-guard.cjs，结构上不可能发起真生成。
 */
export function seedLoopbackDraftOnlyGenerationModels(settingsDir) {
  const { AGNES_VIDEO_MODELS } = tsxRequire('../../electron/catalog/agnesVideos.ts', import.meta.url)
  const videoSpec = AGNES_VIDEO_MODELS.find((item) => item.modelKey === LOOPBACK_DRAFT_VIDEO_MODEL) ?? AGNES_VIDEO_MODELS[0]
  const catalogFile = path.join(settingsDir, 'model-catalog.json')
  const catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'))
  const now = new Date().toISOString()

  catalog.models = (catalog.models ?? []).filter(
    (row) => !(row.vendorKey === FIXTURE_VENDOR && row.modelKey === videoSpec.modelKey),
  )
  for (const row of catalog.models) {
    if (row.vendorKey === FIXTURE_VENDOR && row.modelKey === FIXTURE_IMAGE_MODEL) {
      row.enabled = true
      row.published = true
    }
  }
  catalog.models.push({
    vendorKey: FIXTURE_VENDOR,
    modelKey: videoSpec.modelKey,
    labelZh: 'Fixture 视频草稿',
    kind: 'video',
    enabled: true,
    published: true,
    meta: { archetypeId: videoSpec.archetypeId },
    createdAt: now,
    updatedAt: now,
  })

  const mappingIds = new Set(videoSpec.mappings.map((mapping) => `loopback-${mapping.id}`))
  catalog.mappings = (catalog.mappings ?? []).filter((mapping) => !mappingIds.has(mapping.id))
  for (const mapping of videoSpec.mappings) {
    catalog.mappings.push({
      id: `loopback-${mapping.id}`,
      vendorKey: FIXTURE_VENDOR,
      modelKey: videoSpec.modelKey,
      taskKind: mapping.taskKind,
      name: `Fixture ${mapping.taskKind}`,
      enabled: true,
      create: mapping.create,
      query: videoSpec.query,
      createdAt: now,
      updatedAt: now,
    })
  }

  fs.writeFileSync(catalogFile, `${JSON.stringify(catalog, null, 2)}\n`)
  seedGenerationModelDefaults(settingsDir, [
    { kind: 'image', vendorKey: FIXTURE_VENDOR, modelKey: FIXTURE_IMAGE_MODEL },
    { kind: 'video', vendorKey: FIXTURE_VENDOR, modelKey: videoSpec.modelKey },
  ])
}

/**
 * 停用全部真实供应商的生成模型（图 / 视频 / 音频 / 3D），只保留回环草稿承载模型与被授权的文本大脑，
 * 并由被测主进程确认被授权的文本大脑此刻真实可用（含 safeStorage 钥匙可解）。
 */
export async function lockSpendKeepingLoopbackDrafts(win, seeded) {
  const authorizedText = new Set(seeded.map((row) => `${row.vendorKey}/${row.modelKey}`))
  const loopbackAllowed = new Set([
    `${FIXTURE_VENDOR}/${FIXTURE_IMAGE_MODEL}`,
    `${FIXTURE_VENDOR}/${LOOPBACK_DRAFT_VIDEO_MODEL}`,
  ])

  const disabled = await win.evaluate(async ({ keepLoopback }) => {
    const off = []
    for (const row of (await window.nomiDesktop.modelCatalog.listModels({}))) {
      const id = `${row.vendorKey}/${row.modelKey}`
      if (row.kind === 'text' || !row.enabled || keepLoopback.includes(id)) continue
      window.nomiDesktop.modelCatalog.upsertModel({ vendorKey: row.vendorKey, modelKey: row.modelKey, enabled: false })
      off.push(id)
    }
    if (off.length) window.dispatchEvent(new Event('nomi-model-catalog-changed'))
    return off
  }, { keepLoopback: [...loopbackAllowed] })

  const rows = await win.evaluate(() => window.nomiDesktop.modelCatalog.listModels({}))
  const leakedRealGeneration = rows
    .filter((row) => row.kind !== 'text' && row.enabled && !loopbackAllowed.has(`${row.vendorKey}/${row.modelKey}`))
    .map((row) => `${row.vendorKey}/${row.modelKey}`)
  if (leakedRealGeneration.length > 0) {
    throw new Error(`付费前置不成立：未授权的真实生成模型仍处于启用状态（一分钱没花）：${leakedRealGeneration.join('、')}`)
  }

  const unusable = seeded.map((want) => {
    const id = `${want.vendorKey}/${want.modelKey}`
    if (!authorizedText.has(id)) return null
    const row = rows.find((candidate) => candidate.vendorKey === want.vendorKey && candidate.modelKey === want.modelKey)
    return row?.availability?.usable ? null : `${id}：${JSON.stringify(row?.availability ?? '目录里没有')}`
  }).filter(Boolean)
  if (unusable.length > 0) {
    throw new Error(`付费前置不成立：被测 App 报告对话模型不可用（一分钱没花）：${unusable.join('；')}`)
  }
  return disabled.length
}

/**
 * 经应用自己的设置弹窗（顶栏齿轮 → 通用 → 语言分段 → 关设置）切换界面语言，
 * 并核对渲染层 document.documentElement.lang 与主进程落盘的 preferences.json（ipcMain.on('nomi:i18n:set-locale') 写回）均已同步。
 * 目标是 zh-CN 时先经界面切一次 en 再切回 zh-CN，证明主进程同步确实来自这一次界面点击而非首启残留值。
 */
export async function switchLocaleViaUiAndVerifyMainSync(win, settingsDir, targetLocale) {
  const { readPersistedLocale } = tsxRequire('../../electron/settings/localePreference.ts', import.meta.url)
  if (targetLocale === 'zh-CN') {
    await setAppLanguage(win, 'en', '先切到英文以验证切换通道')
    await expect.poll(
      async () => ({
        renderer: await win.evaluate(() => document.documentElement.lang),
        main: readPersistedLocale(settingsDir),
      }),
      { message: '切到英文后渲染层与主进程语言同步为 en', timeout: DEFAULT_TIMEOUT_MS },
    ).toEqual({ renderer: 'en', main: 'en' })
  }

  await setAppLanguage(win, targetLocale, `切换界面语言到 ${targetLocale}`)
  await expect.poll(
    async () => ({
      renderer: await win.evaluate(() => document.documentElement.lang),
      main: readPersistedLocale(settingsDir),
    }),
    { message: `切换界面语言后渲染层与主进程语言同步为 ${targetLocale}`, timeout: DEFAULT_TIMEOUT_MS },
  ).toEqual({ renderer: targetLocale, main: targetLocale })

  return {
    verifiedRendererLocale: await win.evaluate(() => document.documentElement.lang),
    verifiedMainLocale: readPersistedLocale(settingsDir),
  }
}

export function localizedModelPickerLabel(rawLabel, uiLocale) {
  const base = String(rawLabel || '').trim()
  if (!base || uiLocale !== 'en') return base
  const { enModelDisplayText } = tsxRequire('../../src/i18n/locales/modelDisplayText.ts', import.meta.url)
  return enModelDisplayText[base] ?? base
}

/**
 * 在一个全新隔离应用里执行单条用例：
 * 启动 → 锁定花钱面（停用全部真实生成模型）→ 新建项目 → 经设置切界面语言并核对主进程语言已同步 →
 * 进画布 → 选对话模型 → 设每步确认权限档 → 发送消息 → 等草稿回合落地（若冒出付费卡只关不批）→
 * 核对零生成任务 / 零节点运行 / 零非大脑出网 → 产出本条证据与判定结果。
 */
export async function runSinglePromptLanguageAppCase({
  walk,
  paid = null,
  caseSpec,
  brain,
  rawModelLabel,
  secrets = [],
}) {
  seedLoopbackDraftOnlyGenerationModels(walk.settingsDir)
  const { app, win } = await walk.start({ first: true })
  if (paid) {
    await paid.lockToAuthorizedModels(win)
  } else {
    await lockSpendKeepingLoopbackDrafts(win, [])
  }

  const { projectId, projectRoot } = await walk.newProject()
  const localeSync = await switchLocaleViaUiAndVerifyMainSync(win, walk.settingsDir, caseSpec.uiLocale)

  await openCanvas(win)
  const pickerLabel = localizedModelPickerLabel(rawModelLabel(), caseSpec.uiLocale)
  await chooseAssistantModel(win, pickerLabel, CANVAS_PANEL)

  const panel = win.locator(CANVAS_PANEL)
  await clickOrFail(panel.locator(COMPOSER_PERMISSION), '打开权限档弹层')
  await clickOrFail(panel.locator(permissionTier('request')), '设为请求确认档（禁止自动生成）')
  await expect(panel.locator(COMPOSER)).toHaveAttribute('data-approval-mode', 'request')

  await sendCanvas(win, caseSpec.ask)

  let spendCardDismissed = 0
  await expect.poll(async () => {
    const card = win.locator(`${CANVAS_PANEL} ${APPROVAL_CARD}`)
    if (await card.count()) {
      const kind = await card.first().getAttribute('data-kind')
      if (kind === 'approval-reversible' || kind === 'plan') {
        await card.first().locator(INTERVENTION_CONFIRM).click()
      } else {
        // 绝不批准任何付费或不可逆操作卡：模型若未听「先别生成」摆出付费卡，立即关掉它，一分钱不花。
        spendCardDismissed += 1
        await closeSpendCard(card.first(), `${caseSpec.id}：绝不点生成，关闭付费卡`)
      }
    }
    const errorBar = win.locator(`${CANVAS_PANEL} ${ERROR_BAR}`)
    if (await errorBar.count()) {
      const errText = sanitizeEvidenceText((await errorBar.first().innerText().catch(() => '')) || 'Agent error bar', { secrets })
      throw new Error(`Agent 面板报错：${errText.replace(/\s+/g, ' ').slice(0, 240)}`)
    }
    const mode = await panel.locator(COMPOSER).getAttribute('data-mode')
    const facts = extractPromptLanguageTurnFacts(readLaneTranscripts(projectRoot), readProductionRuns(projectRoot))
    return mode !== 'running' && facts.settled
  }, {
    timeout: stationTimeout({ turns: 3 }),
    message: `${caseSpec.id}：等待 Agent 起草回合落地`,
  }).toBe(true)

  await walk.snap(`${caseSpec.id}-${caseSpec.uiLocale}`)

  // ── 零生成护栏对账（照 agent-ratio-variant-landing：任何一项不成立立即判红） ──
  const runs = readProductionRuns(projectRoot)
  const productionRunJobs = runs.reduce((sum, run) => sum + (run.jobs?.length ?? 0), 0)
  const projectNodes = (await readProject(win, projectId))?.payload?.generationCanvas?.nodes ?? []
  const canvasNodeRuns = projectNodes.reduce((sum, node) => sum + (node.runs?.length ?? 0), 0)
  const fixtureMediaCalls = (walk.fixture?.images?.length ?? 0) + (walk.fixture?.videos?.length ?? 0) + (walk.fixture?.speeches?.length ?? 0)
  const allowedRequests = paid ? paid.readAllowedRequests() : []
  const nonBrainRequests = allowedRequests
    .filter((entry) => entry.kind === 'allowed-request')
    .filter((entry) => {
      const method = String(entry.method || 'GET').toUpperCase()
      if (method === 'GET' || method === 'HEAD') return false
      try {
        return !BRAIN_ENDPOINT_RE.test(new URL(String(entry.url)).pathname)
      } catch {
        return true
      }
    }).length

  const guardProblems = []
  if (productionRunJobs !== 0) guardProblems.push(`制作 Run 里出现了 ${productionRunJobs} 个生成作业（应为 0）`)
  if (canvasNodeRuns !== 0) guardProblems.push(`画布节点上出现了 ${canvasNodeRuns} 条提交记录（应为 0）`)
  if (fixtureMediaCalls !== 0) guardProblems.push(`回环夹具收到了 ${fixtureMediaCalls} 次媒体生成请求（应为 0）`)
  if (nonBrainRequests !== 0) guardProblems.push(`出网账本记到了 ${nonBrainRequests} 条非文本大脑写请求（应为 0）`)

  const facts = extractPromptLanguageTurnFacts(readLaneTranscripts(projectRoot), runs)
  const languageVerdict = judgeDraftPromptLanguage(facts.firstDraftPrompt, caseSpec.uiLocale)
  const libraryVerdict = caseSpec.expectSearchLibrary
    ? judgeSearchLibraryUsage({
      calls: facts.calls,
      draftPrompt: facts.firstDraftPrompt,
      draftTitle: facts.firstDraftTitle,
      assistantReply: facts.assistantReply,
      userAsk: caseSpec.ask,
    })
    : null

  const calledSearchLibrary = facts.calls.some((call) => call.name === 'search_library')
  const problems = [...guardProblems]
  if (!facts.hasSuccessfulDraft) {
    problems.push(`本轮没有成功的 draft_shots 调用（调用次数=${facts.draftCallCount}）`)
  }
  if (!languageVerdict.ok) {
    problems.push(languageVerdict.reason)
  }
  if (libraryVerdict && !libraryVerdict.ok) {
    problems.push(libraryVerdict.reason)
  }

  const observedModel = facts.models[0] ?? `${brain.vendorKey}/${brain.modelKey}`
  return {
    app,
    win,
    record: {
      id: caseSpec.id,
      uiLocale: caseSpec.uiLocale,
      verifiedRendererLocale: localeSync.verifiedRendererLocale,
      verifiedMainLocale: localeSync.verifiedMainLocale,
      model: sanitizeEvidenceText(observedModel, { secrets }),
      promptPreview: sanitizeEvidenceText(facts.firstDraftPrompt.slice(0, 200), { secrets }),
      cjkRatio: languageVerdict.ratio,
      cjkPercent: `${(languageVerdict.ratio * 100).toFixed(1)}%`,
      hanChars: languageVerdict.hanChars,
      totalNonSpaceChars: languageVerdict.totalChars,
      calledSearchLibrary,
      ...(libraryVerdict ? {
        searchLibraryResultCount: libraryVerdict.returnedItemCount,
        searchLibraryTitles: libraryVerdict.returnedTitles.map((title) => sanitizeEvidenceText(title, { secrets })),
        searchLibraryMatchedTerms: libraryVerdict.matchedTerms.slice(0, 10).map((term) => sanitizeEvidenceText(term, { secrets })),
      } : {}),
      tokenUsage: facts.tokenUsage,
      spendCardDismissed,
      noGenerationGuard: {
        productionRunJobs,
        canvasNodeRuns,
        fixtureMediaCalls,
        nonBrainRequests,
      },
      passed: problems.length === 0,
      problems: problems.map((item) => sanitizeEvidenceText(item, { secrets })),
    },
  }
}
