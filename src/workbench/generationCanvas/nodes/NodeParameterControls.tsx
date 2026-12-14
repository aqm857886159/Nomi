import NodeInputReferenceEntry from './NodeInputReferenceEntry'
import { resolveUnavailableModelChip } from './retiredModelChip'
import { notify } from '../../../ui/notificationPolicy'
import { normalizeConditionalParameters } from '../../../../electron/shared/videoCapabilities/crossFieldConstraints'
import { nodeReferenceCapacity, nodeReferenceCounts } from './controls/nodeCrossFieldConstraints'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../utils/cn'
import { useOpenProjectId } from '../../project/useOpenProjectId'
import {
  deriveGenerationModelCatalogStatus,
  findModelOptionByIdentifier,
} from '../adapters/modelOptionsAdapter'
import type { ModelOptionsState } from '../../../config/useModelOptions'
import type { ComposerGraph } from './composerGraphSnapshot'
import { type ModelParameterControl } from '../../../config/modelCatalogMeta'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import {
  buildImageUrlSlots, type ImageUrlSlot,
} from '../model/parameterReferenceSlots'
import {
  getGenerationNodeExecutionKind,
  isAudioLikeGenerationNodeKind,
  isImageLikeGenerationNodeKind,
  isModel3dLikeGenerationNodeKind,
  isVideoLikeGenerationNodeKind,
} from '../model/generationNodeKinds'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useNodeWriteAccess } from './nodeWriteAccess'
import { NODE_SCROLL_REGION_CLASS_NAME } from './nodeScrollRegionClassName'
import type { CanvasMutationOptions } from '../store/canvasGuards'
import { comfyWorkflowTakesPrompt } from '../runner/promptRequirement'
import {
  type DynamicCatalogControl,
  buildEffectiveImageCatalogConfig,
  defaultPatchForCatalogControl,
  imageCatalogReferenceSlot,
  isImportedComfyWorkflowModel,
  isParameterControl,
  nodeSelectedModelAddress,
  readMeta,
  parameterControlRole,
  resultPreviewUrl,
  shouldUseVideoFrameSlotFallback,
} from './controls/parameterControlModel'
import { parseControlInput } from '../../../../electron/shared/videoCapabilities/paramValue'
import { createSlotFileUploads } from './controls/slotFileUploads'
import { addAssetUrlToNode } from './nodeAssetWrite'
import { addableReferenceKinds, type AssetDropKind } from '../model/nodeAssetDrop'
import { genericReferenceLayout, nodeReferenceArm } from '../runner/nodeReferenceLayout'
import { pickCanvasInputFor } from '../quickActions/nodeInputActions'
import { assignSlotSource, removeFromArray, removeUnusedReference, reorderArray, restoreParkedReference, setSlotUrl, frameSwapControl, type ReferenceWriteContext } from './controls/referenceWrites'
import {
  type ArchetypeArraySlot,
  applyArchetypeVariantSwitch,
  archetypeModeArraySlots,
  archetypeModeSlots,
  archetypeModeSourceVideoSlot,
  currentArchetypeVariant,
  collectModeInputs,
  effectiveArchetypeMode,
} from './controls/archetypeMeta'
import {
  archetypeModeChoices,
  archetypeModeSlotReachByKey,
} from './controls/channelModeReach'
import {
  NARROWED_MODE_GUIDANCE_DISMISSED_META_KEY,
  referencesSectionIsEmpty,
  useNarrowedModeGuidance,
  withoutTextModes,
} from './controls/narrowedModeGuidance'
import NarrowedModeGuidanceNote from './controls/NarrowedModeGuidanceNote'
import { resolveNodeAssetSlotValues } from './controls/nodeAssetSlotValues'
import { useChannelCreateBodies, type VendorMappingsReader } from './controls/useChannelCreateBody'
import { useVariantAxisLiveOf } from './controls/useVariantAxisLiveOf'
import { modeTransportFor, variantRecordedInMeta } from '../../../../electron/shared/modelArchetypes'
import ModeBar from './controls/ModeBar'
import { frameReferenceMode } from './controls/frameReferenceMode'
import { buildModeMenu, modeRowName } from './controls/modeMenuModel'
import { modeMenuOptions } from './controls/modeMenuOptions'
import { composerAssetSlots } from './controls/composerAssetSlots'
import { liveModeSwitchNotice } from '../store/canvasModeChoiceForget'
import { readModePreference } from './controls/modePreference'
import AssetReference, { type AssetSlot } from '../../assets/AssetReference'
import { parameterChipOptions } from './primaryParameterChips'
import QuantitySelect from './controls/QuantitySelect'
import referenceRowTail, { modelLimitNotice } from './controls/referenceRowTail'
import { computeReferenceRowModel } from './controls/referenceRowModel'
import type { AssetRef, AssetKind } from '../../assets/assetTypes'
import { pickNodeSlotReference } from './nodeSlotReferencePick'
import InlineParameterBar, { type ComposerFooterSlots } from './InlineParameterBar'
import { composerBarSummary } from './composerBarSummary'
import { isLayerSplitMode } from '../../../../electron/shared/modelArchetypes/modeForInputs'
import { useNodeModelAutoSelect } from './useNodeModelAutoSelect'
import { resolveArchetypeForOption, resolveRenderedControls } from './nodeModelArchetype'
import { buildAspectRatioNodePatch } from './nodeSizing'
import { ASPECT_EXPLICIT_META_KEY } from './aspectExplicit'
import { parseAspectRatioValue } from '../../../../electron/shared/aspectRatioValue'
import { buildModeSwitchMeta } from './buildNodeModelChangePatch'
import type { ModelVariantMenu } from '../../common/useDedupedModelSelect'
import { isAspectRatioControl, parameterControlChangePatch } from './controls/parameterControlModel'
import { useVendorPreferenceOrder } from '../../common/useVendorPreference'
import { getGenerationModelDefaults, subscribeGenerationModelDefaults } from '../model/generationModelDefaults'
import { deriveGenerationDefaultMediaKind } from './defaultNodeModelSelection'
import { buildLeadingAutoModelOption, computeNodeAutoModel, resolveNodeAutoModelPicker } from './nodeAutoModelPicker'

