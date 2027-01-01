// 设计实验室 · 「旧模型下架」取景台（2026-12-05，拍板稿 RetiredModels.board.json）。
//
// 一屏四组，每组「今天」对「改后」：
//   · 今天（coverage shell）：现役 `BaseGenerationNode` 本体，节点 meta 是老用户夹具里的真实形状
//     （tests/fixtures/old-user-data/canvas/v0.24.1-retired-model-nodes），目录是 APIMart 内置目录的真实现役行
//     （`apimartLabRows.ts`，逐行对真身）。今天长什么样由生产决定，这里不画一个像素。
//   · 改后：同一批生产组件本体（节点 / `NodeErrorReport` / `DefaultGenerationModelsSection`），key 命中下架表，
//     原名、后继都由生产代码自己从下架表 + 目录算（2026-12-06 用户拍板后已接线，实验室不再传任何下架专用 props）。
//   · 「今天」那几格给 key 加一段不会命中下架表的尾巴（BEFORE_TABLE_SUFFIX），走同一段生产代码的「没登记」那条路。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { LabCanvasViewport } from '../labCanvasViewport'
import { holdDesignLabReady } from '../labReadyHold'
import BaseGenerationNode from '../../../workbench/generationCanvas/nodes/BaseGenerationNode'
import { NodeErrorReport } from '../../../workbench/generationCanvas/nodes/NodeErrorReport'
import { resolveNodeVisualSize } from '../../../workbench/generationCanvas/nodes/nodeSizing'
import { DefaultGenerationModelsSection } from '../../../workbench/settings/DefaultGenerationModelsSection'
import { useGenerationCanvasStore } from '../../../workbench/generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../../workbench/workbenchStore'
import { applyPushedCatalogSnapshot, getCatalogStoreState, seedModelCatalogForTests } from '../../../config/modelCatalogCache'
import type { GenerationRecommendationSnapshot, GenerationTaskRecommendation } from '../../../../electron/shared/contracts/generationRecommendationContract'
import { toCatalogModelOptions } from '../../../config/modelOptionMappers'
import type { ProfileKind } from '../../../api/desktopClient'
import type { ModelOption } from '../../../config/models'
import type { ModelCatalogModelDto } from '../../../workbench/api/modelCatalogApi'
import type { GenerationCanvasNode } from '../../../workbench/generationCanvas/model/generationCanvasTypes'
import type { GenerationModelDefaultMap } from '../../../workbench/generationCanvas/model/generationModelDefaults'
import { APIMART_AUDIO_LAB_ROWS, APIMART_IMAGE_LAB_ROWS, APIMART_VIDEO_LAB_ROWS, labCatalogRows } from './apimartLabRows'

export const RETIRED_CELL_WIDTH = 760
export const RETIRED_CELL_HEIGHT = 600
const NODE_LEFT = 210
const NODE_TOP = 40

/** 老用户夹具里的三种节点（v0.24.1-retired-model-nodes/canvas.json 原样的 meta）。 */
export type RetiredNodeCase = 'nano-banana' | 'suno' | 'suno-sfx' | 'imagen-4'

const CASES: Record<RetiredNodeCase, { kind: 'image' | 'audio'; meta: Record<string, unknown>; title: string; size: { width: number; height: number } }> = {
  'nano-banana': {
    kind: 'image', title: '雨夜街口', size: { width: 340, height: 255 },
    meta: { modelKey: 'gemini-2.5-flash-image-preview', modelVendor: 'apimart', archetype: { id: 'nano-banana', modeId: 't2i' } },
  },
  suno: {
    kind: 'audio', title: '片头配乐', size: { width: 340, height: 140 },
    meta: { modelKey: 'suno-v5.5', modelVendor: 'apimart', archetype: { id: 'suno-v5.5', modeId: 'music' } },
  },
  'suno-sfx': {
    kind: 'audio', title: '雨声', size: { width: 340, height: 140 },
    meta: { modelKey: 'suno-sounds-v5.5', modelVendor: 'apimart', archetype: { id: 'suno-sfx-v5.5', modeId: 'sfx' } },
  },
  // 没有后继的那一类（2026-07-30 上游 404 下架，表里不写 successor）：失败卡维持「换个模型」。
  'imagen-4': {
    kind: 'image', title: '雨夜街口', size: { width: 340, height: 255 },
    meta: { modelKey: 'imagen-4.0-apimart', modelVendor: 'apimart', archetype: { id: 'imagen-4' } },
  },
}

const REQUIRED_MODES = {
  image: ['text_to_image', 'image_edit'],
  audio: ['text_to_audio', 'image_to_audio', 'transcribe'],
} as const

