// 设计实验室 · 屏「付费确认」（SpendAskSplit 板，2026-11-15 拆开；失败 / 刹车 / 读不到 / 逐镜价格沿用 SpendCardQ1 板）的取景台。
//
// 格子里挂的全是生产件，实验室只喂三样夹具：
//   · 画布节点（现役画布 store）——条上和行里每一个字都从节点现读（模型名、比例、时长、清晰度、价、分镜号、本机预检）；
//   · 制作 Run（落地投影缓存）——行里的「排队中 / 已去掉，不生成」、发完那一组都从它派生；
//   · 宿主推过来的那一次出价（`PendingSpendRead`）——和主进程投影同一个形状。
// 条由生产钩子 `useAgentPanelSpendCard` 算（和真面板同一条路），条体是 `AgentPanelV4SpendCardBody`，面板是 `AgentPanelV4Panel`；
// 这一批镜头由面板挂在对话里（`GenerationReceiptPointers`，列表行 = NodePointer 生产件），没有生成记录的格子画在对话最后。
// 完成那一格的生成记录由两层真投影（pi 转录 → `projectLaneSnapshot` → `laneViewModel`）跑出来。
// 点什么都不会发出去：实验室没有宿主（按下去会弹「没有连上」那一句，这是既定语义）。
//
// 主进程那份投影（`projectPendingSpendConfirm`）跑在 Node 里，浏览器跑不了，所以出价这一份由夹具按同一个形状写出来；
// Run 与出价从同一份场景生成——两边说的是同一件事，指向元素上的样子与卡上的话不会各说各的。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { GenerationHandOverFailure, PendingSpendConfirm, PendingSpendRead, PendingSpendShot } from '../../../desktop/productionRunBridgeTypes'
import type { GenerationCanvasNode } from '../../../workbench/generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../../workbench/generationCanvas/store/generationCanvasStore'
import { useNodeExternalHighlightStore } from '../../../workbench/generationCanvas/store/nodeExternalHighlightStore'
import { useWorkbenchStore } from '../../../workbench/workbenchStore'
import { useProductionCanvasLandingStore } from '../../../workbench/production/productionCanvasLandingStore'
import { useNodePointerStore } from '../../../workbench/ai/pointer/nodePointerStore'
import { AgentPanelV4Panel, type AgentPanelV4PanelProps } from '../../../workbench/ai/v4/AgentPanelV4Panel'
import { V4ReceiptNotice } from '../../../workbench/ai/v4/AgentPanelV4Receipt'
import { DesignNumberInput } from '../../../design'
import { V4Intervention } from '../../../workbench/ai/v4/AgentPanelV4Cards'
import { useV4Labels } from '../../../workbench/ai/v4/agentPanelV4Labels'
import { AgentPanelV4SpendCardBody } from '../../../workbench/ai/v4/AgentPanelV4SpendCardBody'
import { useAgentPanelSpendCard } from '../../../workbench/ai/v4/useAgentPanelSpendCard'
import type { V4FlowItem } from '../../../workbench/ai/v4/agentPanelV4Types'
import { readableToolName, readableToolSummary } from '../../../workbench/ai/resident/residentToolDisplay'
import type { StarterVideoResolution } from '../../../../electron/shared/contracts/generationModelDefaultsContract'
import type { VendorPricePreview, VendorPriceRequest } from '../../../../electron/shared/contracts/vendorPricePreview'
import { seedModelCatalogForTests } from '../../../config/modelCatalogCache'
import { toCatalogModelOptions } from '../../../config/modelOptionMappers'
import type { ModelCatalogHealthDto, ModelCatalogModelDto } from '../../../workbench/api/modelCatalogApi'
import { resetSendCostUnitForTest } from '../../../workbench/generationCanvas/spend/sendCostUnitStore'
import { LabLocaleGate } from '../labLocaleGate'
import { holdDesignLabReady } from '../labReadyHold'
import { DESIGN_ID, DOCUMENT_ID, L, design, installPointerCatalog, useLabSettled, type Locale } from '../nodePointer/nodePointerLabKit'
import { shotArt } from '../generationList/generationListArt'
import { laneFlowItems, laneSnapshotGenerateDone } from '../v4/laneDrivenFixtures'
import { collapseV4Flow } from '../../../workbench/ai/v4/agentPanelV4Collapse'
import { labViewModelLabels, useV4Fixtures, V4_LAB_SLOT_HANDLERS, V4_PANEL_WIDTH } from '../v4/agentPanelV4LabKit'

export const SPEND_CARD_CELL_WIDTH = V4_PANEL_WIDTH + 48
export const SPEND_CARD_CELL_HEIGHT = 700