type NodeParameterControlsProps = {
  node: GenerationCanvasNode
  section?: 'all' | 'mode' | 'references' | 'parameters' | 'quantity' | 'model' | 'controls'
  /** 点参考 tile → 在描述框光标处插入 @ 引用 chip(主路径,由 composer 注入 editor 命令)。 */
  onInsertMention?: (url: string) => void
  /** 以下三件由生成框各算一份往下传（2026-10-16 可疑点 f / g）：控件不自己订整表、不各算一遍模型清单。 */
  graph: ComposerGraph; modelOptionsState: ModelOptionsState; readMappings: VendorMappingsReader
  /** section="parameters"：整条生成底栏（见 InlineParameterBar 的 `footer`）。 */
  footer?: ComposerFooterSlots
}

export default function NodeParameterControls({
  node,
  section = 'all',
  onInsertMention,
  graph, modelOptionsState, readMappings,
  footer,
}: NodeParameterControlsProps): JSX.Element | null {
  const openProjectId = useOpenProjectId()
  const reportFeedback = React.useCallback((message: string) => {
    notify({ identity: `NodeParameterControls:${node.id}`, reason: 'interaction', message, level: 'inline', present: setUploadError })
  }, [node.id])

  const { t, i18n } = useTranslation()
  const { nodes, edges } = graph
  // 写入面由宿主接住（付费确认卡走它自己的草稿账本，确认前不碰画布）——见 nodeWriteAccess。
  const writeAccess = useNodeWriteAccess()
  const { updateNode, latestNode, connectNodes: canConnect } = writeAccess
  const storeConnectNodes = useGenerationCanvasStore((state) => state.connectNodes)
  const storeDisconnectEdge = useGenerationCanvasStore((state) => state.disconnectEdge)
  const meta = React.useMemo<Record<string, unknown>>(() => node.meta || {}, [node.meta])
  const [uploadingSlotKey, setUploadingSlotKey] = React.useState('')
  const [uploadError, setUploadError] = React.useState('')
  const cancelReferencePick = React.useRef<(() => void) | undefined>(undefined)
  const [openSlotKey, setOpenSlotKey] = React.useState('')
  const [uploadingArrayKey, setUploadingArrayKey] = React.useState('')
  const isImageLike = isImageLikeGenerationNodeKind(node.kind)
  const isVideoLike = isVideoLikeGenerationNodeKind(node.kind)
  const isTextLike = getGenerationNodeExecutionKind(node.kind) === 'text'
  const isAudioLike = isAudioLikeGenerationNodeKind(node.kind)
  const isModel3dLike = isModel3dLikeGenerationNodeKind(node.kind)
  const isGenerationNode = isImageLike || isVideoLike || isTextLike || isAudioLike || isModel3dLike
  const ownsDerivedWrites = section === 'parameters' || section === 'all' // 系统纠偏写回只由这一份做（三份各跑一遍 = 可疑点 i 的级联）
  const modelOptions = modelOptionsState.options
  const modelCatalogStatus = deriveGenerationModelCatalogStatus(node.kind, modelOptionsState)

  const { modelKey: selectedModelValue, vendorKey: selectedModelVendor } = nodeSelectedModelAddress(meta)
  const selectedModelOption = findModelOptionByIdentifier(modelOptions, selectedModelValue, selectedModelVendor) || null
  // 按节点记着的那一档收窄好的档案（方式、参考槽各档相同；参数按档）。
  const archetype = resolveArchetypeForOption(selectedModelOption, variantRecordedInMeta(meta, meta.modelKey))
  const activeVariantId = archetype ? currentArchetypeVariant(archetype, meta)?.id || '' : ''
  // 方式按这次的输入现算（modeForInputs，唯一 owner）：方式格显示它、参考格子按它摆、参数按它收窄——显示的 = 这次真发的。
  const modeResolution = archetype ? effectiveArchetypeMode(archetype, node, graph) : null
  const archMode = modeResolution?.mode ?? null
  const sendMode = archMode
  // 参考区按哪一臂、哪个方式摆，问唯一主人（nodeReferenceArm，只看节点 meta，与发送侧同一判据）——不按底栏选中的目录项
  // 再解析一遍：目录还没加载完 / 供应商没连上时目录项是空的，按它算会让参考列表既不显示也不算「未用到」。
  // 底栏的方式格、参数、渠道收窄仍按目录项（archMode）；两边认同一个档案时 referenceMode 与 archMode 是同一个方式。
  const referenceArm = nodeReferenceArm(meta)
  const referenceMode = referenceArm.kind === 'archetype' ? effectiveArchetypeMode(referenceArm.archetype, node, graph).mode : null
  // A point-pick belongs to the slot configuration that opened it.
  React.useEffect(() => () => cancelReferencePick.current?.(), [node.id, openProjectId, referenceMode?.id, node.meta, edges])
  const imageCatalogConfig = archetype ? null : buildEffectiveImageCatalogConfig(selectedModelOption?.meta)
  const renderedControls = resolveRenderedControls(selectedModelOption, meta, isImageLike, isVideoLike, { node, graph })

  const modeBodySpecs = React.useMemo(
    () =>
      (archetype?.modes ?? []).map((mode) => ({
        key: mode.id,
        taskKind: (modeTransportFor(mode, archetype, selectedModelOption?.vendor) ?? '') as string,
        modeId: mode.id,
      })),
    [archetype, selectedModelOption?.vendor],
  )
  const modeBodies = useChannelCreateBodies(
    selectedModelOption?.vendor ?? '',
    selectedModelOption?.value ?? '',
    modeBodySpecs, readMappings,
  )
  const axisLiveOf = useVariantAxisLiveOf(readMappings)
  // 槽级收窄仍只看**当前**模式的 body（口径不变）。三态里的 undefined/null 都落到「拿不到 body」→ 不收窄。
  const channelCreateBody = archMode ? (modeBodies[archMode.id]?.body ?? null) : null
  const slotReachByKey = React.useMemo(
    () => (archMode && channelCreateBody ? archetypeModeSlotReachByKey(archMode, channelCreateBody) : {}),
    [archMode, channelCreateBody],
  )
  // 被收窄的模式：不再静默消失，而是指一条路（样张 B/E）。判据与候选查询都住在 narrowedModeGuidance，
  // 这里只消费结论——见该模块头注释（含「样张 C 为何故意不做」的实测依据）。
  // 位置必须在下面那些 early return **之前**：hooks 不能条件调用（react-hooks/rules-of-hooks）。
  const modeGuidance = useNarrowedModeGuidance({
    archetype: archetype,
    selectedModelOption,
    modelOptions,
    modeBodies,
    nodeMeta: meta, readMappings,
  })

  // P1 单一真相源：所有 meta 增量 patch 都从 store 读**最新** meta 再 spread，绝不基于渲染快照 prop
  // `node.meta`（那是第二份真相源）。连边赋图 + 紧接改参数等「先后两次写」时，读快照会让后写覆盖前写
  // (lost-update 竞态)。updateNode 是整体替换 meta（Object.assign 浅替换），故必须在此处自己合并最新值。
  const getLatestMeta = (): Record<string, unknown> => latestNode(node.id)?.meta || {}

  // 选项依赖参考槽（`when: { slotEmpty }`）按这张卡此刻放了几件来判；和面板收窄同一个数（nodeReferenceCounts）。
  const referenceCounts = nodeReferenceCounts(node, nodes, edges)
  const referenceCountsKey = JSON.stringify(referenceCounts)
  const updateMeta = (patch: Record<string, unknown>, options?: CanvasMutationOptions) => {
    updateNode(node.id, {
      meta: sendMode ? normalizeConditionalParameters(sendMode.params, { ...getLatestMeta(), ...patch }, referenceCounts) : { ...getLatestMeta(), ...patch },
    }, options)
  }

  // 条件参数纠偏只在「这次发的就是节点存着的那个方式」时写：方式因为放了 / 删了图现算成别的时不写回
  // （参数在发送时按现算方式收窄，删了图回到原来存的值）。
  const sendModeIsStored = Boolean(sendMode && archetype && readModePreference(archetype, meta)?.modeId === sendMode.id)
  React.useEffect(() => {
    if (!ownsDerivedWrites || !sendMode || !sendModeIsStored) return
    const latest = getLatestMeta()
    const next = normalizeConditionalParameters(sendMode.params, latest, referenceCounts)
    if (next !== latest) updateMeta(next, { history: false })
    // The effect only writes when a conditional selection is invalid.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendMode, sendModeIsStored, meta, ownsDerivedWrites, referenceCountsKey])

  const updateAspectRatioMeta = (patch: Record<string, unknown>, targetRatio: number | null) => {
    const latest = latestNode(node.id)
    if (!latest) return
    const nextMeta = { ...(latest.meta || {}), ...patch }
    updateNode(
      node.id,
      buildAspectRatioNodePatch(latest, nextMeta, targetRatio),
    )
  }

  const orderedVendorKeys = useVendorPreferenceOrder()
  const savedDefaults = React.useSyncExternalStore(
    subscribeGenerationModelDefaults,
    getGenerationModelDefaults,
    getGenerationModelDefaults,
  )
  const autoMediaKind =
    section === 'parameters' || section === 'all'
      ? deriveGenerationDefaultMediaKind({ isImageLike, isVideoLike })
      : null
  const autoModelResolved = React.useMemo(
    () => computeNodeAutoModel(autoMediaKind, modelOptions, orderedVendorKeys),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- i18n.language 驱动自动模型显示名重算
    [autoMediaKind, modelOptions, orderedVendorKeys, i18n.language],
  )
  const leadingAutoOption = React.useMemo(
    () => buildLeadingAutoModelOption(autoMediaKind, autoModelResolved, savedDefaults, t),
    [autoMediaKind, autoModelResolved, savedDefaults, t],
  )
  const { isAutoModel, handleModelChange } = resolveNodeAutoModelPicker({
    node,
    meta,
    modelOptions,
    isImageLike,
    isVideoLike,
    autoModelResolved,
    orderedVendorKeys,
    latestNode,
    updateNode,
  })

  useNodeModelAutoSelect({
    node,
    modelOptions,
    selectedModelValue,
    selectedModelOption,
    archetype,
    isGenerationNode: isGenerationNode && ownsDerivedWrites,
    isImageLike,
    isVideoLike,
    updateNode,
  })

  // 视频比例的产品默认（首选 16:9、已连输入全竖 9:16）不在这里：它只在选模型 / 新卡自动选模型 / 连线这三个手势里铺
  // （唯一出处 videoAspectSeed.ts）。这里以前有个挂载 effect 按它「纠正」比例——Agent 写的 9:16 一点开就变 16:9
  // （2026-10-22 R-d2-defaults #1），打开节点不是改参数的手势，2026-10-22 删除。


  if (!isGenerationNode) return null

  const handleParameterControlChange = (control: ModelParameterControl, value: string) => {
    const parsed = parseControlInput(control, value)
    const patch = parameterControlChangePatch(control, value)
    if (isAspectRatioControl({ ...control, binding: 'parameter' })) {
      // 用户显式选过比例 → 打标记，连边联动不再自动改（用户选择优先于产品默认）。
      patch[ASPECT_EXPLICIT_META_KEY] = true
      updateAspectRatioMeta(patch, parseAspectRatioValue(patch.aspect_ratio ?? parsed))
      return
    }
    updateMeta(patch)
  }

  const handleCatalogControlChange = (control: DynamicCatalogControl, value: string) => {
    const isAspect = isAspectRatioControl(control)
    const patch: Record<string, unknown> = {
      ...defaultPatchForCatalogControl({ ...control, defaultValue: value }),
      ...(isAspect ? { [ASPECT_EXPLICIT_META_KEY]: true } : {}),
    }
    if (isAspect) {
      updateAspectRatioMeta(patch, parseAspectRatioValue(patch.aspect_ratio ?? value))
      return
    }
    updateMeta(patch)
  }

  // 人手选方式（视频底栏方式菜单 / 声音方式栏，只有这两扇门写偏好）：记偏好和「人手选的」，视频未手选比例时问 videoAspectSeed。
  const handleModeSwitch = (modeId: string) => {
    if (!archetype || writeAccess.canWrite?.() === false) return
    const current = latestNode(node.id)
    if (!current) return
    if (isVideoLike && canConnect) {
      useGenerationCanvasStore.getState().selectVideoGenerationMode(current.id, archetype, modeId, selectedModelOption)
    } else {
      updateNode(node.id, { meta: buildModeSwitchMeta(current, archetype, modeId, graph, selectedModelOption) })
    }
    setOpenSlotKey('')
  }

  // 变体是模型菜单里的一行；这里是**唯一**声明「我存得了变体」的地方：点变体行 = 先落到该模型
  // （同一条 handleModelChange），再只改 variantId（正交轴，不动模式 / 参考值）。
  const variantMenu: ModelVariantMenu = {
    activeVariantId,
    axisLiveOf,
    onPick: ({ value, vendor }, variantId) => {
      const sameModel = value === selectedModelValue && (!vendor || vendor === selectedModelVendor)
      if (!sameModel) handleModelChange(value, vendor)
      const nextOption = findModelOptionByIdentifier(modelOptions, value, vendor) || null
      const nextArchetype = resolveArchetypeForOption(nextOption, { variantId, modelId: undefined })
      if (!nextArchetype) return
      updateNode(node.id, {
        meta: {
          ...applyArchetypeVariantSwitch(getLatestMeta(), nextArchetype, variantId),
          modelAuto: false,
          modelFromDefault: false,
        },
      })
      setOpenSlotKey('')
    },
  }

  // ── C3 数组参考槽（全能参考，meta-only）：append / remove / 上传，写 node.meta[metaKey] 数组 ──
  const writeCtx: ReferenceWriteContext = {
    node, archMode: referenceMode, getImageUrlSlots: () => imageUrlSlots, frameFallback: () => frameFallback, latestNode, updateNode, getLatestMeta, updateMeta,
    storeConnectNodes, storeDisconnectEdge, closeSlot: () => setOpenSlotKey(''), feedback: (key, values) => reportFeedback(t(key, values)),
  }
  // 生成框里加一件参考（「+」选择器 / 上传 / 点选的数组格）：和拖进来同一个入口 addAssetUrlToNode——落哪一格、
  // 换不换方式都按「放进去之后」现算，「+」给哪几类也问它（addableReferenceKinds），不会「给了却放不下」。
  const addReference = (kind: AssetKind, url: string) => {
    const outcome = kind === 'image' || kind === 'video' || kind === 'audio' ? addAssetUrlToNode(node.id, kind, url, writeAccess, graph) : { status: 'no-slot' as const }
    if (outcome.status === 'full') reportFeedback(t('generationCommon.node.assetDrop.full', { max: outcome.max, label: outcome.label }))
    else if (outcome.status === 'no-slot') reportFeedback(t('generationCommon.node.assetDrop.noSlot'))
    setOpenSlotKey('')
  }
  const handleArrayRemove = (metaKey: string, index: number) => removeFromArray(writeCtx, metaKey, index)
  const handleSlotAssignment = (slot: ImageUrlSlot, newSourceNodeId: string) => assignSlotSource(writeCtx, slot, newSourceNodeId)
  const setSingleFrameUrlMeta = (slot: ImageUrlSlot, url: string) => setSlotUrl(writeCtx, slot, url)
  // 三个「本地文件 → 槽 url」入口共用一条导入路径（controls/slotFileUploads）。写入仍归这里：
  // 加参考走 addReference（与拖入同一入口），单槽走 setSingleFrameUrlMeta 的断边+写 meta。
  const { handleReferenceUpload, handleSourceVideoUpload, handleSlotUpload } = createSlotFileUploads({
    nodeId: node.id,
    t,
    onReferenceAdd: addReference,
    onSourceVideoUrl: (metaKey, url) => updateMeta({ [metaKey]: url }),
    onSingleFrameUrl: setSingleFrameUrlMeta,
    setUploadingArrayKey,
    setUploadingSlotKey,
    setUploadError,
  })
  // ComfyUI 导入的工作流不再走特例：它把声明的每个媒体输入都以 type:'image-url' 写进 meta.parameters，
  // 于是这里的通用出槽器**按条出槽**——声明几个就长几个（2026-08-20，治「多参工作流只能连一张图」）。
  const modelImageUrlSlots = [
    ...buildImageUrlSlots(selectedModelOption?.meta, selectedModelOption?.vendor),
    ...imageCatalogReferenceSlot(imageCatalogConfig),
  ].filter(
    (slot, index, slots) => slots.findIndex((item) => item.key === slot.key && item.group === slot.group) === index,
  )
  // 认得档案 → 槽位严格由当前模式声明（首帧 / 首尾帧…，切模式即换整组，互斥 hide）。
  // 认不出 → 现有启发式槽 + 视频模型 首/尾帧 兜底（兜底格里是谁问发送侧同一个判据 resolveGenericFrames）。
  const frameFallback = !referenceMode && shouldUseVideoFrameSlotFallback({
    isVideoLike,
    modelImageUrlSlots,
    vendor: selectedModelOption?.vendor,
  })
  const imageUrlSlots: ImageUrlSlot[] = referenceMode
    ? archetypeModeSlots(referenceMode)
    : frameFallback
      ? [
          { key: 'firstFrameUrl', label: t('generationCommon.parameters.firstFrame'), group: 'first_frame' },
          { key: 'lastFrameUrl', label: t('generationCommon.parameters.lastFrame'), group: 'last_frame' },
        ]
      : modelImageUrlSlots
  // 模式栏按可达性收窄（U4）：档案声明了模式 ≠ 这家发得出。判据与第三闸同源（archetypeModeIsVisible），
  // 拿不到 body 一律不收窄。变体特化不改模式 id，故按 id 取 body 与收窄到哪一档无关。
  const modeChoices = archetype
    ? archetypeModeChoices(archetype, (mode) => modeBodies[mode.id])
    : []
  // 生成方式怎么呈现（11-12 拍板）：视频 = 底栏「方式」一格（下拉，只列模型真有的，只有一种不显示）；图片 = 没有方式格，
  // 放了图就是按图改；声音 / 3D = 沿用旧的模式栏。
  const modeInputs = archetype && (isVideoLike || isImageLike) ? collectModeInputs(node, graph) : null
  const modeMenu = modeInputs && archetype && archMode
    ? buildModeMenu({ nodeKind: isVideoLike ? 'video' : 'other', archetype: archetype, visible: modeChoices, inputs: modeInputs.inputs, firstFrameEmpty: modeInputs.firstFrameEmpty, resolvedModeId: archMode.id, transition: mode => canConnect ? frameReferenceMode(node, archetype, mode, graph) : null })
    : null
  const showModeBar = !isVideoLike && !isImageLike && modeChoices.length > 1
  // 没档案的节点（没选模型 / 中转）给通用列表格，ComfyUI 一格不给（三臂见 nodeReferenceLayout）。
  const genericArm = referenceArm.kind === 'generic'
  // 当前模式的数组参考槽（全能参考，meta-only）+ 源视频单槽（HappyHorse 视频编辑）；通用臂是每种素材一个不设上限的列表格。
  const arraySlots: ArchetypeArraySlot[] = referenceMode ? archetypeModeArraySlots(referenceMode) : genericArm ? archetypeModeArraySlots(genericReferenceLayout(node.kind)) : []
  const sourceVideoSlot = referenceMode ? archetypeModeSourceVideoSlot(referenceMode) : null
  const showReferences = section === 'all' || section === 'references'

  // ── P1 统一参考槽：声明式 AssetSlot 列表（controls/composerAssetSlots，按渠道可达性收窄）──
  const assetSlots: AssetSlot[] = composerAssetSlots({
    imageUrlSlots, arraySlots, sourceVideoSlot, archMode: referenceMode, slotReachByKey,
    singleReferenceCaption: t('generationCommon.parameters.channelSingleReferenceOnly'),
  })
  const {
    referencePlacement,
    firstFrameSlotKey,
    arrayOccupiedByKey,
    assetValuesByKey,
    slotEdgeSource,
  } = resolveNodeAssetSlotValues({
    node,
    nodes,
    edges,
    meta,
    archMode: referenceMode,
    slotReachByKey,
    imageUrlSlots,
    arraySlots,
    sourceVideoSlot,
    frameFallback,
  })

  const handleAssetPick = (slot: AssetSlot, asset: AssetRef) => {
    if (slot.form === 'array') {
      addReference(asset.kind, asset.renderUrl)
      return
    }
    if (slot.persistAsEdge) {
      const img = imageUrlSlots.find((i) => i.key === slot.key)
      if (!img) return
      // 连边是改画布，只有握着连边权能的宿主（画布）才建边；付费确认卡只写它自己的参考槽（见 nodeWriteAccess）。
      const sourceNodeId = asset.origin.source === 'canvas' ? asset.origin.nodeId : undefined
      if (sourceNodeId && canConnect
        && resultPreviewUrl(useGenerationCanvasStore.getState().nodes.find(candidate => candidate.id === sourceNodeId)) === asset.renderUrl) handleSlotAssignment(img, sourceNodeId)
      else setSingleFrameUrlMeta(img, asset.renderUrl)
      return
    }
    updateMeta({ [slot.key]: asset.renderUrl })
    setOpenSlotKey('')
  }
  const handleAssetUpload = async (slot: AssetSlot, file: File) => {
    if (slot.form === 'array') {
      await handleReferenceUpload(file, slot.label)
      return
    }
    if (slot.persistAsEdge) {
      const img = imageUrlSlots.find((i) => i.key === slot.key)
      if (img) await handleSlotUpload(img, file)
      return
    }
    await handleSourceVideoUpload(slot.key, file)
  }
  const handleReorder = (slot: AssetSlot, from: number, to: number) => {
    if (slot.form === 'array') reorderArray(writeCtx, slot.key, from, to)
  }
  const handleBrowseAll = () => {
    setOpenSlotKey('')
    window.dispatchEvent(new CustomEvent('nomi-open-files-panel'))
  }
  const handleAssetRemove = (slot: AssetSlot, index: number) => {
    if (slot.form === 'array') {
      handleArrayRemove(slot.key, index)
      return
    }
    if (slot.persistAsEdge) {
      const img = imageUrlSlots.find((i) => i.key === slot.key)
      if (img) handleSlotAssignment(img, '')
      return
    }
    updateMeta({ [slot.key]: null })
  }

  // 数量：模型声明了「数量」这类参数（output_count / batch_size / n…）才有这个控件，住在底栏右边、紧挨生成钮左边
  // （B3：数量只在模型声明时显示）。它**搬家不是复制**：有了它，面板里就不再出现同一个参数（一功能一个家）。
  const quantityControl = isImageLike || isVideoLike
    ? renderedControls.find((control) => parameterControlRole(control) === 'quantity' && parameterChipOptions(control).length > 0)
    : undefined
  const panelRenderedControls = quantityControl ? renderedControls.filter((control) => control !== quantityControl) : renderedControls

  // section="quantity"：数量钮。「1 个 ▾」（视频）/「1 张 ▾」（图片）。
  if (section === 'quantity') {
    if (!quantityControl) return null
    const onChange = (next: string) => (isParameterControl(quantityControl)
      ? handleParameterControlChange(quantityControl, next) : handleCatalogControlChange(quantityControl, next))
    return <QuantitySelect control={quantityControl} meta={meta} isVideo={isVideoLike} onChange={onChange} />
  }

  // section="parameters"：底栏 = 模型芯片 + 变体 + 摘要 pill + 统一参数面板（实现见 InlineParameterBar）。
  // 摘要 pill + 面板（含比例小图形）：2026-09-11 04:30 用户纠正，同日 02:10 的逐参数 chip 节点这一处退回原样。
  if (section === 'parameters') {
    // 摘要那一格报什么（导入工作流 / 图层分离 / 档案模型三种口径）收在 composerBarSummary。
    const summary = composerBarSummary({
      t,
      workflowParamCount: isImportedComfyWorkflowModel(selectedModelOption?.meta) && renderedControls.length > 0 ? panelRenderedControls.length : undefined,
      isImageLike,
      isVideoLike,
      controls: panelRenderedControls,
      meta,
      mode: archMode,
      sendCost: footer?.send?.cost,
    })
    const unavailableModel = resolveUnavailableModelChip({
      selectedOption: selectedModelOption,
      vendorKey: selectedModelVendor,
      modelKey: selectedModelValue,
      explicitLabel: readMeta(meta, 'modelLabel').trim(),
      modelAuto: meta.modelAuto === true,
      candidateCount: modelOptions.length,
    })
    return (
      <InlineParameterBar
        modelOptions={modelOptions}
        modelCatalogStatus={modelCatalogStatus}
        renderedControls={panelRenderedControls}
        selectedModelOption={selectedModelOption}
        unavailableModel={unavailableModel}
        archetype={archetype}
        meta={meta}
        onModelChange={handleModelChange}
        onCatalogControlChange={handleCatalogControlChange}
        onParameterControlChange={handleParameterControlChange}
        variantMenu={variantMenu}
        {...(leadingAutoOption ? { leadingModelOption: leadingAutoOption } : {})}
        forceLeadingModelSelected={isAutoModel}
        {...(isAutoModel ? { modelChipBoardAnchor: 'node.model-chip-auto' } : {})}
        {...(footer ? { footer } : {})}
        {...summary}
        // 视频节点的方式在底栏自己一格（参数面板里不再有「生成方式」）；图片没有，声音 / 3D 仍在参考区上方的模式栏。
        {...(modeMenu ? {
          modeMenu: {
            value: modeMenu.activeId,
            heading: t('generationCommon.modeMenu.heading'),
            ariaLabel: t('generationCommon.modeMenu.heading'),
            onChange: handleModeSwitch,
            options: modeMenuOptions(t, modeMenu.rows),
          },
        } : {})}
      />
    )
  }

  // section="mode"：「生成方式」分段单独成一行，住在参考区滚动口**之外**（2026-09-21 走查 01/07）。
  // 它决定下面有哪些参考槽，属于浮框「非收不可」的高度：放在滚动口里，卡片一压到最小高度它就被裁成半截、
  // 点不中；放在外面，它是卡片的固定内容，不随参考区滚动。
  if (section === 'mode') {
    return showModeBar ? <ModeBar choices={modeChoices} activeId={archMode?.id || ''} onSelect={handleModeSwitch} /> : null
  }

  // 模式分段切换要常驻（即便当前模式无参考槽，如纯文生）——有 modeBar / 数组槽 / 源视频槽都不空返回。
  // 处理类 ComfyUI 工作流（去背景/超分/补帧）图里没有提示词槽——诚实说一句，
  // 否则用户在下面的提示词框里打了字却毫无作用，只会以为是我们坏了（D4 缺口明着标）。
  const comfyTakesPrompt = comfyWorkflowTakesPrompt(selectedModelOption?.meta)
  const showNoPromptNote = section === 'references' && comfyTakesPrompt === false
  const guidance = withoutTextModes(modeGuidance, archetype?.modes)
  // 指路提示**独立于模式栏存在**：最坏的一种（样张 D）恰恰是「只剩 1 个模式 → 整条模式栏不显示」，
  // 那时用户什么都看不到。它若跟着模式栏一起消失，最需要说话的场合反而哑了，所以它单独进空返回判据。
  const showModeGuidance = showReferences && Boolean(guidance)

  const potentialReferenceKinds = Array.from(new Set(archetype?.modes.flatMap(mode => [
    ...archetypeModeSlots(mode).map(() => 'image' as AssetKind),
    ...archetypeModeArraySlots(mode).map(slot => slot.accept),
    ...(archetypeModeSourceVideoSlot(mode) ? ['video' as AssetKind] : []),
  ]) ?? (isImageLike || isVideoLike ? ['image' as AssetKind] : [])))
  // 模型任何方式都不收参考图（如只会文生图的模型）：参考行照样在，入口灰掉、悬停说原因（B3i）。
  const refsUnsupported = Boolean(archetype) && (isImageLike || isVideoLike) && potentialReferenceKinds.length === 0
  // 「+」给哪几类：问落格的同一个判据（放进去之后收得下、有对口的格），一类都没有 =「+」置灰、点不开。
  // 有方式可换的节点（档案 + 视频 / 图片）和没档案的节点（通用列表格）才这么算。
  const addKinds: AssetDropKind[] | null = modeInputs || (genericArm && (isImageLike || isVideoLike)) ? addableReferenceKinds(node, graph) : null
  // 视频节点的参考行一直在（文生视频也在）：「+」放进来什么，方式跟着现算——以前文生视频这里是建画布卡的旧入口，放不了音频。
  const videoAddRow = isVideoLike && addKinds !== null && !refsUnsupported
  const inputReferenceEntry = !assetSlots.length && !videoAddRow && canConnect && potentialReferenceKinds.length
    ? <NodeInputReferenceEntry nodeId={node.id} accept={potentialReferenceKinds} /> : null

  const { unusedUrls, parkedUrls, referenceInfos, arrayCount, arrayCounts, arrayFull } = computeReferenceRowModel({
    node, nodes, edges, meta, assetSlots, assetValuesByKey, arraySlots, showReferences,
    unusedUploads: referencePlacement.unused, parkedUploads: referencePlacement.parked,
    fallbackName: (kind) => t(kind === 'video' ? 'assetLibrary.referenceVideo' : kind === 'audio' ? 'assetLibrary.referenceAudio' : 'assetLibrary.referenceImage'),
  })

  const frameSwap = frameSwapControl(writeCtx, imageUrlSlots, assetValuesByKey, slotEdgeSource)

  const guidanceNote = showModeGuidance && guidance ? (
    <NarrowedModeGuidanceNote
      guidance={guidance}
      currentVendorName={selectedModelOption?.vendorName || selectedModelOption?.vendor || ''}
      // 复用**已有的** handleModelChange = 与用户手动换模型同一条状态写入路径（updateNode 带 meta patch
      // → pushEditBurstBarrier），因此天然被 Cmd+Z 覆盖，不新开第二条切换路径。
      onSwitch={handleModelChange}
      onDismiss={() => updateMeta({ [NARROWED_MODE_GUIDANCE_DISMISSED_META_KEY]: true })}
    />
  ) : null

  // 行尾：模型自己放不下（任何方式都收不下全部）→ 报数；方式刚因为加多被换掉 → 「放了 N 张，已改成 X」；图片节点放了图 → 「按图改」。
  const inputCount = modeInputs?.inputs.length ?? 0
  // 图层分离放多了只拆第 1 张：那一句在底栏上方（layers.two-images-hint），行尾不再重复报「最多用 1 张」，也不写「按图改」。
  const splitting = Boolean(archMode && isLayerSplitMode(archMode))
  const modelLimit = modeInputs && !splitting ? modelLimitNotice(modelOptions, selectedModelOption, modeResolution, inputCount) : null
  const switchedRow = modeMenu && archMode ? modeMenu.rows.find((row) => row.id === archMode.id) : undefined
  const switchNoticeMeta = modeInputs && archMode ? liveModeSwitchNotice(meta, inputCount, archMode.id) : null
  const tail = referenceRowTail(t, {
    unusedListReason: refsUnsupported ? 'model' : referenceArm.kind === 'declared-only' ? 'workflow' : null, unusedCount: unusedUrls.length, counts: arrayCounts, full: arrayFull, guidanceNote, modelLimit,
    switchNotice: switchNoticeMeta && switchedRow
      ? { count: switchNoticeMeta.count, allImages: Boolean(modeInputs?.inputs.every((input) => input.asset === 'image')), modeName: modeRowName(t, switchedRow) }
      : null,
    imageEdit: isImageLike && arrayCount > 0 && !splitting,
  })

  // 当前方式一个收图的槽都没有（文生，或渠道发不出这些槽）时，参考列表里的图照样要看得见——淡显「未用到」，
  // 不能「既不显示也不发送」（换到 Veo 3.1 文生、30 张参考一张都看不见，真机走查 2026-10-22 抓到）。
  if (
    section === 'references' &&
    !refsUnsupported &&
    !videoAddRow &&
    unusedUrls.length === 0 &&
    referencesSectionIsEmpty({
      hasImageUrlSlots: imageUrlSlots.length > 0,
      hasArraySlots: arraySlots.length > 0,
      hasSourceVideoSlot: Boolean(sourceVideoSlot),
      showModeBar,
      showNoPromptNote,
      hasModeGuidance: showModeGuidance,
    })
  )
    return inputReferenceEntry

  const rootClassName = cn('generation-canvas-v2-node__ref-section', 'flex flex-col gap-1')
  const hasReferenceRow = showReferences && (assetSlots.length > 0 || refsUnsupported || unusedUrls.length > 0 || videoAddRow)

  return (
    <div className={rootClassName} aria-label={t('generationCommon.parameters.referencesAria')}>
      {section === 'all' && showModeBar ? (
        <ModeBar choices={modeChoices} activeId={archMode?.id || ''} onSelect={handleModeSwitch} />
      ) : null}

      {/* 没有参考行可挂时（只剩 1 个模式、没有槽），指路提示自己站一行；有参考行就进行尾。 */}
      {!hasReferenceRow && !inputReferenceEntry ? guidanceNote : null}

      {showReferences && !hasReferenceRow ? inputReferenceEntry : null}
      {hasReferenceRow ? (
        <AssetReference
          slots={assetSlots}
          remainingCapacity={referenceMode ? nodeReferenceCapacity(referenceMode, node, nodes, edges) : undefined}
          capacityMessage={referenceMode?.maxTotalReferences === undefined ? undefined : t('generationCommon.parameters.referenceTotal', { max: referenceMode.maxTotalReferences })}
          valuesByKey={assetValuesByKey}
          occupiedByKey={arrayOccupiedByKey}
          projectId={openProjectId}
          openSlotKey={openSlotKey}
          uploadingSlotKey={uploadingSlotKey || uploadingArrayKey}
          onTogglePicker={(key) => setOpenSlotKey((prev) => (prev === key ? '' : key))}
          onPickOnCanvas={(slots) => {
            setOpenSlotKey('')
            // 有方式可换、又握着连线权能：点中哪张卡就按画布连线那个判据接进来（放进去之后现算方式），不按现在这个方式的格挑。
            if (addKinds && canConnect) {
              cancelReferencePick.current = pickCanvasInputFor(node.id)
              return
            }
            cancelReferencePick.current = pickNodeSlotReference({
              nodeId: node.id, slots, valuesByKey: assetValuesByKey, occupiedByKey: arrayOccupiedByKey,
              remainingCapacity: referenceMode ? nodeReferenceCapacity(referenceMode, node, nodes, edges) : Infinity,
              onPick: handleAssetPick,
            })
          }}
          onPick={handleAssetPick}
          onUpload={(slot, file) => {
            void handleAssetUpload(slot, file)
          }}
          onRemove={handleAssetRemove}
          {...(addKinds ? { addEntry: {
            accept: addKinds,
            onAsset: (asset: AssetRef) => addReference(asset.kind, asset.renderUrl),
            onUpload: (file: File) => { void handleReferenceUpload(file) },
          } } : {})}
          onInsertMention={onInsertMention}
          onReorder={handleReorder}
          onBrowseAll={handleBrowseAll}
          firstFrameSlotKey={firstFrameSlotKey}
          {...(referenceInfos ? { referenceInfos } : {})}
          unusedUrls={unusedUrls}
          onRemoveUnused={(url) => removeUnusedReference(writeCtx, url)} parkedUrls={parkedUrls} onUseParked={(url) => restoreParkedReference(writeCtx, url)}
          {...(imageUrlSlots.length === 2 && imageUrlSlots[0]?.group === 'first_frame' && imageUrlSlots[1]?.group === 'last_frame' && frameSwap ? { onSwapFrames: frameSwap.swap, ...(frameSwap.blocked ? { swapFramesDisabledReason: t('assetLibrary.refRow.swapFramesNeedsBoth') } : {}) } : {})}
          {...(refsUnsupported ? { disabledReason: t('assetLibrary.refRow.disabledReason') } : {})}
          {...(tail ? { tail } : {})}
          // 图那一行最多露三行多一点（40px 格），更多在区内滚；滚动口向卡片边缘外扩（-mx-3 -mt-3 再用 px-3 pt-3 补回来）：
          // 悬停才出的 × 挂在小图右上角外侧，不扩就被切掉。
          scrollClassName={cn(NODE_SCROLL_REGION_CLASS_NAME, 'overflow-y-auto overscroll-contain -mx-3 -mt-3 max-h-40 px-3 pt-3')}
        />
      ) : null}

      {showNoPromptNote ? (
        <div className={cn('text-ink-40 text-micro leading-tight')}>
          {t('generationCommon.parameters.comfyNoPrompt')}
        </div>
      ) : null}

      {showReferences && uploadError ? (
        <div className={cn('text-workbench-danger text-micro leading-tight')} role="alert">
          {uploadError}
        </div>
      ) : null}
    </div>
  )
}