const HEALTH = {
  ok: true,
  counts: { vendors: 1, enabledVendors: 1, models: 33, enabledModels: 33, mappings: 0, enabledMappings: 0, enabledApiKeys: 1 },
  byKind: [{ kind: 'image' as const, enabledModels: 25, executableModels: 25 }, { kind: 'audio' as const, enabledModels: 8, executableModels: 8 }],
  issues: [],
}

const rowsOf = (kind: 'image' | 'audio'): ModelCatalogModelDto[] =>
  labCatalogRows(kind === 'image' ? APIMART_IMAGE_LAB_ROWS : APIMART_AUDIO_LAB_ROWS, kind)

/** 某一档方式下的现役目录（与生产按方式取清单同口径：只列发布了这一档的行）。 */
function optionsFor(kind: 'image' | 'audio', mode?: ProfileKind): ModelOption[] {
  const rows = rowsOf(kind).filter((row) => !mode || (row.publishedModes ?? []).includes(mode))
  return toCatalogModelOptions(rows)
}

function useLocale(locale: 'zh-CN' | 'en'): boolean {
  const { i18n } = useTranslation()
  const [applied, setApplied] = React.useState(i18n.language === locale)
  React.useLayoutEffect(() => {
    if (i18n.language === locale) { setApplied(true); return undefined }
    setApplied(false)
    const release = holdDesignLabReady(`retired:locale:${locale}`)
    void i18n.changeLanguage(locale).then(() => { setApplied(true); release() })
    return release
  }, [i18n, locale])
  return applied
}

/**
 * 就绪旗从挂载起就扣住，直到生成底栏真的长出来（懒加载 chunk、目录、语言都到位）；`wanted` 给了就再真点一下它
 * （展开态由真点击得到，不另画一份）。等不到就一直不举旗 → 走查超时红，不截半成品。
 */