const PROJECT_ID = 'design-lab-spend-card'
const RUN_ID = 'lab-spend-run'
const OPERATION_ID = 'lab-spend-op'
const PRESENTATION_ID = `${RUN_ID}:presentation:1`
const AT = '2026-10-24T12:00:00.000Z'
/** Agent 起草时选的模型：节点上还是它，卡上就说「Nomi 选的」。 */
const DRAFTED = Object.freeze({ providerId: 'apimart', modelId: 'seedance-2' })
/** 「节点里换过模型」那一格：Agent 起草时选的是另一个，节点上现在是 Seedance。 */
const DRAFTED_OTHER = Object.freeze({ providerId: 'apimart', modelId: 'kling-3.0' })
/**
 * 用户在目录里给 Seedance 那一行填的价（点数）。卡上的价从桌面桥 `vendorPricePreview` 来（和生产同一个取数口，
 * 主进程价目主人 `quoteFinalRequest` 按用户填的价报），实验室只替主人回这一份：
 *   · flat：只有基价——每段同价，页脚印「N 段」、不出逐镜明细（板 ②）；
 *   · by-duration：5 秒档加价——各段价格不同，出「逐镜 · N 镜」明细（板 ⑧，0.7 / 0.88 积分，和发送键同一种写法）；
 *   · partial：5 秒档无价——已知印「约 N 积分」、未知印 —，底行印仅含已知项的小计并接「另有 N 项没有价格」。
 * 缺席 = 目录里没有价目（多数模型的常态）：合计整行不印（板 ⑦）。
 */
const PRICING: Record<'flat' | 'by-duration' | 'partial', Readonly<{ base: number; perDuration?: Readonly<Record<number, number>>; unknownDurations?: readonly number[] }>> = {
  flat: { base: 0.7 },
  'by-duration': { base: 0.7, perDuration: { 5: 0.18 } },
  partial: { base: 0.7, unknownDurations: [5] },
}
/** APIMart 的点数换美元（入仓快照 `creditsPerUsd`），主人报目录价时一并带上。 */
const CREDITS_PER_USD = 10

/**
 * 第一次花钱的人（CheapFirst 板）：新装、没定过默认视频模型，几镜都停在便宜那一个型号上，清晰度是卡上两格之一。
 * 他在哪一格由读盘的那条真路告诉界面（`settings.generationModelDefaults`），余额由账户桥回；价按入仓快照里 Mini 两档的每秒美元价回。
 */
export type SpendLabStarter = Readonly<{
  resolution: StarterVideoResolution
  /** 他在画布发送键旁选的单位；缺席 = 积分。 */
  unit?: 'cny'
  /** 账户里还剩多少积分。 */
  remain: number
}>
export const STARTER_MODEL = Object.freeze({ providerId: 'apimart', modelId: 'doubao-seedance-2.0' })
const STARTER_USD_PER_SECOND: Readonly<Record<StarterVideoResolution, number>> = { '480p': 0.0181512, '720p': 0.0390344 }
const STARTER_ROW = {
  modelKey: STARTER_MODEL.modelId, vendorKey: STARTER_MODEL.providerId, labelZh: 'Seedance 2.0', kind: 'video',
  meta: { archetypeId: 'seedance-2-apimart' }, enabled: true, published: true, publishedModes: ['text_to_video', 'image_to_video'],
  createdAt: '2026-12-27', updatedAt: '2026-12-27', availability: { usable: true },
}

/** 夹具最多摆几镜（板 SpendAskSplit 的 12 镜样张；宿主一次出价上限 40 由性能场景量）。 */
const SPEND_LAB_MAX_SHOTS = 12

export type SpendLabShot = Readonly<{
  /** 分镜里第几镜（1–SPEND_LAB_MAX_SHOTS）：节点标题、「镜 NN」都从这里来。 */
  shot: number
  /** 方案一图片帧要走真实图片节点；旧格默认仍是视频。 */
  kind?: 'image' | 'video'
  /** 夹具里的节点标题；不带分镜计划时，窄卡也必须按标题公共前缀截断。 */
  title?: readonly [string, string]
  /** 夹具里的提示词；缺席按镜号取。 */
  prompt?: readonly [string, string]
  /** 节点目录里的模型身份；缺席按 kind 选现有默认模型。 */
  model?: Readonly<{ providerId: string; modelId: string }>
  ratio?: '16:9' | '9:16'
  duration?: number
  resolution?: string
  offer: PendingSpendShot['offer']
  failure?: GenerationHandOverFailure
  /** 节点自己在画布上的样子（交出去的那几镜在画布上跑）。缺席 = 空闲。 */
  node?: 'submitting' | 'queued' | 'generating' | 'recoverable' | 'done' | { error: string }
  /** 正在交（handing_over）的这一镜已经绑上了画布那一次运行；缺席 = 还在排队等交。 */
  bound?: boolean
  /** 节点已经从画布上删了。 */
  deleted?: boolean
  /** 提示词是空的：本机预检判得出发不出去。 */
  emptyPrompt?: boolean
}>

