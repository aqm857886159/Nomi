// 设计实验室 · 屏「画布 · 节点生成浮框底栏」的取景台与夹具。
//
// 这一屏钉的是 2026-09-11 用户拍板、**已经上线**的底栏形态（v1.1）：
//
//   [模型 ▾] [变体 ▾] [16:9 · 5s ▾]  │  [🎥] [✦] [✨]  │  ……… [↑]
//      决定出什么/花多少                    帮我写提示词         走
//   （「×N 每次生成几个」2026-10-06 用户拍板删除：按一次出一版，多版靠版本卡片铺开。）
//
//   · A 类（模型 / 参数摘要 pill / 生成）留底栏第一段与第三段；
//   · B 类（运镜 / 效果 / 优化）收成中段一簇缩小一号的纯 icon，hover 出名字，运镜已选带激活点；
//   · 锁归位回节点右上浮条（它的作用对象是**这个节点**，不是这一次生成）。
//   方案与删除清单/卡点表：docs/design/2026-09-10-node-composer-bar-v1.md。
//
// 证据强度：**每一格都是现役 `NodeGenerationComposer` 本体**（经 BaseGenerationNode 挂载），
// 排布不是在这里画的——`coverage: 'shell'`。接线之前这一屏有两格 `before` 和六格
// `component-only` 样张；形态一上线，「现状」就是 v1.1 本身，再留一格顶着「现状 · 9 件挤一行」
// 的名字去渲染新底栏，那是一句会骗人的图注，所以同 commit 删掉（P1 加新必删旧）。
//
// 参数区只有摘要 pill 一种摆法（用户 2026-09-11 04:30 纠正：02:10 拍板的逐参数 chip 只给付费确认卡）。
// 那种摆法在这一屏曾有一格「chips 模式（付费卡用）」；D2（用户 2026-10-23 拍板）付费卡上不再挂参数控件，
// 那种摆法随旧卡一起删了，这一格同 commit 删。
//
// 模型目录：实验室没有 Electron 桥，`useModelOptions` 会 catch 成空 → 参数区退化成
// 「配置模型」按钮，整屏就白画了。所以这里按 findReference 那一屏的既有手法装一个**只读桥**，
// 喂真实档案认得的 modelKey（seedance-2 / gpt-image-2）；底栏上印什么值，
// 因此全是档案 derive 出来的真货（比例 / 时长 / 清晰度），不是在这里手打的一句文案。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { LabCanvasViewport } from '../labCanvasViewport'
import { LabLocaleGate } from '../labLocaleGate'
import { installCatalogBridge } from '../../../config/offlineCatalogBridge'
import { toCatalogModelOptions } from '../../../config/modelOptionMappers'
import type { ModelParameterControl } from '../../../config/modelCatalogMeta'
import type { ModelOption } from '../../../config/models'
import { getAppLocale } from '../../../i18n'
import type { ModelCatalogModelDto } from '../../../workbench/api/modelCatalogApi'

import BaseGenerationNode from '../../../workbench/generationCanvas/nodes/BaseGenerationNode'
import InlineParameterBar from '../../../workbench/generationCanvas/nodes/InlineParameterBar'
import { composerBarSummary } from '../../../workbench/generationCanvas/nodes/composerBarSummary'
import { resolveArchetypeForOption, resolveRenderedControls, resolveRenderedMode } from '../../../workbench/generationCanvas/nodes/nodeModelArchetype'
import { parameterControlChangePatch } from '../../../workbench/generationCanvas/nodes/controls/parameterControlModel'
import { variantRecordedInMeta } from '../../../../electron/shared/modelArchetypes'
import { BUILTIN_VOICE_SUCCESSORS } from '../../../../electron/shared/audioCapabilities/seedAudio15WireFacts'
import { SEED_AUDIO_15_ARCHETYPE } from '../../../../electron/shared/modelArchetypes/seedAudio15'
import { ELEVEN_MULTILINGUAL_V2_ARCHETYPE } from '../../../../electron/shared/modelArchetypes/elevenAudio'
import type { GenerationCanvasNode } from '../../../workbench/generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../../workbench/generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../../workbench/workbenchStore'

/** 取景框：一格里要同时装下「节点卡 + 它上面的浮条 + 它下面的浮框」，三者的关系才是这一屏要看的东西。 */
export const NODE_COMPOSER_BAR_CELL_WIDTH = 900
export const NODE_COMPOSER_BAR_CELL_HEIGHT = 720

