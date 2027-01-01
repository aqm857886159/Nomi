import { userFailureText } from '../../observability/userText'
import { ApimartConnectedHint } from '../../../ui/onboarding/ApimartConnectedHint'
import { openApimartConnectForShot } from '../../../ui/onboarding/apimartConnectRoute'
import { notify } from '../../../ui/notificationPolicy'
import { logRendererWarn } from '../../../desktop/rendererLog'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/react'
import type { NomiEditorOwner } from '../../common/useNomiRichTextEditor'
import { NomiLoadingMark, WorkbenchButton, WorkbenchIconButton } from '../../../design'
import { cn } from '../../../utils/cn'
import type { LibraryPrompt } from '../../api/promptLibraryApi'
import { useNodeEffectChips } from './NodeEffectChips'
import { showUndoToast } from '../../../utils/showUndoToast'
import PromptEditor from '../../assets/PromptEditor'
import { promptToContent } from '../../assets/promptEditorContent'
import { insertMentionTrigger } from '../../assets/promptSuggestionMenu'
import { plusOpensMentions } from '../model/nodeAssetDrop'
import { promptPatch } from '../store/canvasAutoReference'
import { nodePromptReferences } from './nodePromptReferences'
import { useNodeMentionSource, type ReferenceImportRetry } from './useNodeMentionSource'
import { NODE_SCROLL_REGION_CLASS_NAME } from './nodeScrollRegionClassName'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { isLiveGenerationStatus } from '../store/runRecordHelpers'
import { NodeWriteAccessProvider, useNodeWriteAccess } from './nodeWriteAccess'
import { canRunGenerationNode, unmetReferenceDependencyForNode } from '../runner/generationRunController'
import { startGenerationFromComposer } from './composerRun'
import { directorPreviewSpendBlock, directorPreviewSpendBlockMessageKey } from './director/model/directorPreviewState'
import { requestDirectorPreviewRender } from './director/agent/directorPreviewCapture'
import type { UnmetReferenceDependency } from './controls/referenceDependency'
import { collectUngeneratedReferenceAncestors } from '../runner/generationScopeFacts'
import NodeParameterControls from './NodeParameterControls'
import { TextModelAvailability } from '../../library/useHasTextModel'
import { NodePromptOptimizer } from './NodePromptOptimizer'
import { NodePromptAssistNotice } from './NodePromptAssistNotice'
import { canvasSlashMenu, useNodePromptAssist } from './nodePromptRewrite'
import { NodePromptTranslator } from './NodePromptTranslator'
import { useNodeAssetDrop } from './useNodeAssetDrop'
import { persistActiveWorkbenchProjectNow } from '../../project/workbenchProjectSession'
import {
  getGenerationNodeExecutionKind,
  getGenerationNodePromptPlaceholder,
  isAudioLikeGenerationNodeKind,
  isImageLikeGenerationNodeKind,
  isModel3dLikeGenerationNodeKind,
  isVideoLikeGenerationNodeKind,
} from '../model/generationNodeKinds'
import { archetypeForNode } from '../agent/referenceEdgeCapability'
import { effectiveArchetypeMode } from './controls/archetypeMeta'
import { applyPromptReferenceImages } from './promptReferenceImages'
import { readReferenceList } from './controls/referenceList'
import { computePromptPickerUndoPatch, planPromptPickerAppend } from './nodePromptPresets'
import { useComposerPromptExpand } from './useComposerPromptExpand'
import { COMPOSER_MIN_USABLE_HEIGHT, NODE_COMPOSER_WIDTH } from './nodeSizing'
import { ComposerAnchor } from './composerAnchor'
import { ConnectedTextChips } from './ConnectedTextChips'
import TextNodeComposer from './TextNodeComposer'
import { RegionEditComposer } from '../regionEdit/RegionEditComposer'
import { useRegionEditOf } from '../regionEdit/regionEditSession'
import { IconArrowsDiagonal, IconArrowsDiagonalMinimize2, IconRefresh } from '@tabler/icons-react'
import { layerSplitComposerState } from './layerSplitComposerState'
import { LayerSplitComposerNote } from './LayerSplitComposerNote'
import { useSendCost } from '../spend/useSendCost'
import { canvasConnectShot } from '../../../ui/onboarding/apimartCanvasConnectShot'
import { useSendCostLowBalance } from '../spend/useSendCostLowBalance'
import { ReferenceNamesContext, resolveReferenceInfos } from '../../assets/referenceNames'
import { calledName, mentionUrlsInOrder } from '../../assets/promptMentions'
import { peekAllProjectAssets } from '../../assets/useAllProjectAssets'
import {
  generationNodeModelAttempt,
  findModelOptionByIdentifier,
  requiredModeForGenerationNode,
  useGenerationModelOptionsState,
  useModelMenuOptions,
} from '../adapters/modelOptionsAdapter'
import { useVendorMappingsReader } from './controls/useChannelCreateBody'
import { nodeSelectedModelAddress } from './controls/parameterControlModel'
import { comfyWorkflowTakesPrompt } from '../runner/promptRequirement'
import { useProductionRunStore } from '../../production/productionRunStore'
import { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import { useComposerGraph } from './composerGraphSnapshot'
import { productionMetaOf } from '../model/productionMeta'
import { decideShotClaim } from '../../../../electron/shared/decideShotClaim'
import { shotClaimCopy } from '../../../../electron/shared/observability/errorTaxonomy'
import { requestNodePromptFocus, useNodePromptFocusRequest, type NodePromptFocusAt } from './nodePromptFocus'
import { CANVAS_LAYER } from '../reactFlow/canvasLayerOrder'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'

// 生成节点的浮动 composer：references + 提示词 + 参数 + 生成/重新生成按钮。
// 从 BaseGenerationNode 抽出（A1.5 接缝）：只有「生成类」节点挂它，素材节点不挂。
// 所有生成相关依赖（runner / NodeParameterControls / 布局计算）都收在这里，壳保持 kind 无关。

/**
 * 这张 composer 挂在哪里。
 *
 * `canvas`（默认）= 画布上那张浮在节点下沿的卡：绝对定位、自带边框阴影、右下角一颗圆形 `↑`。
 *
 * `inline` = **画布这张卡原样，只是放在普通内容流里**（生成页「列表」点开一镜后的大详情用它，用户 10-10：「排版完全复用我们画布里面的排版」）：
 * 生成方式页签、提示词区、模型、参数、工具图标、右下角 `↑` 都和 `canvas` 一模一样（同一个组件、同一套排版），
 * 唯一的差别是不钉在画布节点下沿（没有 React Flow、没有缩放）——宿主只给它一块地方。
 *
 * 刻意用一个 host 字段而不是一堆 `hideX` 开关：宿主各自成套，散开成开关之后，下一个调用者一定会挑出一套没人验证过的组合。
 *
 * Agent 面板的付费卡**不挂**这张卡（D2，用户 2026-10-23 拍板）：卡上只有指向元素和一行只读摘要，想改就点指向元素去节点里改。
 * 2026-09-10 到 D2 之间那张卡挂过整件生成框（`panel` 宿主、逐参数 chip），连同它的写口一起删了；
 * 聊天卡片模块引不到这里，由依赖规则 `chat-card-no-import-node-editor` 拦着（设计系统 §1.0）。
 */
export type NodeComposerHost = 'canvas' | 'inline'

type Props = {
  onFeedback: (message: string) => void
  node: GenerationCanvasNode
  visualSize: { width: number; height: number }
  host?: NodeComposerHost
  readOnly?: boolean
}

/**
 * 画布浮框的高度上限（屏幕像素）。宽度与间距不在这里：宽度是定值 `NODE_COMPOSER_WIDTH`，间距是 `NODE_COMPOSER_GAP`。
 *
 * 高度**内容驱动**，不绑节点高（旧 `height*0.72` 是 bug 根因：小节点 → 矮卡，
 * 「参考区 + 3 行提示词 + 底栏」放不下，overflow-hidden 把底栏的生成钮裁到卡外，修③④）。
 * 卡片在 flex-col 里自然按内容长高；提示词 flex-1 overflow-auto，推荐项只占剩余空间，
 * 底栏不收缩；提示词保留三行。上限只看 kind，不看屏幕还剩多少——同一个节点每次打开都一样高。
 * 展开提示词时（右上角那颗钮）这个上限整个让开，卡片按全文长高。
 */
function composerMaxHeight(kind: GenerationCanvasNode['kind']): number {
  return kind === 'video' ? 460 : 400
}

/**
 * 文本节点在画布上的浮框是「加工框」（预设 + 一句话 + 跟随 Agent 的模型），不是图片 / 视频那张带参考与参数的卡——
 * 两件东西没有共同的身体，所以按种类分开：文本走 TextNodeComposer，其余走下面这张。
 */
export default function NodeGenerationComposer(props: Props): JSX.Element {
  // 「改一块」开着：写那一块的框占这张卡的位置，两张不同时出。
  const regionEdit = useRegionEditOf(props.node, !props.readOnly)
  if (regionEdit) return <RegionEditComposer node={props.node} session={regionEdit} visualSize={props.visualSize} host={props.host ?? 'canvas'} />
  return props.node.kind === 'text'
    ? <TextNodeComposer onFeedback={props.onFeedback} node={props.node} visualSize={props.visualSize} readOnly={props.readOnly ?? false} inFlow={props.host === 'inline'} />
    : <GenericNodeGenerationComposer {...props} />
}

function GenericNodeGenerationComposer({ onFeedback, node, visualSize, host = 'canvas', readOnly = false }: Props): JSX.Element {
  const feedbackOwnerRef = React.useRef<string | null>(node.id)
  feedbackOwnerRef.current = node.id
  React.useEffect(() => { feedbackOwnerRef.current = node.id; return () => { feedbackOwnerRef.current = null } }, [node.id])
  const [feedback, setFeedback] = React.useState<{ nodeId: string; message: string; retry?: ReferenceImportRetry } | null>(null)
  const reportFeedback = React.useCallback((message: string, retry?: ReferenceImportRetry) => {
    if (feedbackOwnerRef.current !== node.id) { onFeedback(message); return }
    notify({ identity: `NodeGenerationComposer:${node.id}`, reason: 'interaction', message, level: 'inline',
      present: text => setFeedback(text ? { nodeId: node.id, message: text, ...(retry ? { retry } : {}) } : null) })
  }, [node.id, onFeedback])
  const { t } = useTranslation()
  // 不钉在画布节点下沿（列表详情）：外层是普通内容流里的一个 div，不绝对定位、不随画布拖动隐身。
  const inFlow = host !== 'canvas'
  // 写口（见 nodeWriteAccess）：默认写画布 store；这张卡往下把它包一层只读闸再交给参考区 / @ 引用 / 拖放。
  const { updateNode: writeNode, latestNode, connectNodes } = useNodeWriteAccess()
  const readOnlyRef = React.useRef(readOnly)
  readOnlyRef.current = readOnly
  const updateNode = React.useCallback((...args: Parameters<typeof writeNode>) => {
    if (!readOnlyRef.current) writeNode(...args)
  }, [writeNode])
  // 提示词框的 owner：画布 store 里这个节点此刻的 prompt（不是渲染快照 prop），编辑写回这个节点。
  const nodeId = node.id
  const promptOwner = React.useMemo<NomiEditorOwner<string>>(() => ({
    id: nodeId,
    subscribe: useGenerationCanvasStore.subscribe,
    getSnapshot: () => latestNode(nodeId)?.prompt || '',
    write: (next) => {
      const live = latestNode(nodeId)
      if (live) updateNode(nodeId, promptPatch(live, useGenerationCanvasStore.getState().nodes, next))
    },
  }), [latestNode, nodeId, updateNode])
  const writeAccess = React.useMemo(() => ({ updateNode, latestNode, canWrite: () => !readOnlyRef.current, ...(connectNodes ? { connectNodes: ((...args: Parameters<typeof connectNodes>) => { if (!readOnlyRef.current) return connectNodes(...args) }) as typeof connectNodes } : {}) }), [updateNode, latestNode, connectNodes])
  const isGenerating = isLiveGenerationStatus(node.status)
  const hasResult = Boolean(node.result?.url)
  const nodeExecutionKind = getGenerationNodeExecutionKind(node.kind)
  // 这张卡读得到的那一小片图（composerGraphSnapshot）：依赖面没变就是同一份，别的卡的生成进度、拖动不让生成框重渲。
  // 没连线的卡不在这份快照里：字里叫得到谁，提示词框停手时直接问画布（nodePromptReferences.sheet）。
  const graph = useComposerGraph(node.id)
  const requiredMode = React.useMemo(() => requiredModeForGenerationNode(node, graph), [node, graph])
  // 模型清单（可疑点 f）：整张生成框只算这一份，往下交给三份参数控件，不再各算一遍。
  const modelOptionsState = useGenerationModelOptionsState(node.kind, requiredMode)
  const modelOptions = modelOptionsState.options
  const modelMenuOptions = useModelMenuOptions(node.kind, requiredMode, modelOptions)
  // 渠道 mapping 同理：内存里那一份（composerResidentData 启动后载入），三份控件共用一个读取器。
  const readMappings = useVendorMappingsReader()
  const selectedModelAddress = nodeSelectedModelAddress(node.meta || {})
  const selectedModelOption = findModelOptionByIdentifier(
    modelOptions,
    selectedModelAddress.modelKey,
    selectedModelAddress.vendorKey,
  )
  // 导入工作流是否接收提示词由保存下来的 binding 决定。明确不接收时，整组移除无效输入和动作；
  // null 表示非 ComfyUI 或目录尚未就绪，维持普通模型原有体验。
  const acceptsPrompt = comfyWorkflowTakesPrompt(selectedModelOption?.meta) !== false
  // 「这一镜归制作流程生成」也是 canRunGenerationNode 的一个判据：它读的是制作落地 store，所以单独订它的 runs。
  const productionLandingRuns = useProductionCanvasLandingStore((state) => state.runs)
  const canGenerate = React.useMemo(
    () => { void productionLandingRuns; void modelOptionsState; return canRunGenerationNode(node, graph) },
    [node, graph, productionLandingRuns, modelOptionsState],
  )
  const modelAttempt = React.useMemo(
    () => { void modelOptionsState; return generationNodeModelAttempt(node, graph) },
    [node, graph, modelOptionsState],
  )
  const modelUnavailable = modelAttempt === 'unavailable'
  // 跨槽依赖未满足（档案 slot.requiresAnyOf；如 Seedance 2.0 只放了参考音频、缺图/视频）。
  // 与 canGenerate 同一个判定（unmetReferenceDependencyForNode），composer 不再按 node.kind 重猜原因。
  // 文案仍留到渲染时用 t() 格式化，保证切语言能实时重渲。
  // 3D-BOX 预演挡着这一镜的生成（渲染中 / 失败 / 过期）：与 canRunGenerationNode 同一个判据，这里只取原因与可重渲的导演节点（都从这张卡的图快照算，导演卡已在依赖面里）。
  const directorBlock = React.useMemo(() => directorPreviewSpendBlock(node.id, graph.nodes), [node.id, graph])
  const directorPreviewBlock = directorBlock ? directorPreviewSpendBlockMessageKey(directorBlock) : null
  // 过期 / 可重试的失败：给一键重渲（与「出成片」、导演节点卡「重试」同一个写口）；超长的失败要改短，不给
  const rerenderDirectorNodeId = directorBlock && (directorBlock.reason === 'stale' || (directorBlock.reason === 'failed' && directorBlock.failure !== 'too_long')) ? directorBlock.directorNodeId : null
  const unmetDependency = React.useMemo<UnmetReferenceDependency | null>(() => unmetReferenceDependencyForNode(node, graph), [node, graph])
  // 自动备齐参考（对话 2026-06-14）：本节点经参考边、尚未出图的上游 id。
  // 有则「生成」不裸跑，转而排依赖波次（参考先生成→本节点后生成）走批量确认条。
  const pendingRefKey = React.useMemo(() => collectUngeneratedReferenceAncestors(node.id, graph).join(','), [node.id, graph])
  const hasPendingRefs = pendingRefKey.length > 0
  // 发送键上的约价：忙着 / 要先备齐参考时不印数（那时钮的意思不是「花这么多发出去」）。
  const sendCost = useSendCost(node, graph, { idle: !isGenerating && !hasPendingRefs })
  const sendCostLowBalance = useSendCostLowBalance(sendCost.vendorKey, sendCost.quote, { idle: !isGenerating && !hasPendingRefs })
  // 视频缺参考本会禁用「生成」；但若缺的是「连了线、只是还没生成」的上游 → 仍可点（去备齐），不禁用。
  // 模型不在可用清单时，即使上游有待生成参考也不能直接点，先换模型。
  const canGenerateNow = !modelUnavailable && (canGenerate || hasPendingRefs)
  const productionBinding = productionMetaOf(node)
  const productionRun = useProductionRunStore((state) => state.run?.runId === productionBinding?.runId ? state.run : null)
  const productionClaim = productionRun && productionBinding
    ? decideShotClaim(productionRun, productionBinding.shotId ?? productionRun.generationPlan?.candidate?.candidateId, 'canvas')
    : null
  const productionClaimBlocked = productionClaim?.holder === 'production'
  const productionClaimCopy = shotClaimCopy(productionClaim?.reason)
  // 声音节点：解析当前档案模式（配音 speech / 转写 transcribe），驱动「台词框 vs 音频参考槽」分流。
  const isAudioKind = isAudioLikeGenerationNodeKind(node.kind)
  const audioMode = React.useMemo(() => {
    if (!isAudioKind) return null
    const archetype = archetypeForNode(node)
    // 声音档案的方式是人选的任务、不按输入改：只问节点自己就够。
    return archetype ? effectiveArchetypeMode(archetype, node, { nodes: [node], edges: [] }).mode : null
  }, [isAudioKind, node])
  const audioIsTranscribe = audioMode?.transportTaskKind === 'transcribe'
  // 图层分离（板 2026-11-26-layer-split）：占位、效果小胶囊、没放图的禁用原因、底栏上方那一句都问这一份。
  const layerSplit = React.useMemo(() => (isImageLikeGenerationNodeKind(node.kind) ? layerSplitComposerState(node, graph) : null), [node, graph])
  const hasPromptPickerButton = Boolean(nodeExecutionKind) && acceptsPrompt && !audioIsTranscribe
  const hasReferenceControls =
    isImageLikeGenerationNodeKind(node.kind) ||
    isVideoLikeGenerationNodeKind(node.kind) ||
    isAudioKind ||
    // 3D 的图生3D模式带 first_frame 参考槽——漏了它参考区整个不渲染，图生3D没法放参考（同族 kind 边界漏 3D）。
    isModel3dLikeGenerationNodeKind(node.kind)
  // 持有 prompt 编辑器实例,供「点参考 tile → 在光标处插入 chip」(@ 内联引用主路径)。
  const [promptEditor, setPromptEditor] = React.useState<Editor | null>(null)
  // 空节点「试试」配方跑完或点生成/重试后要把光标放进这张卡的提示词（nodes/nodePromptFocus）。
  const focusPrompt = React.useMemo(() => (promptEditor ? (at: NodePromptFocusAt) => {
    if (promptEditor.isDestroyed) return false
    if (at === 'end') promptEditor.commands.focus('end')
    else promptEditor.view.focus()
    return true
  } : null), [promptEditor])
  useNodePromptFocusRequest(node.id, focusPrompt)
  // 拖文件到卡 → 加为参考（捷径 A）。仅当当前模式有数组参考槽时接管拖拽。
  const { acceptsDrop, isDragOver, isUploading, dropHandlers } = useNodeAssetDrop(node, reportFeedback, writeAccess)
  // @ 候选 = 当前模式 image_ref 槽的有序填充（连线在前+上传，option 2 单源），与面板编号①②③、
  // 发送的 reference_image 数组同一口径——连线进来的参考图也在候选里、能被 @（此前只读 meta 漏掉边）。
  // 候选已扩到三组：当前参考 / 画布已出图节点 / 素材库。后两组选中会**先真的建立引用**再插 chip
  // （建边或落上传槽，都过能力校验闸），见 useNodeMentionSource。素材库那组打了 @ 才去取，挂载不扫。
  const { orderedReferenceUrls: mentionCandidates, orderedMediaReferences, mentionSearch, onMentionSelect, actions, inputRef, onUpload } =
    useNodeMentionSource(node, reportFeedback, writeAccess, graph, promptEditor)
  // 提示词里的引用块写「小图 + 名字」（不写图1、图2）：名字是当前这批参考的投影，重名加「·2」。
  const computedReferenceNames = React.useMemo(() => {
    const infos = resolveReferenceInfos({
      nodeId: node.id,
      // 当前方式里的参考 + 提示词里写着的引用（换到首尾帧后，参考数组里的图不在当前槽里，句中的小块仍要有名字）。
      references: [
        ...orderedMediaReferences.map((reference) => ({ url: reference.url, kind: reference.kind })),
        ...mentionUrlsInOrder(node.prompt || '').filter((url) => !orderedMediaReferences.some((reference) => reference.url === url)).map((url) => ({ url, kind: 'image' as const })),
      ],
      nodes: graph.nodes, edges: graph.edges, library: peekAllProjectAssets(),
      fallbackName: (kind) => t(kind === 'video' ? 'assetLibrary.referenceVideo' : kind === 'audio' ? 'assetLibrary.referenceAudio' : 'assetLibrary.referenceImage'),
    })
    return {
      shown: Object.fromEntries([...infos.values()].map((info) => [info.url, info.chipName])),
      called: Object.fromEntries([...infos.values()].map((info) => [info.url, calledName(info.name)])),
    }
  }, [graph, node.id, node.prompt, orderedMediaReferences, t])
  // 名字表内容没变就沿用同一个对象：换方式时参考集合换了新数组，名字表内容却一样——对象一换，提示词里每枚引用块都会白白重渲一遍
  // （30 张参考切方式时，这一项是提示词编辑器 ~16ms 的来源）。
  const referenceNamesKey = JSON.stringify(computedReferenceNames)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const referenceNames = React.useMemo(() => computedReferenceNames, [referenceNamesKey])
  // 开始生成、生成完都换一份新的：标签按这一刻改不改得了参考重看一眼。
  const references = React.useMemo(() => {
    void isGenerating
    return connectNodes && nodePromptReferences(nodeId, writeAccess, referenceNames.called)
  }, [connectNodes, isGenerating, nodeId, referenceNames, writeAccess])
  // 连入的文字是一条连线接进来的：小签尾巴的 × = 断开这条线（和参考小图的 × 同一个动作）。
  const disconnectTextInput = React.useCallback((sourceId: string) => {
    const edge = graph.edges.find((candidate) => candidate.source === sourceId && candidate.target === node.id)
    if (edge) useGenerationCanvasStore.getState().disconnectEdge(edge.id)
  }, [graph, node.id])
  const insertMention = React.useCallback((url: string) => {
    if (!promptEditor || promptEditor.isDestroyed) return
    const reference = orderedMediaReferences.find((candidate) => candidate.url === url)
    promptEditor.commands.insertAssetMention(url, reference?.index, reference?.kind)
  }, [orderedMediaReferences, promptEditor])

  // 参考那一排的「+」和打 @ 是同一张列表；没有提示词框、或 @ 落不进去的卡（只有首尾帧格），「+」照旧开挑图窗。
  const plusIsMention = React.useMemo(() => acceptsPrompt && !audioIsTranscribe && plusOpensMentions(node, graph), [acceptsPrompt, audioIsTranscribe, node, graph])
  const openMentions = React.useMemo(() => (promptEditor && plusIsMention ? () => insertMentionTrigger(promptEditor) : undefined), [plusIsMention, promptEditor])

  const attachPromptReferences = React.useCallback((item: LibraryPrompt) => {
    if (readOnlyRef.current) return
    const referenceUrls = (item.referenceImages ?? []).map(reference => reference.url).filter(Boolean)
    if (referenceUrls.length) applyPromptReferenceImages(node.id, referenceUrls, writeAccess)
    void persistActiveWorkbenchProjectNow().catch((error) => logRendererWarn('composer-mention-persist-failed', { nodeId: node.id }, error))
  }, [node.id, writeAccess])

  const applyPromptPickerItem = React.useCallback(
    (item: LibraryPrompt): void => {
      if (readOnlyRef.current) return
      const beforeNode = latestNode(node.id)
      const before = beforeNode?.prompt ?? node.prompt ?? ''
      const beforeUrls = new Set(readReferenceList(beforeNode?.meta))
      const { next, separator, insertedAt } = planPromptPickerAppend(before, item.prompt)
      if (promptEditor && !promptEditor.isDestroyed) {
        promptEditor.commands.setContent(promptToContent(next, mentionCandidates))
        promptEditor.commands.focus('end')
      }
      updateNode(node.id, { prompt: next })
      attachPromptReferences(item)
      const addedImageUrls = readReferenceList(latestNode(node.id)?.meta).filter(url => !beforeUrls.has(url))
      const applied = { inserted: item.prompt, separator, insertedAt, addedImageUrls }
      showUndoToast({ message: t('libraries.gallery.appended'), onUndo: () => {
        const live = latestNode(node.id)
        if (!live) return
        const { patch } = computePromptPickerUndoPatch(live.prompt || '', live.meta || {}, applied)
        if (Object.keys(patch).length) updateNode(node.id, patch)
      } })
    },
    [attachPromptReferences, latestNode, mentionCandidates, node.id, node.prompt, promptEditor, t, updateNode],
  )

  const handleGenerate = async (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    // 点完生成按钮，焦点留在提示词框里（与文本卡一致），避免顺手按退格删掉正在生成的卡；
    // 不锁删除：点标题栏/卡身失焦后按退格或删除照样删得掉。
    if (promptEditor && !promptEditor.isDestroyed) promptEditor.view.focus()
    else if (acceptsPrompt && !audioIsTranscribe) requestNodePromptFocus(node.id, 'caret')
    try { await startGenerationFromComposer(node, hasResult) }
    catch (error) { reportFeedback(userFailureText('generationCommon.batchPlan.runFailed', error)) }
  }

  // 吃提示词的节点才有「最小可用高度」——不吃的（如某些 ComfyUI 工作流）本来就该按内容自然矮。
  const minUsableHeight = acceptsPrompt ? COMPOSER_MIN_USABLE_HEIGHT : 0
  // 位置只由两样东西决定：节点的画布尺寸、画布缩放（owner：composerCanvasPlacement）。**不量任何矩形、
  // 不躲任何东西、不翻到上方**——出了屏幕就被挡住（2026-09-25 用户拍板「遮挡就遮挡了，保持位置」）。
  // 这正是 React Flow 官方节点浮层 `NodeToolbar` 的定位法（只有锚点 + 反缩放，无视口避让）；没直接用它，
  // 是因为它挂在 portal 里、隐藏即卸载，会丢掉拖动期间靠 visibility 保住的 TipTap 实例（见下面 invisible 那条注释）。
  // 画布缩放由画布宿主的定位锚（CanvasComposerAnchor）自己读 React Flow 的 transform——见文件尾。
  const anchorRef = React.useRef<HTMLDivElement>(null)
  // 底栏「高级设置」在底栏下面原地展开：卡的高度上限让出它那么高，提示词区不被挤掉。
  const [advancedHeight, setAdvancedHeight] = React.useState(0)
  const maxHeight = composerMaxHeight(node.kind) + advancedHeight
  const promptExpand = useComposerPromptExpand()

  const effects = useNodeEffectChips({ enabled: hasPromptPickerButton, empty: !node.prompt?.trim(), kind: nodeExecutionKind ?? node.kind, onSelect: applyPromptPickerItem })

  // B 簇（帮我写提示词）：效果 → 翻译 → 优化（翻译与优化同一出现条件，2026-09-21 拍板）。运镜控件已从视频/图片节点移除：用户直接在 prompt
  // 里写运镜，避免节点控件和提示词重复表达。
  // 一件都没有（不吃提示词的工作流）就整段不渲染——空的分组连同两根分隔线
  // 留在那里只会在底栏里留一段没人看得懂的空白。
  const showPromptPicker = hasPromptPickerButton
  const showOptimizer = acceptsPrompt && (nodeExecutionKind === 'image' || nodeExecutionKind === 'video')
  const hasPromptTools = showPromptPicker || showOptimizer
  const hasTextModel = React.useContext(TextModelAvailability)
  const assist = useNodePromptAssist({
    editor: promptEditor, nodeId: node.id, enabled: showOptimizer && !readOnly, isVideo: nodeExecutionKind === 'video',
    getDraft: promptOwner.getSnapshot, shot: () => (references && references.sheet()?.shot) || '',
  })
  // The host selects editor extensions for the node. Locking only changes editability.
  const slashMenu = showOptimizer ? canvasSlashMenu({
    items: effects.compatible, hasTextModel, editor: promptEditor, assist,
    getDraft: promptOwner.getSnapshot, onPrompt: attachPromptReferences,
  }) : undefined

  // 卡宽恒定（NODE_COMPOSER_WIDTH）；推荐项让位，输入内滚、底栏固定。
  // 「走」钮点不了时说清为什么（§1.6 C1/C4）；点得了时说点了会怎样。
  const disabledReason = directorPreviewBlock
    ? t(directorPreviewBlock)
    : productionClaimBlocked
    ? t(productionClaimCopy
      ? `generationCommon.observability.error.shotClaimed.${productionClaimCopy.key}.reason`
      : 'generationCommon.observability.error.shotClaimed.generic.reason')
    : modelUnavailable
    ? t('generationCommon.composer.modelUnavailable')
    : unmetDependency
    ? t('generationCommon.composer.referenceCompanionRequired', {
        slot: unmetDependency.slotLabel,
        companions: unmetDependency.companionLabels.join(t('generationCommon.composer.companionOr')),
      })
    : !canGenerateNow && !isGenerating
    ? layerSplit && layerSplit.inputCount === 0
      ? t('generationCommon.layerSplitComposer.needImage')
      : nodeExecutionKind === 'video'
      ? acceptsDrop
        ? t('generationCommon.composer.videoReferenceRequired')
        : t('generationCommon.composer.videoFirstFrameRequired')
      : nodeExecutionKind === 'image'
        ? acceptsDrop
          ? t('generationCommon.composer.imageReferenceRequired')
          : t('generationCommon.composer.imageConnectionRequired')
        : nodeExecutionKind === 'model3d'
          // 图生3D缺参考时的诚实原因——此前落到 unsupportedKind「暂不支持」，明明支持只是缺图（同族 kind 边界漏 3D）。
          ? t('generationCommon.composer.model3dReferenceRequired')
          : t('generationCommon.composer.unsupportedKind', { kind: node.kind })
    : undefined
  const generateTitle = disabledReason
    ?? (isGenerating
      ? t('generationCommon.composer.generating')
      : hasPendingRefs
        ? t('generationCommon.composer.generateReferencesFirst')
        : hasResult
          ? t('generationCommon.composer.regenerate')
          : t('generationCommon.composerB3.generateTip'))

  return (
    // 外层只做屏幕空间定位锚，反向缩放保持参数卡可读。
    <NodeWriteAccessProvider value={writeAccess}><ComposerAnchor
      inFlow={inFlow}
      anchorRef={anchorRef}
      visualSize={visualSize}
      className={cn(
        'generation-canvas-v2-node__composer nokey',
        // 列表详情里这只是一段普通内容流；画布上才是浮在节点下沿的绝对定位层。
        inFlow ? 'w-full' : 'absolute',
        // 画布拖动期间隐身（拖节点、拖选区/组框、拖画布平移都算；状态源=stage 的 data-dragging，见 canvasDraggingFlag）。
        // 刻意用 visibility 而非条件卸载：里面是 TipTap 编辑器实例，卸载 = 丢未提交的输入 +
        // 每次拖动重建编辑器（拖动是最高频动作）。
        !inFlow && 'group-data-[dragging=true]/canvas:invisible',
      )}
      data-composer-host={host}
      style={{ cursor: 'default', userSelect: 'auto', touchAction: 'auto', ...(inFlow ? null : { zIndex: CANVAS_LAYER.nodeComposer }) }}
      {...(acceptsDrop ? dropHandlers : {})}
    >
      {feedback?.nodeId === node.id ? (
        <div className="flex items-center gap-2 px-2 py-1 text-caption text-nomi-ink-60">
          <p role="status" className="m-0 min-w-0 break-words">
            {feedback.retry?.fileName ? <bdi>{feedback.retry.fileName} · </bdi> : null}
            {feedback.message}
          </p>
          {feedback.retry ? (
            <WorkbenchButton variant="text" size="sm" className="nodrag shrink-0" onClick={feedback.retry.run}>
              {t('common.retry')}
            </WorkbenchButton>
          ) : null}
        </div>
      ) : null}
      <div
        className={cn(
          'generation-canvas-v2-node__composer-card',
          NODE_SCROLL_REGION_CLASS_NAME,
          'relative flex flex-col gap-1.5 min-w-0',
          'p-3 border border-nomi-line rounded-nomi bg-nomi-paper overflow-hidden shadow-nomi-md',
          // 内容流里（列表详情）：卡宽恒定、在所在列里水平居中，和上面的预览同一条竖直中线（画布上由定位锚负责，不走这里）。
          inFlow && 'mx-auto',
          'transition-[outline-color] duration-nomi-micro',
          isDragOver && 'outline-2 outline-dashed outline-nomi-ink-40 outline-offset-[-2px]',
        )}
        style={{
          width: NODE_COMPOSER_WIDTH,
          ...(inFlow ? { maxWidth: '100%' } : {}),
          ...(promptExpand.expanded ? {} : { maxHeight }),
          minHeight: Math.min(minUsableHeight, maxHeight),
          cursor: 'default',
          userSelect: 'auto',
          touchAction: 'auto',
        }}
      >
      {readOnly ? <div role="status" className="text-caption text-nomi-ink-60">{t('generationCommon.workflowPlugin.readOnly')}</div> : null}
      {/* 声音 / 3D 的「生成方式」仍在参考区滚动口之外、紧贴在它上面：属于卡片的固定内容，
          压到最小高度也整行可见可点（2026-09-21，见 NodeParameterControls 的 section="mode"）。
          视频的生成方式在底栏「方式」一格（modeMenuModel），图片没有这一组（放了图就是按图改）。 */}
      {hasReferenceControls && !readOnly && (isAudioKind || isModel3dLikeGenerationNodeKind(node.kind)) ? (
        <div data-node-composer-mode-bar className={cn('shrink-0')}>
          <NodeParameterControls node={node} section="mode" graph={graph} modelOptionsState={modelOptionsState} readMappings={readMappings} />
        </div>
      ) : null}
      {hasReferenceControls && !readOnly ? (
        // 参考区的滚动口在参考行里面（只包图那一行），行尾那句话在滚动口外面、图再多也钉在可视区里（边界样张 K1）。
        <div data-node-composer-references className="min-h-0 shrink-0">
          <NodeParameterControls node={node} section="references" onInsertMention={insertMention} onOpenMentions={openMentions} graph={graph} modelOptionsState={modelOptionsState} readMappings={readMappings} />
        </div>
      ) : null}
      {/* 长 prompt 在编辑器内部滚动/换行；卡宽确定，提示词不撑爆卡片。 */}
      {/* 输入区始终保留三行，推荐项在剩余高度内展示。 */}
      {/* 转写模式无台词输入（音频参考即输入）。 */}
      {audioIsTranscribe || !acceptsPrompt ? null : (
        // 外层不滚、只负责占位和挂「展开」钮；里层是滚动口。钮挂在滚动口外面，滚到底也还在右上角。
        // 展开（2026-09-25 用户拍板，参考 LibTV）：卡片高度上限让开、滚动口长到全文（再长到 360 才内滚）。
        <div className={cn('relative flex min-h-[72px] flex-col', promptExpand.expanded ? 'flex-none' : 'flex-1')}>
        <div
          ref={promptExpand.scrollRef}
          data-node-composer-prompt
          data-board={layerSplit ? 'layers.prompt-placeholder' : undefined}
          data-prompt-expanded={promptExpand.expanded ? 'true' : 'false'}
          className={cn(
            NODE_SCROLL_REGION_CLASS_NAME,
            'relative w-full min-h-[72px] overflow-y-auto overscroll-contain',
            promptExpand.expanded ? 'max-h-[360px]' : 'flex-1',
            promptExpand.canToggle && 'pr-7',
          )}
          style={{ cursor: 'text', userSelect: 'text' }}
        >
          <ReferenceNamesContext.Provider value={referenceNames.shown}>
          <PromptEditor
            className="min-h-[72px]"
            owner={promptOwner}
            slashMenu={slashMenu}
            placeholder={layerSplit ? t('generationCommon.layerSplitComposer.placeholder') : getGenerationNodePromptPlaceholder(node.kind)}
            editable={!readOnly}
            onBlur={() => { if (!readOnlyRef.current) void persistActiveWorkbenchProjectNow().catch((error) => logRendererWarn('composer-blur-persist-failed', { nodeId: node.id }, error)) }}
            onReady={setPromptEditor}
            mentionCandidates={mentionCandidates}
            mentionReferences={orderedMediaReferences}
            references={references}
            mentionSearch={mentionSearch}
            mentionUpload={actions}
            onMentionSelect={(...args) => readOnlyRef.current ? null : onMentionSelect(...args)}
          />
          </ReferenceNamesContext.Provider>
          <input ref={inputRef} hidden type="file" accept="image/*,video/*,audio/*" onChange={onUpload} />
        </div>
        {promptExpand.canToggle ? (
          <WorkbenchIconButton
            size="sm"
            data-prompt-expand-toggle
            className="absolute right-0 top-0"
            label={promptExpand.expanded ? t('generationCommon.composer.collapsePrompt') : t('generationCommon.composer.expandPrompt')}
            aria-expanded={promptExpand.expanded}
            onClick={promptExpand.toggle}
            icon={promptExpand.expanded ? <IconArrowsDiagonalMinimize2 /> : <IconArrowsDiagonal />}
          />
        ) : null}
        </div>
      )}
      {showOptimizer && !readOnly && <NodePromptAssistNotice assist={assist} />}
      {/* 连进来的文字：拼进提示词的那几段，摆出来（和生成时拼提示词读同一个投影）。 */}
      <ConnectedTextChips node={node} graph={graph} onDisconnect={readOnly ? undefined : disconnectTextInput} />
      {/* 图层分离不放效果小胶囊（人物三视图这类是生图的配方，拆图用不上）；那一行换成一句有后果的说明：放多了只拆第 1 张 / 层数写死。 */}
      {showPromptPicker && !layerSplit && effects.recommendations}
      {layerSplit ? <LayerSplitComposerNote state={layerSplit} modelLabel={selectedModelOption?.label ?? ''} /> : null}
      {/* 底栏（B3，2026-10-18/19 用户拍板）：铺满卡宽（w-full），左边「出什么」、右边「怎么写 → 出几张 → 走」，不换行：
          `[模型 ▾] [变体 ▾] [16:9 · 5s ▾] ……… [预设][翻译][N] │ [1 个 ▾] [↑]`
          左边是模型、变体和参数摘要，右边是写词工具、数量和生成；加参考的入口只在参考那一排的 +。
          三类归位见 docs/design/2026-09-10-node-composer-bar-v1.md：
            A 决定出什么/花多少 → 第一段与第三段；B 帮我写提示词 → 中段缩小一号的纯 icon；
            锁 → 回节点浮条（它的作用对象是**这个节点**，不是这一次生成）。
          参数区是**摘要 pill**（同日 02:10 的逐参数 chip 于 04:30 被用户收回）。
          `flex-nowrap`：排不下不靠换行解决，左侧摘要优先收缩。
          `data-node-composer-footer` / `data-bar-segment` 是走查锚点，好断言「单行 + 段序没漂」。 */}
      {!readOnly && <ApimartConnectedHint />}
      {!readOnly && (
        <NodeParameterControls
          node={node}
          section="parameters"
          graph={graph}
          modelOptionsState={modelOptionsState}
          modelMenuOptions={modelMenuOptions}
          readMappings={readMappings}
          footer={{
            className: 'mt-auto pt-1',
            singleLine: true,
            kindMismatch: modelAttempt === 'kind-mismatch',
            onAdvancedHeightChange: setAdvancedHeight,
            toolsLabel: t('generationCommon.composerBarV1.promptTools'),
            tools: hasPromptTools ? (
              <>
                {showPromptPicker ? effects.more : null}
                {showOptimizer ? <NodePromptTranslator assist={assist} empty={!node.prompt?.trim()} /> : null}
                {showOptimizer ? <NodePromptOptimizer assist={assist} /> : null}
              </>
            ) : undefined,
            // 数量：模型声明了数量才有（section="quantity" 自己判断，没有就不渲染），紧挨 ↑ 左边。
            trailing: (
              <>
                <NodeParameterControls node={node} section="quantity" graph={graph} modelOptionsState={modelOptionsState} readMappings={readMappings} />
                {rerenderDirectorNodeId ? (
                  <WorkbenchIconButton
                    size="sm"
                    icon={<IconRefresh />}
                    label={t('director.agent.previewRerender')}
                    data-testid="node-composer-preview-rerender"
                    onClick={() => requestDirectorPreviewRender(rerenderDirectorNodeId)}
                  />
                ) : null}
              </>
            ),
            send: {
              title: generateTitle,
              busy: isGenerating,
              ariaLabel: hasResult ? t('generationCommon.composer.regenerate') : t('generationCommon.composer.generateAsset'),
              cost: sendCost.description ? {
                credits: sendCost.hudEstimate ?? sendCost.credits,
                description: sendCost.description,
                unit: sendCost.unit,
                unitOptions: sendCost.unitOptions,
                unitMenuHeading: sendCost.unitMenuHeading,
                unitMenuAriaLabel: sendCost.unitMenuAriaLabel,
                unitSwitchAriaLabel: sendCost.unitSwitchAriaLabel,
                onUnitChange: sendCost.onUnitChange,
                boardAnchor: layerSplit && sendCost.credits !== undefined ? 'layers.send-price' : undefined,
                hoverBoardAnchor: layerSplit && layerSplit.inputCount === 0 ? 'layers.no-image-hint' : undefined,
              } : undefined,
              lowBalance: sendCostLowBalance,
              attrs: sendCost.source ? { 'data-price-source': sendCost.source } : undefined,
              disabled: !canGenerateNow || productionClaimBlocked || directorPreviewBlock !== null,
              disabledTarget: modelUnavailable ? 'model' : undefined,
              onClick: handleGenerate,
              queue: { nodeId: node.id, shot: Boolean(node.meta?.shotId) },
            },
            onConnectModel: () => openApimartConnectForShot(canvasConnectShot(latestNode(nodeId) ?? node, graph)),
            connectTooltip: nodeExecutionKind === 'image'
              ? t('onboardingProviders.entries.composerTooltipImage')
              : nodeExecutionKind === 'video'
                ? t('onboardingProviders.entries.composerTooltipVideo')
                : t('onboardingProviders.entries.composerTooltipGeneric'),
          }}
        />
      )}
      </div>
      {isDragOver ? (
        <div
          className={cn(
            'generation-canvas-v2-node__composer-dropzone',
            'absolute inset-0 z-[10] flex items-center justify-center rounded-nomi',
            'bg-nomi-paper/[0.7] pointer-events-none',
          )}
          aria-hidden="true"
        >
          {/* pending 规范 #1:上传中统一品牌转圈,不再纯文字 */}
          <span className={cn('inline-flex items-center gap-1.5 text-caption text-nomi-ink-60')}>
            {isUploading ? <NomiLoadingMark size={14} label={t('generationCommon.composer.uploading')} /> : null}
            {isUploading ? t('generationCommon.composer.uploadingEllipsis') : t('generationCommon.composer.dropToAddReference')}
          </span>
        </div>
      ) : null}
    </ComposerAnchor></NodeWriteAccessProvider>
  )
}