export type SpendLabScenario = Readonly<{
  shots: readonly SpendLabShot[]
  /** 方案一样张的用户原话；有它时用用户气泡 + 真实工具收据布景。 */
  message?: readonly [string, string]
  closing?: readonly [string, string]
  brake?: NonNullable<PendingSpendConfirm['brake']>['reason']
  /** 读不到待决出价（那张会说话的缺卡）。 */
  unreadable?: boolean
  pricing?: keyof typeof PRICING
  /** 卡已经自己关了（完成）：出价关着，对话流里那一行 `generate` 收据下挂那一句与组指向。 */
  done?: boolean
  /** 节点里换过模型：Agent 起草时选的不是节点上现在这个。 */
  draftedOther?: boolean
  /** 第一次花钱的人：条上多出 480p / 720p 两格和账户那一处。 */
  starter?: SpendLabStarter
  /** 仅供取景的宿主决定。没有真实的整片额度或扣款。 */
  budget?: 'start' | 'near' | 'paused' | 'continued'
}>

/** 12 镜的标题（探索稿 Split / Rows 那一组）。 */
const TITLES: readonly (readonly [string, string])[] = [
  ['纸船出发', 'Paper boat departs'],
  ['越过落叶', 'Past the leaves'],
  ['漂向远处', 'Drifting away'],
  ['撞上石阶', 'Bumps the stone steps'],
  ['孩子追来', 'A child runs after it'],
  ['伸手去够', 'Reaching for it'],
  ['水面倒影', 'Reflection on the water'],
  ['雨又落下', 'Rain falls again'],
  ['纸船打转', 'The boat spins'],
  ['钻进涵洞', 'Into the culvert'],
  ['亮处出来', 'Out into the light'],
  ['汇入小河', 'Joining the river'],
]
const PROMPTS: readonly (readonly [string, string])[] = [
  ['清晨的小河，一只纸船被轻轻放进水里，镜头贴着水面跟着它出发', 'A paper boat is set on a quiet morning stream; the camera follows it at water level'],
  ['纸船穿过漂在水面的落叶，叶子擦过船身，慢慢转了个弯', 'The boat threads through floating leaves that brush its sides as it turns'],
  ['远景：纸船越漂越远，变成河面上一个小白点', 'Wide shot: the boat drifts away until it is a small white dot on the river'],
]
const TONES = ['#c9d6dc|#93a9b8', '#3d4f5c|#c7a46a', '#a8b9a0|#5d7a63'] as const
const titleOf = (shot: number): readonly [string, string] => TITLES[(shot - 1) % TITLES.length]!
const promptOf = (shot: number): readonly [string, string] => {
  const known = PROMPTS[shot - 1]
  if (known) return known
  const [zh, en] = titleOf(shot)
  return [`雨后的小河，${zh}，镜头贴着水面`, `After the rain on the stream: ${en.toLowerCase()}, camera at water level`]
}
const toneOf = (shot: number): string => TONES[(shot - 1) % TONES.length]!

const shotIdOf = (shot: Pick<SpendLabShot, 'shot'>): string => `lab-shot-${shot.shot}`
export const spendLabNodeId = (shot: number): string => `lab-spend-node-${shot}`

const IMAGE_MODEL = Object.freeze({ providerId: 'apimart', modelId: 'gpt-image-2' })

function shotKind(shot: SpendLabShot): 'image' | 'video' {
  return shot.kind ?? 'video'
}

function shotModel(shot: SpendLabShot): Readonly<{ providerId: string; modelId: string }> {
  return shot.model ?? (shotKind(shot) === 'image' ? IMAGE_MODEL : DRAFTED)
}