const NODE_WIDTH = 340
const NODE_HEIGHT = 192
const NODE_LEFT = 28
// 节点上方要留出**浮条的位置**（它挂在 bottom-[calc(100%+40px)]）——留少了，
// 「锁回到浮条」这件主张就直接被取景框裁掉，看不见。
const NODE_TOP = 96
export type BarKind = 'video' | 'image'

/**
 * 预热现役 composer 的 lazy chunk。
 *
 * BaseGenerationNode 用 `lazyWithChunkBoundary` 挂 NodeGenerationComposer，而实验室的「就绪旗」
 * （markReady 的两帧 rAF）**不等这个 chunk**——旗举起来了、走查照常截图，截到的是一张只有节点卡、
 * 没有浮框的图。它还是**间歇性**的（chunk 先到就正常），所以不是「等久一点」能解决的东西：
 * 这里把 chunk 变成舞台自己的前置条件，加载完再挂节点，就绪旗自然落在它后面。
 */
export const COMPOSER_CHUNK = import('../../../workbench/generationCanvas/nodes/NodeGenerationComposer')

// ── 节点夹具 ─────────────────────────────────────────────────────────────────
// meta 里的参数值就是**现役参数控件读的那些键**（controlInitialValue 直接读 meta[control.key]），
// 所以三颗 chip 上的「16:9」「5s」「1080p」是从这份夹具 derive 的，不是写死的一句文案。
function makeBarNode(kind: BarKind, options: { cameraPicked?: boolean } = {}): GenerationCanvasNode {
  const shared = {
    id: `composer-bar-${kind}`,
    categoryId: 'shots',
    position: { x: 0, y: 0 },
    size: { width: NODE_WIDTH, height: NODE_HEIGHT },
    status: 'idle' as const,
  }
  if (kind === 'video') {
    return {
      ...shared,
      kind: 'video',
      title: '雨夜街口 · 推近',
      prompt: '雨夜的老街口，霓虹倒影铺在积水上，主角撑伞从画面右侧缓步走入。',
      meta: {
        modelKey: 'seedance-2',
        modelVendor: 'apimart',
        aspect_ratio: '16:9',
        duration: 5,
        resolution: '1080p',
        generate_audio: true,
        ...(options.cameraPicked ? { cameraMovePick: { move: 'push_in', speed: 'medium', shot: 'medium' } } : {}),
      },
    } as GenerationCanvasNode
  }
  return {
    ...shared,
    kind: 'image',
    title: '雨夜街口 · 定场',
    prompt: '雨夜老街口的定场画面，霓虹与积水，冷色调，电影感。',
    meta: {
      modelKey: 'gpt-image-2',
      modelVendor: 'apimart',
      aspect_ratio: '16:9',
      resolution: '2K',
    },
  } as GenerationCanvasNode
}

/** 把夹具灌进两个真 store（节点面所有组件都从这里读，不给它们喂 props 假数据）。 */
function useSeededNode(node: GenerationCanvasNode, selected: boolean): GenerationCanvasNode | undefined {
  React.useMemo(() => installCatalogBridge(), [])
  const [chunkReady, setChunkReady] = React.useState(false)
  React.useEffect(() => { void COMPOSER_CHUNK.then(() => setChunkReady(true)) }, [])
  const [ready, setReady] = React.useState(false)
  React.useLayoutEffect(() => {
    useWorkbenchStore.setState({ activeCategoryId: 'shots' })
    useWorkbenchStore.getState().rememberCategoryViewport('shots', { zoom: 1, offset: { x: 0, y: 0 } })
    useGenerationCanvasStore.setState({
      nodes: [node],
      edges: [],
      selectedNodeIds: selected ? [node.id] : [],
    })
    setReady(true)
  }, [node, selected])
  const live = useGenerationCanvasStore((state) => state.nodes.find((candidate) => candidate.id === node.id))
  return ready && chunkReady ? live : undefined
}

function StageFrame({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <div
      data-design-lab-stage="node-composer-bar"
      className="workbench-generation__canvas relative overflow-hidden rounded-nomi border border-nomi-line bg-[var(--workbench-surface)]"
      style={{ width: NODE_COMPOSER_BAR_CELL_WIDTH, height: NODE_COMPOSER_BAR_CELL_HEIGHT }}
    >
      <LabCanvasViewport>{children}</LabCanvasViewport>
    </div>
  )
}