function useSettleThenClick(root: React.RefObject<HTMLElement | null>, wanted: string | null, enabled = true): void {
  const clicked = React.useRef(false)
  React.useEffect(() => {
    if (!enabled) return undefined
    const release = holdDesignLabReady('retired:settle')
    let cancelled = false
    const tick = (): void => {
      if (cancelled) return
      const host = root.current
      const footerReady = Boolean(host?.querySelector('[data-node-composer-footer] [data-bar-segment="model-params"] button'))
      if (footerReady && !wanted) { release(); return }
      if (footerReady && wanted) {
        const trigger = host?.querySelector<HTMLButtonElement>(wanted)
        if (trigger && !clicked.current) { clicked.current = true; trigger.click() }
        if (clicked.current) { release(); return }
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    return () => { cancelled = true; release() }
  }, [root, wanted, enabled])
}

/** 把夹具节点灌进真 store（目录按方式种真实现役行）；懒加载的生成框 chunk 到位才交出节点。 */
function useSeededRetiredNode(caseId: RetiredNodeCase, error: boolean, width?: number, beforeTable = false): GenerationCanvasNode | undefined {
  const spec = CASES[caseId]
  const [chunkReady, setChunkReady] = React.useState(false)
  React.useEffect(() => {
    void import('../../../workbench/generationCanvas/nodes/NodeGenerationComposer').then(() => setChunkReady(true))
  }, [])
  const [ready, setReady] = React.useState(false)
  React.useLayoutEffect(() => {
    seedModelCatalogForTests(HEALTH, REQUIRED_MODES[spec.kind].map((requiredMode) => ({ kind: spec.kind, requiredMode, options: optionsFor(spec.kind, requiredMode) })))
    const seeded = {
      id: 'retired-target', kind: spec.kind, categoryId: 'shots', title: spec.title, prompt: '',
      position: { x: 0, y: 0 }, size: width ? { ...spec.size, width } : spec.size,
      status: error ? 'error' : 'idle',
      ...(error ? { error: `Model is retired: ${String(spec.meta.modelKey)}` } : {}),
      meta: beforeTable ? { ...spec.meta, modelKey: `${String(spec.meta.modelKey)}${BEFORE_TABLE_SUFFIX}` } : spec.meta,
    } as GenerationCanvasNode
    useWorkbenchStore.setState({ activeCategoryId: 'shots' })
    useGenerationCanvasStore.setState({ nodes: [seeded], edges: [], selectedNodeIds: [seeded.id] })
    setReady(true)
  }, [spec, error, width, beforeTable])
  const node = useGenerationCanvasStore((state) => state.nodes.find((candidate) => candidate.id === 'retired-target'))
  return ready && chunkReady ? node : undefined
}

/** 没有生成底栏可等的格子（失败卡）：节点交出来之前扣住就绪旗。 */
function useHoldUntil(done: boolean, reason: string): void {
  const releaseRef = React.useRef<(() => void) | null>(null)
  React.useLayoutEffect(() => {
    releaseRef.current = holdDesignLabReady(reason)
    return () => releaseRef.current?.()
  }, [reason])
  React.useEffect(() => {
    if (done) releaseRef.current?.()
  }, [done])
}

const MODEL_TRIGGER = '[data-bar-segment="model-params"] button'

/**
 * 「今天」的模型格：生成框已接上下架表（NodeParameterControls 传 unavailableModel），真下架 key 只会画出改后的样子。
 * 今天的样子 = 这一行「目录里找不到、下架表里也没登记」时走的那条路（老代码对下架行就是这样）：给 key 加一段
 * 不会撞上任何目录行或下架行的尾巴，走的是同一段生产代码，只是没命中下架表（失败卡今天那几格同理：没命中 → 「换个模型」）。
 */
const BEFORE_TABLE_SUFFIX = '~before-retirement-table'

/**
 * 今天：现役节点本体 + 老用户夹具 meta + 真实目录。`open` = 点开模型菜单；`error` = 上次生成撞上「已下线」；`after` = 改后（命中下架表）。
 */
export function RetiredNodeTodayStage({ caseId, open = false, error = false, locale = 'zh-CN', after = false }: {
  caseId: RetiredNodeCase
  open?: boolean
  error?: boolean
  locale?: 'zh-CN' | 'en'
  after?: boolean
}): JSX.Element {
  const localeApplied = useLocale(locale)
  const node = useSeededRetiredNode(caseId, error, undefined, !after)
  const stageRef = React.useRef<HTMLDivElement>(null)
  const live = Boolean(node && localeApplied)
  useSettleThenClick(stageRef, error ? null : open ? MODEL_TRIGGER : null, !error)
  useHoldUntil(live, 'retired:today-node')
  return (
    <div
      data-design-lab-stage="retired-models"
      ref={stageRef}
      className="workbench-generation__canvas relative overflow-hidden rounded-nomi border border-nomi-line bg-[var(--workbench-surface)]"
      style={{ width: RETIRED_CELL_WIDTH, height: RETIRED_CELL_HEIGHT }}
    >
      <LabCanvasViewport>
        {live && node ? (
          <div className="absolute" style={{ left: NODE_LEFT, top: NODE_TOP }}>
            {/* 失败那几格不选中：只看节点上那张卡（改后那格同样不选中，两格可对照）。 */}
            <BaseGenerationNode node={node} selected={!error} />
          </div>
        ) : null}
      </LabCanvasViewport>
    </div>
  )
}

/**
 * 改后 · 模型格：同一个现役节点本体、同一个生产生成框（选中态），只是 key 命中了下架表——生成框经
 * NodeParameterControls 把 unavailableModel 传给 InlineParameterBar。和「今天」那格除了模型格，其余同一份代码。
 */
export function RetiredComposerAfterStage({ caseId, open = false, locale = 'zh-CN' }: {
  caseId: RetiredNodeCase
  open?: boolean
  locale?: 'zh-CN' | 'en'
}): JSX.Element {
  return <RetiredNodeTodayStage caseId={caseId} open={open} locale={locale} after />
}

/**
 * 改后 · 失败卡：`NodeErrorReport` 本体盖在节点正文上（与画布节点同一个容器摆法），挂在真 store 里那个节点上——
 * 后继由失败卡自己按节点模型清单算（useRetiredSuccessor），和画布同一条路。
 * `nodeWidth` 量最窄节点（MIN_NODE_WIDTH 240）下主按钮「换成 〈后继〉」放不放得下。
 */
export function RetiredFailureAfterStage({ caseId, locale = 'zh-CN', nodeWidth, openMore = false }: {
  caseId: RetiredNodeCase
  locale?: 'zh-CN' | 'en'
  nodeWidth?: number
  /** 真点一下底栏的「⋯」：收起去的「复制详情 / 反馈问题 / 技术详情」在哪里找得到。 */
  openMore?: boolean
}): JSX.Element {
  const localeApplied = useLocale(locale)
  const spec = CASES[caseId]
  // 节点本体照今天画（不选中、不带错误），错误卡按画布上的摆法盖在节点正文上（inset-0），尺寸 = 节点真实视觉尺寸。
  const node = useSeededRetiredNode(caseId, false, nodeWidth)
  const live = Boolean(node && localeApplied)
  useHoldUntil(live, 'retired:fail-node')
  const stageRef = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    if (!openMore || !live) return undefined
    const release = holdDesignLabReady('retired:open-more')
    let cancelled = false
    const tick = (): void => {
      if (cancelled) return
      const trigger = stageRef.current?.querySelector<HTMLButtonElement>('[data-overflow-trigger]')
      if (trigger) { trigger.click(); release(); return }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    return () => { cancelled = true; release() }
  }, [openMore, live])
  const visual = node ? resolveNodeVisualSize(node) : spec.size
  return (
    <div
      data-design-lab-stage="retired-models"
      ref={stageRef}
      className="workbench-generation__canvas relative overflow-hidden rounded-nomi border border-nomi-line bg-[var(--workbench-surface)]"
      style={{ width: RETIRED_CELL_WIDTH, height: RETIRED_CELL_HEIGHT }}
    >
      <LabCanvasViewport>
        {live && node ? (
          <>
            <div className="absolute" style={{ left: NODE_LEFT, top: NODE_TOP }}>
              <BaseGenerationNode node={node} selected={false} />
            </div>
            <div className="absolute" style={{ left: NODE_LEFT, top: NODE_TOP, width: visual.width, height: visual.height }}>
              <NodeErrorReport
                message={`Model is retired: ${String(spec.meta.modelKey)}`}
                meta={spec.meta}
                summaryVisible={false}
                onRetry={() => {}}
                onDismiss={() => {}}
                nodeId={node.id}
              />
            </div>
          </>
        ) : null}
      </LabCanvasViewport>
    </div>
  )
}

/** 设置页取景宽 = 设置弹窗内容区（同 settingsLabKit.SETTINGS_CELL_WIDTH）。 */
const RETIRED_SETTINGS_WIDTH = 516
const RETIRED_SETTINGS_HEIGHT = 360

const SETTINGS_MODELS: readonly ModelCatalogModelDto[] = [
  ...labCatalogRows(APIMART_IMAGE_LAB_ROWS, 'image'),
  ...labCatalogRows(APIMART_VIDEO_LAB_ROWS, 'video'),
]
// This browser lab stands in for the host's catalog snapshot. The production settings
// component must see the same recommendation shape it receives over IPC.
const fixtureRecommendation = (modelKey?: string): GenerationTaskRecommendation => {
  const choices = modelKey ? [{ vendorKey: 'apimart', modelKey, ladderRank: 0 }] : []
  return { saved: null, short: choices, long: choices }
}
const imageRecommendation = fixtureRecommendation('gpt-image-2.6-sunburst')
const videoRecommendation = fixtureRecommendation('doubao-seedance-2.5')
const emptyRecommendation = fixtureRecommendation()
const SETTINGS_RECOMMENDATIONS: GenerationRecommendationSnapshot = {
  text_to_image: imageRecommendation, image_edit: imageRecommendation,
  text_to_video: videoRecommendation, image_to_video: videoRecommendation,
  text_to_audio: emptyRecommendation, image_to_audio: emptyRecommendation,
  text_to_3d: emptyRecommendation, image_to_3d: emptyRecommendation,
  upscale: emptyRecommendation, layer_split: emptyRecommendation,
}

const SETTINGS_DEFAULTS: GenerationModelDefaultMap = { image: { vendorKey: 'apimart', modelKey: 'gemini-2.5-flash-image-preview' } }
/** 今天：同一个 key 加上没命中下架表的尾巴（见 BEFORE_TABLE_SUFFIX），走的是「目录里没有、也没登记」那条生产路。 */
const SETTINGS_DEFAULTS_TODAY: GenerationModelDefaultMap = { image: { vendorKey: 'apimart', modelKey: `gemini-2.5-flash-image-preview${BEFORE_TABLE_SUFFIX}` } }

/**
 * 设置 ·「默认生成模型」：创作者记着的默认图片模型正好是下架的 Nano Banana 第一代。
 * `after` = 真下架 key（设置自己查下架表）；今天 = 没命中下架表的 key。点「换成 X」只改这一格里的偏好（演示点一下才换）。
 */
export function RetiredSettingsStage({ after, locale = 'zh-CN' }: { after: boolean; locale?: 'zh-CN' | 'en' }): JSX.Element {
  const localeApplied = useLocale(locale)
  const [defaults, setDefaults] = React.useState<GenerationModelDefaultMap>(after ? SETTINGS_DEFAULTS : SETTINGS_DEFAULTS_TODAY)
  React.useLayoutEffect(() => {
    const current = getCatalogStoreState()
    const revision = current.status === 'ready' ? current.data.revision + 1 : 1
    applyPushedCatalogSnapshot({ revision, vendors: [{ key: 'apimart', name: 'APIMart', enabled: true, authType: 'none' }], models: SETTINGS_MODELS, mappings: [], health: HEALTH, generationRecommendations: SETTINGS_RECOMMENDATIONS })
  }, [])
  return (
    <div
      data-design-lab-stage="retired-models"
      className="overflow-hidden rounded-nomi border border-nomi-line bg-nomi-paper p-6"
      style={{ width: RETIRED_SETTINGS_WIDTH, height: RETIRED_SETTINGS_HEIGHT }}
    >
      {localeApplied ? (
        <DefaultGenerationModelsSection
          models={SETTINGS_MODELS}
          vendorNameOf={() => 'APIMart'}
          defaults={defaults}
          onChange={setDefaults}
        />
      ) : null}
    </div>
  )
}