function labNode(shot: SpendLabShot, locale: Locale, starter?: SpendLabStarter): GenerationCanvasNode {
  const kind = shotKind(shot)
  const model = shotModel(shot)
  const ratio = shot.ratio ?? '16:9'
  const portrait = ratio === '9:16'
  const updatedAt = Date.now()
  return {
    id: spendLabNodeId(shot.shot),
    kind,
    categoryId: 'shots',
    title: shot.title ? L(locale, shot.title[0], shot.title[1]) : L(locale, titleOf(shot.shot)[0], titleOf(shot.shot)[1]),
    prompt: shot.emptyPrompt ? '' : L(locale, ...(shot.prompt ?? promptOf(shot.shot))),
    position: { x: 0, y: 0 },
    size: portrait ? { width: 192, height: 340 } : { width: 340, height: 192 },
    ...(typeof shot.node === 'object'
      ? { status: 'error', error: shot.node.error }
      : {
          status: shot.node === 'done'
            ? 'success'
            : shot.node === 'queued'
              ? 'queued'
              : shot.node === 'recoverable'
                ? 'recoverable'
                : shot.node
                  ? 'running'
                  : 'idle',
        }),
    // 「提交中」= 节点自己的运行记录走到把任务发给模型那一步（状态条读的就是这一格）。没有开始时间时状态条用进度更新时间计秒。
    ...(shot.node === 'submitting' ? { progress: { heartbeat: { phase: 'requesting' as const, updatedAt }, updatedAt } } : {}),
    // 无头 Chromium 不解 H.264：结果给成首帧图（指向元素读的也正是这一张）。
    ...(shot.node === 'done' ? { result: { id: `lab-spend-art-${shot.shot}`, type: 'image' as const, url: shotArt(shot.shot, ratio, toneOf(shot.shot)), createdAt: 1 } } : {}),
    meta: {
      modelKey: model.modelId, modelVendor: model.providerId, aspect_ratio: ratio,
      ...(kind === 'video' ? { duration: shot.duration ?? 4 } : {}),
      resolution: starter?.resolution ?? shot.resolution ?? (kind === 'image' ? '1K' : '480p'),
      ...(starter ? { modelAuto: true, archetype: { id: 'seedance-2-apimart', modeId: 't2v', variantId: 'mini' } } : {}),
      // The four approved image frames intentionally have no storyboard shot
      // number: the shared title prefix is the thing being tested in narrow width.
      ...(kind === 'video' ? { storyboardDesignId: DESIGN_ID, shotId: `s${shot.shot}` } : {}),
      productionRunId: RUN_ID, productionShotId: shotIdOf(shot),
    },
  } as GenerationCanvasNode
}

/** 这一次出价交到哪一步（`GenerationPresentation.handOvers` 那一笔）。还没决定 / 去掉了 / 节点上自己拿走了的没有这一笔。 */
function handOversOf(shot: SpendLabShot) {
  const base = { shotId: shotIdOf(shot), by: 'gesture' as const, at: AT }
  const canvasRunId = `canvas-${shotIdOf(shot)}`
  switch (shot.offer) {
    case 'handing_over': return [shot.bound ? { ...base, canvasRunId } : base]
    case 'sent': return [{ ...base, canvasRunId, settled: { at: AT, outcome: 'accepted' as const } }]
    case 'unknown': return [{ ...base, canvasRunId, settled: { at: AT, outcome: 'unknown' as const } }]
    case 'not_sent': return [{ ...base, canvasRunId, settled: { at: AT, outcome: 'not_sent' as const, ...(shot.failure ? { failure: shot.failure } : {}) } }]
    default: return []
  }
}

/** 画布认领了这一镜的这一次尝试：交给画布的（via handover）、节点上自己点的（via node，带着认领那一刻开着的出价）。 */
function claimOf(shot: SpendLabShot) {
  const claim = { by: 'canvas' as const, attempt: 1, claimedAt: AT, presentationId: PRESENTATION_ID }
  if (shot.offer === 'taken_by_canvas') return { claim: { ...claim, via: 'node' as const } }
  if (shot.offer === 'sent' || shot.offer === 'unknown' || (shot.offer === 'handing_over' && shot.bound)) {
    return { claim: { ...claim, via: 'handover' as const, canvasRunId: `canvas-${shotIdOf(shot)}` } }
  }
  return {}
}

/** 落地投影缓存里的那份 Run：出价（开着 / 已关）、去掉了哪几镜、交到哪一步——节点上的小标、收据下那几镜从它派生。 */
function labRun(scenario: SpendLabScenario, locale: Locale) {
  const first = scenario.shots[0]
  const kind = first ? shotKind(first) : 'video'
  const model = first ? shotModel(first) : DRAFTED
  const candidate = { candidateId: 'lab-spend-candidate', revision: 1, moduleId: 'm', providerId: model.providerId, modelId: model.modelId, mode: kind === 'image' ? 't2i' : 't2v', prompt: '', parameters: {}, references: [] }
  return {
    runId: RUN_ID, projectId: PROJECT_ID, status: 'running', jobs: [], gates: [], origin: { host: 'nomi' },
    generationPlan: {
      operationId: OPERATION_ID, state: 'draft', candidate, nodeId: 'lab-spend-plan', updatedAt: AT,
      shots: scenario.shots.map((shot) => ({
        shotId: shotIdOf(shot),
        ...(shot.deleted ? { canvasDetached: true } : { nodeId: spendLabNodeId(shot.shot) }),
        title: shot.title ? L(locale, shot.title[0], shot.title[1]) : L(locale, titleOf(shot.shot)[0], titleOf(shot.shot)[1]),
        candidate: { ...candidate, candidateId: shotIdOf(shot) },
        updatedAt: AT,
        ...claimOf(shot),
      })),
      presentations: [{
        presentationId: PRESENTATION_ID, presentationEpoch: 1, shotIds: scenario.shots.map(shotIdOf), openedAt: AT, fromGate: 0,
        removed: scenario.shots.filter((shot) => shot.offer === 'removed' && !shot.deleted).map((shot) => ({ shotId: shotIdOf(shot), at: AT })),
        handOvers: scenario.shots.flatMap(handOversOf),
        ...(scenario.done ? { closed: { at: AT, by: 'handed_to_canvas' } } : {}),
      }],
    },
  }
}