/**
 * 一格 = 现役 BaseGenerationNode + NodeGenerationComposer 本体。三件事同时看：
 *   ① 锁在节点右上浮条（与「复制变体 / 生成记录」同一条）；
 *   ② 提示词区右端一件控件都没有；
 *   ③ 底栏一行三段且不换行：模型/参数摘要 pill（两个值）· 运镜/效果/优化（缩小一号纯 icon，
 *      运镜已选带激活点）· 生成。
 *
 * 浮框的位置只由节点尺寸与画布缩放决定（钉在节点正下方、定宽，2026-09-25），取景台里和画布上一样。
 * 这一屏要比的是底栏里有什么、挤不挤。
 */
export function ComposerBarStage({ kind, cameraPicked = false }: { kind: BarKind; cameraPicked?: boolean }): JSX.Element {
  const fixture = React.useMemo(() => makeBarNode(kind, { cameraPicked }), [kind, cameraPicked])
  const node = useSeededNode(fixture, true)
  return (
    <StageFrame>
      {node ? (
        <div className="absolute" style={{ left: NODE_LEFT, top: NODE_TOP }}>
          <BaseGenerationNode node={node} selected />
        </div>
      ) : null}
    </StageFrame>
  )
}

// ── 参数面板：选项摊开 / 单参数直出（v1.2，2026-09-11 13:00 用户真机拍板）────────────────
//
// 这两格钉的是**点开之后**那一层：v1.1 的五格只看得到收起来的底栏，而用户当天反馈的
// 「点好几次」全发生在点开之后（pill → 面板 → 下拉 → 列表 → 选，四步）。
// 它们不套整张节点卡：参数面板只有挂在 body 上这一种摆法，浮层不在节点子树里，
// 所以两格都用 `capture: 'viewport'` 截整屏，否则截回来的是一张没有浮层的卡。
//
// 控件全部由**真实档案** derive（`resolveRenderedControls`，NodeParameterControls 用的同一个函数）：
//   · Seedance 2 = 多参数 → 面板：比例（带比例小图形）/ 清晰度 / 时长滑杆，一个下拉都没有；
//   · Seedream 5.0（火山直连）= **只声明了一个「尺寸」参数**（10 个像素档，标签长）→ pill 直出一列可点项。
//     对应用户 09-11 13:00 截图里那种「图片节点只有尺寸」的情形；这组长标签正是旧规则
//     判成「面板内下拉」的那一族。原先用的 Agnes Image 2.0 已于 12-27 退役、并入有两项参数的 2.1。
const PANEL_MODELS = [
  {
    modelKey: 'seedance-2',
    modelAlias: 'bytedance/seedance-2',
    vendorKey: 'apimart',
    labelZh: 'Seedance 2',
    kind: 'video',
    enabled: true,
    published: true,
    publishedModes: ['text_to_video'],
    createdAt: '2026-09-11',
    updatedAt: '2026-09-11',
  },
  {
    modelKey: 'doubao-seedream-5-0-260128',
    vendorKey: 'volcengine',
    labelZh: 'Seedream 5.0',
    kind: 'image',
    enabled: true,
    published: true,
    publishedModes: ['text_to_image'],
    createdAt: '2026-09-11',
    updatedAt: '2026-09-11',
  },
]

export type ParamPanelKind = 'video-panel' | 'image-solo'

export function ParamPanelStage({ kind }: { kind: ParamPanelKind }): JSX.Element {
  const wanted = kind === 'video-panel' ? 'video' : 'image'
  const modelOptions = React.useMemo(
    () => toCatalogModelOptions(PANEL_MODELS.filter((model) => model.kind === wanted) as ModelCatalogModelDto[]),
    [wanted],
  )
  const [meta, setMeta] = React.useState<Record<string, unknown>>(
    () => (kind === 'video-panel'
      ? { modelKey: 'seedance-2', modelVendor: 'apimart', aspect_ratio: '16:9', duration: 5, resolution: '1080p' }
      : { modelKey: 'doubao-seedream-5-0-260128', modelVendor: 'volcengine', size: '2048x2048' }),
  )
  const option = modelOptions[0] ?? null
  const controls = React.useMemo(
    () => resolveRenderedControls(option, meta, wanted === 'image', wanted === 'video'),
    [option, meta, wanted],
  )
  const cardRef = React.useRef<HTMLDivElement>(null)
  // 展开态由取景台**真的点一下那颗 pill** 得到，不是另画一份展开的样子。
  // 这一格没有异步目录（`toCatalogModelOptions` 是纯映射），所以 pill 在第一次布局时就在了；
  // 点不到就当场喊出来——这一格的全部信息量就在「点开之后长什么样」，静默截一张收起态是假证据。
  React.useLayoutEffect(() => {
    const trigger = cardRef.current?.querySelector<HTMLButtonElement>('[data-parameter-summary]')
    if (!trigger) throw new Error('[node-composer-bar] 找不到摘要 pill，这一格截不到展开态')
    trigger.click()
  }, [])
  return (
    <StageFrame>
      <div
        ref={cardRef}
        className="absolute left-7 rounded-nomi-lg border border-nomi-line bg-nomi-paper p-3"
        style={{ width: 560, top: kind === 'video-panel' ? 470 : 420 }}
      >
        <InlineParameterBar
          modelOptions={modelOptions}
          modelCatalogStatus={{ status: 'ready', message: '' }}
          renderedControls={controls}
          selectedModelOption={option}
          archetype={resolveArchetypeForOption(option, variantRecordedInMeta(meta, meta.modelKey))}
          meta={meta}
          onModelChange={() => {}}
          onCatalogControlChange={(control, value) => setMeta((prev) => ({ ...prev, [control.key]: value }))}
          onParameterControlChange={(control, value) => setMeta((prev) => ({ ...prev, [control.key]: value }))}
        />
      </div>
    </StageFrame>
  )
}