/** 主进程推过来的那一笔（`projectPendingSpendConfirm` 的形状）。卡关了就没有这一笔。 */
function labRead(scenario: SpendLabScenario): PendingSpendRead {
  if (scenario.unreadable) return { surface: 'unreadable', reason: 'surface-unavailable' }
  if (scenario.done) return { surface: 'ready', rows: [] }
  const pending: PendingSpendConfirm = {
    projectId: PROJECT_ID, runId: RUN_ID, operationId: OPERATION_ID, planVersion: 1, quoteId: 'lab-spend-quote', handOverRevision: 0,
    presentationId: PRESENTATION_ID, presentationEpoch: 1, currency: 'CNY',
    ...(scenario.brake ? { brake: { reason: scenario.brake } } : {}),
    shots: scenario.shots.map((shot) => ({
      shotId: shotIdOf(shot), nodeId: spendLabNodeId(shot.shot), index: shot.shot, kind: shotKind(shot),
      draftedModel: scenario.draftedOther ? DRAFTED_OTHER : shotModel(shot), offer: shot.offer,
      ...(shot.failure ? { failure: shot.failure } : {}),
    })),
  }
  return { surface: 'ready', rows: [pending] }
}

/**
 * 只读目录桥（沿用指向元素那一屏：共用夹具的行 + 主进程投影会给的「能用」），再挂上约价那一个方法：
 * 有价目的格子替价目主人按这一镜的请求回用户填的价（只有 Seedance / 图片默认模型那一行填了价），其余回 null（键上什么都不印）。
 */
function installSpendCatalog(pricing: (typeof PRICING)[keyof typeof PRICING] | undefined): void {
  installPointerCatalog()
  const bridge = (window as unknown as { nomiDesktop: Record<string, unknown> }).nomiDesktop
  const vendorPricePreview = async (payload: VendorPriceRequest): Promise<VendorPricePreview | null> => {
    const extras = payload.request.extras ?? {}
    const modelKey = extras.modelKey
    if (!pricing || (modelKey !== DRAFTED.modelId && modelKey !== IMAGE_MODEL.modelId)) return null
    const duration = Number(extras.duration)
    if (pricing.unknownDurations?.includes(duration)) return null
    const credits = pricing.base + (pricing.perDuration?.[duration] ?? 0)
    return {
      kind: 'estimate', origin: 'catalog', unit: 'usd', usd: credits / CREDITS_PER_USD, credits,
      creditsConversionAsOf: '2026-11-23', source: `catalog:${payload.vendorKey}/${String(modelKey)}`,
    }
  }
  bridge.onboarding = { vendorPricePreview }
}

/** 第一次花钱的人那几格：目录里多便宜那一个型号，外加「他停在哪一格」、余额、两档的价。 */
function installStarter(starter: SpendLabStarter): void {
  const bridge = (window as unknown as { nomiDesktop: Record<string, unknown> }).nomiDesktop
  const catalog = bridge.modelCatalog as { listModels: (params?: { kind?: string }) => unknown[]; health: () => ModelCatalogHealthDto }
  const listed = catalog.listModels
  catalog.listModels = (params) => [...listed(params), ...(params?.kind && params.kind !== STARTER_ROW.kind ? [] : [STARTER_ROW])]
  const options = toCatalogModelOptions(catalog.listModels({ kind: 'video' }) as ModelCatalogModelDto[])
  seedModelCatalogForTests(catalog.health(), [
    { kind: 'video', requiredMode: 'text_to_video', options },
    { kind: 'video', requiredMode: 'image_to_video', options },
  ])
  bridge.settings = {
    generationModelDefaults: {
      get: async () => ({ schemaVersion: 2, byKind: {}, starterVideoResolution: starter.resolution }),
      set: async (value: unknown) => value,
    },
  }
  bridge.onboarding = {
    vendorPricePreview: async (payload: VendorPriceRequest): Promise<VendorPricePreview | null> => {
      const extras = payload.request.extras ?? {}
      const usd = STARTER_USD_PER_SECOND[extras.resolution as StarterVideoResolution] * Number(extras.duration)
      if (extras.modelKey !== STARTER_MODEL.modelId || !Number.isFinite(usd)) return null
      return { kind: 'estimate', origin: 'catalog', unit: 'usd', usd, credits: usd * CREDITS_PER_USD, creditsConversionAsOf: '2026-11-23', source: `catalog:${payload.vendorKey}/${STARTER_MODEL.modelId}` }
    },
    vendorAccountBalance: async () => ({ remainCredits: starter.remain, remainUsd: starter.remain / CREDITS_PER_USD, unlimited: false, topUpUrl: 'https://apimart.ai/', fetchedAt: 1 }),
  }
  resetSendCostUnitForTest(starter.unit ?? 'credits')
}

/**
 * 取景布景。**没有「悬停」**：「不生成 ×」是 CSS 的 :hover / :focus-within 露的，合成的指针事件点不亮 :hover——
 * 以前这里有一个 `hover`（派一次 pointerover），拍出来是「格子亮了、× 没出来」的一张假的悬停帧（2026-10-25 协调放大看图查出）。
 * 悬停 / 点过只能由走查用真指针（Playwright 的 hover / click）做、做完再拍（tests/ux/design-lab-spend-card.walk.mjs），这里做不出来。
 */
export type SpendLabScene = Readonly<{
  /**
   * 键盘聚焦哪一个（CSS 选择器）。聚焦也会露出「不生成 ×」（:focus-within）：实验室替键盘聚焦一下——那正是板上「键盘 Tab 到它」的那一半。
   * 这是**键盘**聚焦（全局焦点环会画出来），不是鼠标点过：点过用真点击。
   */
  focus?: string
  /** 把「逐镜 · N 镜」那一块折叠展开（替手点一下）。 */
  openPerShot?: boolean
}>

/**
 * 替手点一下「逐镜 · N 镜」：原生 `<details>` 没有受控的开关，实验室只把它打开，长相由组件自己画。
 * 逐镜价是经桌面桥异步问来的（和生产同一个取数口），折叠口要等价回来才出现：逐帧等它出现再打开，
 * 走就绪旗的持有登记，不靠墙钟；最多等约 10 秒（600 帧），等不到就照实截（走查会记「应展开」）。
 */
function LabOpenPerShot(): null {
  React.useEffect(() => {
    const release = holdDesignLabReady('spend-card:open-per-shot')
    let frames = 0
    let frame = 0
    const tick = () => {
      frames += 1
      const fold = document.querySelector('[data-v4-block="price-per-item"]')
      if (fold instanceof HTMLDetailsElement) {
        fold.open = true
        frame = window.requestAnimationFrame(release)
        return
      }
      if (frames > 600) { release(); return }
      frame = window.requestAnimationFrame(tick)
    }
    frame = window.requestAnimationFrame(tick)
    return () => { window.cancelAnimationFrame(frame); release() }
  }, [])
  return null
}

/**
 * 「点了生成以后」那一格的场景：先挂着确认条、等主按钮上有了价，再换成交出去的样子（同一块面板，条自己收掉）。
 * 「3 条都发出去了，扣约多少」说的是他点头时看着的那个数，只有真的先看过那张卡才有；直接从交出去的样子开始就没有这一句。
 */
export function useSpendLabHandedOver(ask: SpendLabScenario, handedOver: SpendLabScenario): SpendLabScenario {
  const [scenario, setScenario] = React.useState(ask)
  React.useEffect(() => {
    const release = holdDesignLabReady('spend-card:handed-over')
    let frames = 0
    let frame = 0
    const tick = () => {
      frames += 1
      if (/ · .*\d/.test(document.querySelector('[data-v4-block="confirm-label"]')?.textContent ?? '')) setScenario(handedOver)
      if (frames > 600 || document.querySelector('[data-v4-block="generation-sent-line"]')) { release(); return }
      frame = window.requestAnimationFrame(tick)
    }
    frame = window.requestAnimationFrame(tick)
    return () => { window.cancelAnimationFrame(frame); release() }
  }, [handedOver])
  return scenario
}

/** 替键盘聚焦一个元素（指向元素是按钮，聚焦它 = Tab 走到它）。 */
function LabFocus({ target }: { target: string }): null {
  React.useEffect(() => {
    const release = holdDesignLabReady(`spend-card:focus:${target}`)
    const frame = window.requestAnimationFrame(() => {
      const element = document.querySelector(target)
      if (element instanceof HTMLElement) element.focus()
      window.requestAnimationFrame(release)
    })
    return () => { window.cancelAnimationFrame(frame); release() }
  }, [target])
  return null
}

/**
 * 一格的根：灌夹具（分镜方案、画布节点、Run）、钉语言；目录与结果图落定才放旗。
 * 画布先整写一次再放节点：「画布载入完」只由 restoreSnapshot 这一个写口举起，卡要它才知道节点不在就是删了。
 * `bare`：嵌进别的屏的整块面板格子里（不另加底衬，语言跟着那一屏）。
 */