// #656 的三格复用现役底栏和档案。Vivi 显式选中这一格声明一段参考视频的槽计数，
// 因而可以实际开关视频；另一格是无指定音色的干净台词生成。没有素材请求或生成桥。
export type VoicePanelKind = 'vivi' | 'model-default' | 'long-list'

function VoicePanelFixture({ kind }: { kind: VoicePanelKind }): JSX.Element {
  const { t } = useTranslation()
  const longList = kind === 'long-list'
  const profile = longList ? ELEVEN_MULTILINGUAL_V2_ARCHETYPE : SEED_AUDIO_15_ARCHETYPE
  const modelKey = longList ? 'eleven_multilingual_v2' : profile.id
  const vendor = longList ? 'runway' : 'apimart'
  const option: ModelOption = {
    value: modelKey,
    modelKey,
    vendor,
    vendorName: longList ? 'Runway' : 'APIMart',
    label: longList ? 'Runway Eleven Multilingual v2' : profile.label,
    kind: 'audio',
    meta: { archetypeId: profile.id },
  }
  const [meta, setMeta] = React.useState<Record<string, unknown>>(() => ({
    modelKey,
    modelVendor: vendor,
    ...(kind === 'vivi' ? { preset_voice: BUILTIN_VOICE_SUCCESSORS.alloy!.presetVoice } : {}),
  }))
  const context = { plannedModeId: profile.defaultModeId, counts: { video_ref: kind === 'vivi' ? 1 : 0 } }
  const controls = resolveRenderedControls(option, meta, false, false, context)
  const mode = resolveRenderedMode(option, meta, false, context)
  const summary = composerBarSummary({
    t, workflowParamCount: undefined, isImageLike: false, isVideoLike: false, controls, meta, mode,
    sendCost: undefined, spokenLine: '',
  })
  const commit = (changes: readonly { control: ModelParameterControl; value: string }[]) => {
    setMeta((previous) => changes.reduce(
      (next, { control, value }) => ({ ...next, ...parameterControlChangePatch(control, value) }),
      previous,
    ))
  }
  return (
    <StageFrame>
      <div
        className="absolute left-7 rounded-nomi-lg border border-nomi-line bg-nomi-paper p-3"
        style={{ width: 600, top: 420 }}
      >
        <InlineParameterBar
          modelOptions={[option]}
          modelCatalogStatus={{ status: 'ready', message: '' }}
          renderedControls={controls}
          selectedModelOption={option}
          archetype={resolveArchetypeForOption(option, variantRecordedInMeta(meta, meta.modelKey))}
          meta={meta}
          onModelChange={() => {}}
          onCatalogControlChange={(control, value) => setMeta((previous) => ({ ...previous, [control.key]: value }))}
          onParameterControlChange={(control, value) => commit([{ control, value }])}
          onParameterControlsChange={commit}
          footer={{ singleLine: true }}
          {...summary}
        />
      </div>
    </StageFrame>
  )
}

export function VoicePanelStage({ kind }: { kind: VoicePanelKind }): JSX.Element {
  const params = new URLSearchParams(window.location.search)
  const locale = params.get('orphan') === '1' ? getAppLocale() : params.get('lang') === 'en' ? 'en' : 'zh-CN'
  return <LabLocaleGate locale={locale}><VoicePanelFixture kind={kind} /></LabLocaleGate>
}