export function SpendCardStage({ scenario, locale: pinned = 'zh-CN', scene = {}, bare = false, children }: {
  scenario: SpendLabScenario
  locale?: Locale
  scene?: SpendLabScene
  bare?: boolean
  children: React.ReactNode
}): JSX.Element {
  const { i18n } = useTranslation()
  // 嵌进别的屏时语言跟着那一屏（节点标题与界面同一种语言）；自己这一屏按格子钉的那一种。
  const locale: Locale = bare ? (i18n.language.startsWith('en') ? 'en' : 'zh-CN') : pinned
  React.useMemo(() => {
    installSpendCatalog(scenario.pricing ? PRICING[scenario.pricing] : undefined)
    if (scenario.starter) installStarter(scenario.starter)
  }, [scenario.pricing, scenario.starter])
  const [seeded, setSeeded] = React.useState(false)
  React.useLayoutEffect(() => {
    useWorkbenchStore.setState({ activeCategoryId: 'shots', storyboardDesignsByDocumentId: { [DOCUMENT_ID]: [design(locale)] } })
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] }, PROJECT_ID)
    useGenerationCanvasStore.setState({ nodes: scenario.shots.filter((shot) => !shot.deleted).map((shot) => labNode(shot, locale, scenario.starter)), edges: [], groups: [] })
    useProductionCanvasLandingStore.getState().setRuns(PROJECT_ID, { [RUN_ID]: labRun(scenario, locale) } as never)
    useNodeExternalHighlightStore.setState({ hoverNodeId: null, claims: [], flashNodeIds: [] })
    // 「已定位」只能由真点击立起来（走查点一下格子）：实验室不预置，免得拍出一张没人点过的「已定位」。
    useNodePointerStore.setState({ locatedNodeId: null, returnTo: null })
    setSeeded(true)
  }, [scenario, locale])
  useLabSettled(seeded)
  const content = seeded ? <>{children}{scene.openPerShot ? <LabOpenPerShot /> : null}{scene.focus ? <LabFocus target={scene.focus} /> : null}</> : null
  if (bare) return <>{content}</>
  return (
    <LabLocaleGate locale={locale}>
      <div data-design-lab-stage="spend-card" className="relative bg-nomi-bg p-6 text-nomi-ink">{content}</div>
    </LabLocaleGate>
  )
}

/**
 * 只有介入槽那一格（词表那一屏「⑤ 介入槽 · 付费」用：每种 kind 一格单件）。数据同样走生产钩子，条体同样是生产条体；
 * 这一格没有对话流，镜头那一组不画（它住在对话里）。
 */
export function SpendCardSlot({ scenario }: { scenario: SpendLabScenario }): JSX.Element | null {
  const read = React.useMemo(() => labRead(scenario), [scenario])
  const spend = useAgentPanelSpendCard(read)
  const labels = useV4Labels()
  if (!spend.slot) return null
  return (
    <V4Intervention
      {...V4_LAB_SLOT_HANDLERS}
      onConfirm={spend.primary}
      onReject={spend.discard}
      data={spend.slot}
      {...(spend.body ? { body: <AgentPanelV4SpendCardBody {...spend.body} /> } : {})}
      labels={labels.intervention}
    />
  )
}

/** Agent 那一句（起草完了，卡在下面问）。 */
const SENTENCE = (locale: Locale, count: number) => L(locale, `起草了 ${count} 个镜头。`, `Drafted ${count} ${count === 1 ? 'shot' : 'shots'}.`)

/**
 * 两层投影要的词表：和面板同一份（`labViewModelLabels`），工具那一行的人话名字换成生产那一份（`readableToolName`），
 * 收据才和真面板一个样。
 */
function useSpendLaneLabels() {
  const fx = useV4Fixtures()
  return React.useMemo(() => ({
    ...labViewModelLabels(fx, ''),
    toolLabel: (name: string, args: unknown) => readableToolName(fx.t, name, args),
    toolSummary: (name: string, args: unknown) => readableToolSummary(fx.t, name, args),
  }), [fx])
}

/**
 * 真面板：上面对话流（Agent 那一句 + 那一批镜头一行一个；完成态是那一轮——用户那句话、收起的过程行、助手结语和末尾那一组实时回执）、输入框上方那一条确认、下面输入框。条与那一组都由生产件从夹具现算（`useAgentPanelSpendCard`、
 * `laneViewModel`、`collapseV4Flow`），这里一个字都不手写。
 */
export function SpendCardPanel({ scenario, locale = 'zh-CN', width = V4_PANEL_WIDTH, height = 640, flow, composer, advanceBudget }: {
  scenario: SpendLabScenario
  locale?: Locale
  width?: number
  height?: number
  /** 换掉上面那段对话（嵌进别的屏的整块面板格子时用那一屏自己的对话）。 */
  flow?: readonly V4FlowItem[]
  composer?: AgentPanelV4PanelProps['composer']
  advanceBudget?: () => void
}): JSX.Element {
  const read = React.useMemo(() => labRead(scenario), [scenario])
  const spend = useAgentPanelSpendCard(read)
  const fx = useV4Fixtures()
  const laneLabels = useSpendLaneLabels()
  const { t } = useTranslation()
  const lead = React.useMemo<readonly V4FlowItem[]>(() => {
    if (flow) return flow
    // 和真面板同一条路：两层投影出流水，再按回合把工作折成一行过程（生成记录在折起来的那一行里，那一组与回执露在外面）。
    if (scenario.done) {
      const closing = scenario.closing && L(locale, ...scenario.closing)
      const snapshot = laneSnapshotGenerateDone(OPERATION_ID, scenario.shots.map(shotIdOf), locale === 'en', closing)
      const items = collapseV4Flow(laneFlowItems(snapshot, laneLabels), t)
      const { message } = scenario
      return message ? items.map((item) => (item.kind === 'user' ? { ...item, text: L(locale, ...message) } : item)) : items
    }
    // 等确认：真面板里 `generate` 停在预检期等人、还没回包，那一条生成记录是「进行中」、还没带出价号（号在回包里，laneViewModel 才给），
    // 那一组由面板画在它后面（`flowWithReceipts`）。这里照这个样子摆，不画一条假的「完成」。
    const prepare: V4FlowItem = {
      kind: 'tool',
      receipt: { label: L(locale, '准备生成', 'Prepare generation'), action: scenario.shots[0]?.kind === 'image' ? 'image' : 'video', status: scenario.budget === 'start' || scenario.budget === 'paused' ? 'approval-requested' : 'input-available' },
    }
    return scenario.message
      ? [{ kind: 'user', text: L(locale, scenario.message[0], scenario.message[1]) }, prepare]
      // Agent 那句话在生成记录之前：真面板里 `generate` 在预检期等人（工具还没回包），模型这一轮能说的话只会在工具调用前面，
      // 工具后面的话要等用户点完才有；所以那一组（挂在记录下面）永远在这句话下面（SpendAskSplit 板 chat.rows）。
      : [{ kind: 'assistant', text: SENTENCE(locale, scenario.shots.length), status: 'complete' }, prepare]
  }, [flow, scenario, locale, laneLabels, t])
  const body = spend.body ? <AgentPanelV4SpendCardBody {...spend.body} narrow={width <= 320} /> : null
  // 保留输入框上下文。只有「直接生成」会遇到刹车，菜单与线上共用同一档位。
  const brakeComposer = { context: fx.context, ...composer, ...(scenario.brake ? { permission: 'direct' as const } : {}) }
  // 只回放两份已知的演练决定。换档、缺价、金额尚无对应决定时不放行，也不调用宿主。
  const [limit, setLimit] = React.useState<string | number>(5)
  const { budget } = scenario
  const asking = spend.body?.asking
  const quoted = asking && asking.totals.unknownCount === 0 && !asking.totals.includesLowerBound && asking.totals.subtotals.length === 1
    && spend.resolution === '720p' && !spend.slot?.actionsDisabled
  const ready = quoted && advanceBudget && ((budget === 'start' && limit === 5 && asking.nodeIds.length === 2)
    || (budget === 'paused' && limit === 8 && asking.nodeIds.length === 1))
  const slot = budget && spend.slot && !spend.slot.progress && !ready ? { ...spend.slot, actionsDisabled: true as const } : spend.slot
  const label = L(locale, '这条最多花', 'Limit for this video')
  const budgetRow = budget && (
    <div className="flex min-w-0 flex-col gap-1.5" data-lab-budget={budget}>
      <div className="flex items-center justify-between gap-2 text-body-sm text-nomi-ink">
        <span>{label}</span>
        <DesignNumberInput
          aria-label={label} prefix="¥" value={limit} onChange={setLimit} className="w-24" size="xs"
          allowNegative={false} decimalScale={2} hideControls readOnly={budget === 'near' || budget === 'continued'}
          onKeyDown={(event) => {
            if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); event.currentTarget.blur() }
          }}
        />
      </div>
      {budget === 'start' && limit === 5 && quoted ? <V4ReceiptNotice text={L(locale, '上限内能拍前两镜。第 3 镜先不发。', 'This covers shots 1 and 2. Shot 3 will wait.')} /> : null}
      {budget === 'near' ? <V4ReceiptNotice text={L(locale, '快到上限了，第 3 镜可能会超。', 'Near the limit. There may not be enough left for shot 3.')} /> : null}
      {budget === 'paused' && limit === 5 && quoted ? <V4ReceiptNotice text={L(locale, '第 3 镜会超出上限，已暂停。前两镜已保留。', 'Paused. Shots 1 and 2 are saved. Shot 3 would exceed the limit.')} /> : null}
    </div>
  )
  return (
    <AgentPanelV4Panel
      flow={lead}
      flowTail={budgetRow}
      slotHandlers={budget
        ? { ...V4_LAB_SLOT_HANDLERS, onConfirm: () => { if (ready) advanceBudget?.() } }
        : { ...V4_LAB_SLOT_HANDLERS, onConfirm: spend.primary, onReject: spend.discard }}
      {...(slot ? { slot } : {})}
      {...(spend.slot && body ? { slotBody: body } : {})}
      width={width}
      height={height}
      composer={brakeComposer}
    />
  )
}
