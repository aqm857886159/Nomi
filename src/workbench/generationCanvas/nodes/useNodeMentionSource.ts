/**
 * 提示词框 @ 引用的候选来源 + 选中动作。
 *
 * 核心约束（别抄坏竞品那套「语言化引用」）：**@ 到的东西必须落成真实结构化引用**。
 * 所以选中「画布」组要先建一条真边（或在不能改画布的付费卡上落进卡自己的参考槽）、选中「素材库」组要先落进上传参考槽，
 * 而且都得**过同一把能力校验闸**——目标模型收不下这类参考时当场人话拒绝，
 * 绝不插一个「看起来引用了、发送时被静默删掉」的假 chip。
 *
 * 编号一致性也在这里守住：建立引用之后**重新问一次有序参考数组**拿最终下标，
 * 而不是拿建立前的长度猜——槽位排序（边按 order、上传补空位）不保证新来的就在最后。
 */
import { AssetImportError } from '../../../../electron/shared/contracts/assetImportResult'
import { LocalFileReselectionRequired } from '../../api/assetUploadApi'
import { userFailureText } from '../../observability/userText'
import React from 'react'
import type { TFunction } from 'i18next'
import { useNodeWriteAccess, type NodeWriteAccess } from './nodeWriteAccess'
import { useTranslation } from 'react-i18next'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { validateReferenceEdge } from '../agent/referenceEdgeCapability'
import { addAssetUrlToNode } from './nodeAssetWrite'
import { resolveMentionReference } from '../model/canvasReferenceConnection'
import type { Editor } from '@tiptap/react'
import { activeSuggestion, takeTrigger } from '../../assets/promptSuggestionMenu'
import { insertAssetMentionWhenReady } from '../../assets/insertAssetMentionWhenReady'
import { commitWithReferences } from '../../assets/promptReferenceHistory'
import { canvasMentionOptions } from '../store/canvasAutoReference'
import { enterCanvasPickMode } from '../store/canvasPickMode'
import { dropKindFromFile } from '../model/nodeAssetDrop'
import { importNodeReferenceFile } from './useNodeAssetDrop'
import { MENTION_CANDIDATE_LIMIT, buildMentionCandidates, currentReferenceMedia, currentReferenceUrls, planMentionInsert, type MentionMediaKind } from './mentionCandidates'
import type { MentionSuggestionItem } from '../../assets/AssetMentionSuggestionList'
import type { MentionSelection } from '../../assets/AssetMentionSuggestion'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { AssetOrigin, AssetRef } from '../../assets/assetTypes'
import { mentionShotNames } from '../../assets/assetShotNames'
import { loadAllProjectAssets, peekAllProjectAssets } from '../../assets/useAllProjectAssets'
import { sameFlatRecords, sameStrings, useContentStable, type ComposerGraph } from './composerGraphSnapshot'
import { materializeAssetLibraryItems } from '../../assets/assetLibraryMaterialize'
import { isProjectExecutionContextCurrent, isProjectImportCancellation, withProjectAction, type ProjectExecutionContext } from '../../project/projectCanvasReadSurface'

export type MentionLibraryAsset = { id: string; name: string; url: string; kind?: 'image' | 'video' | 'audio'; thumbnailUrl?: string; origin?: AssetOrigin }

export type MentionSelectDeps = Readonly<{
  nodeId: string
  access: NodeWriteAccess
  libraryAssets: readonly MentionLibraryAsset[]
  reportFeedback: (message: string) => void
  t: TFunction
  /** 用户这一下点击时打开的项目（素材库那道关口按它复制）。缺省 = 当场签发（withProjectAction）。 */
  issueProject?: () => ProjectExecutionContext | undefined
  /** 素材库「别的项目的先复制进来」那道唯一关口。缺省 = 生产那一个。 */
  materialize?: typeof materializeAssetLibraryItems
}>

/**
 * 选中一个 @ 候选：先真的建立引用，再给出 chip 编号（同步）或「复制完再插」的那一份（异步，别的项目的素材）。
 * 两个宿主（画布节点 / 付费确认卡）走这同一个函数，差别只在写入面（`access`）——付费卡没有连线权能，画布上的图就落进卡自己的参考槽。
 */
export function createMentionSelect(deps: MentionSelectDeps): (item: MentionSuggestionItem) => MentionSelection {
  const { nodeId, access, reportFeedback, t } = deps
  const copyFailed = (): null => { reportFeedback(t('assetLibrary.copyIntoProjectFailed', { count: 1 })); return null }

  const routeFor = (mediaKind: MentionMediaKind) => {
    const target = access.latestNode(nodeId)
    if (!target) return null
    const store = useGenerationCanvasStore.getState()
    // @ 只有「参考」一种意思（resolveMentionReference）：先定落哪个参考槽、放不放得下（方式在发送时按输入现算，这里不切）。
    const route = resolveMentionReference(target, store.nodes, store.edges, mediaKind)
    if (!route.ok) {
      reportFeedback(route.reason === 'full'
        ? t('connection.mentionSlotsFull', { max: route.max })
        : route.reason === 'blocked_by_frame_edges' ? t('connection.mentionBlockedByFrameEdges') : t('connection.unsupported'))
      return null
    }
    return { target, route }
  }

  /** 建立完再问一次最终顺序——槽位排序不保证新来的排在最后（边按 order、上传只补空位）。没真落进槽 → 撤回、明说。 */
  const finalIndexOrUndo = (url: string, mediaKind: MentionMediaKind, metaBefore: GenerationCanvasNode['meta'], edgeIdsBefore: ReadonlySet<string>): number | null => {
    const after = useGenerationCanvasStore.getState()
    const afterTarget = access.latestNode(nodeId)
    if (!afterTarget) return null
    const media = currentReferenceMedia(afterTarget, after.nodes, after.edges)
    const index = media.find((reference) => reference.url === url && reference.kind === mediaKind)?.index ?? -1
    if (index < 0) {
      // 引用没真落进槽 → 不插 chip、明着说，并把这次建的边 / 上传撤回，不在画布上留一条没用的线。
      for (const edge of after.edges) if (!edgeIdsBefore.has(edge.id) && edge.target === nodeId) after.disconnectEdge(edge.id)
      access.updateNode(nodeId, { meta: metaBefore })
      reportFeedback(t('connection.referenceFull'))
      return null
    }
    // currentReferenceMedia 已返回每种媒体自己的 1-based 编号；不要再次递增。
    return index
  }

  /** 落进这张框对应的上传参考槽（与拖文件进卡同一条存储路径；槽与容量由 resolveMentionReference 定）。 */
  const attach = (url: string, mediaKind: MentionMediaKind): number | null => {
    const resolved = routeFor(mediaKind)
    if (!resolved) return null
    const metaBefore = resolved.target.meta
    const edgeIdsBefore = new Set(useGenerationCanvasStore.getState().edges.map((edge) => edge.id))
    const graph = useGenerationCanvasStore.getState()
    // 和「+」、拖进来同一个入口落格（哪一臂、落哪一格问 planNodeReferenceAdd）；落不下由下面的 finalIndexOrUndo 撤回并明说。
    addAssetUrlToNode(nodeId, mediaKind, url, access, { nodes: graph.nodes, edges: graph.edges })
    return finalIndexOrUndo(url, mediaKind, metaBefore, edgeIdsBefore)
  }

  return (item) => {
    if (access.canWrite?.() === false) return null
    reportFeedback('')
    // 用户这一下点击就是动作起点：此刻打开的项目在这里签发，之后的复制只认它（withProjectAction 的约定）。
    const project = (deps.issueProject ?? (() => withProjectAction((issued) => issued, () => undefined)))()
    const libraryAsset = item.key.startsWith('library:') ? deps.libraryAssets.find((asset) => `library:${asset.id}` === item.key) : undefined
    const plan = planMentionInsert({
      key: item.key,
      url: item.url,
      label: item.label,
      group: item.group as 'current' | 'canvas' | 'library',
      ...(item.kind ? { kind: item.kind } : {}),
      ...(item.index === undefined ? {} : { referenceIndex: item.index }),
      sourceNodeId: item.sourceNodeId ?? (item.key.startsWith('canvas:') ? item.key.slice('canvas:'.length) : undefined),
      ...(libraryAsset?.origin ? { origin: libraryAsset.origin } : {}),
    }, { canConnect: Boolean(access.connectNodes), projectId: project?.binding.projectId ?? null })
    if (plan.kind === 'insert') return plan.index
    if (plan.kind === 'attach') return attach(plan.url, plan.mediaKind)

    if (plan.kind === 'import') {
      // 别的项目的素材：先过素材库那道唯一关口复制进本项目，再把**复制品**落槽——画布和付费卡都只认本项目的地址。
      // 放不放得下先问一次，放不下就不白复制一份。
      if (!routeFor(plan.mediaKind)) return null
      if (!project) return copyFailed()
      return (deps.materialize ?? materializeAssetLibraryItems)([{ kind: plan.mediaKind, name: plan.label, renderUrl: plan.url, origin: plan.origin }], project)
        .then(({ items }) => {
          const copied = items[0]
          if (!copied) return copyFailed()
          return { url: copied.renderUrl, index: () => attach(copied.renderUrl, plan.mediaKind) }
        }, copyFailed)
    }

    // plan.kind === 'connect'：画布节点 → 过和手动拖把柄同一把闸，再建一条真边。
    const resolved = routeFor(plan.mediaKind)
    const connectNodes = access.connectNodes
    if (!resolved || !connectNodes) return null
    const store = useGenerationCanvasStore.getState()
    const source = store.nodes.find((candidate) => candidate.id === plan.sourceNodeId)
    if (!source) return null
    const verdict = validateReferenceEdge(source, resolved.target, resolved.route.edgeMode)
    if (!verdict.ok) {
      reportFeedback(verdict.reason === 'source_not_referenceable' ? t('connection.sourceUnavailable') : t('connection.unsupported'))
      return null
    }
    const metaBefore = resolved.target.meta
    const edgeIdsBefore = new Set(store.edges.map((edge) => edge.id))
    connectNodes(plan.sourceNodeId, nodeId, resolved.route.edgeMode)
    return finalIndexOrUndo(plan.url, plan.mediaKind, metaBefore, edgeIdsBefore)
  }
}

/**
 * 打 @ 时列哪些候选。两个宿主摆**同一份**（当前参考 / 画布上已出图的节点 / 素材库）——付费卡上也摆画布上的图：
 * 宿主不同只改「选中之后怎么落」（planMentionInsert）。以前卡上把画布组藏掉，素材库里同一张图又因「画布优先」被去重掉，
 * 本项目画布上的图在卡上一张都 @ 不到。
 */
export function createMentionSearch(deps: Readonly<{ node: GenerationCanvasNode; access: NodeWriteAccess; libraryAssets: readonly MentionLibraryAsset[]; t: TFunction }>): (query: string) => MentionSuggestionItem[] {
  const { node, access, libraryAssets, t } = deps
  return (query) => {
    const state = useGenerationCanvasStore.getState()
    const target = access.latestNode(node.id) ?? node
    const candidates = buildMentionCandidates({
      limit: Infinity,
      target,
      nodes: state.nodes,
      edges: state.edges,
      libraryAssets,
      matchName: mentionShotNames(query),
      query,
      currentLabel: (index, kind) => t(
        kind === 'video'
          ? 'assetLibrary.referenceVideoIndexed'
          : kind === 'audio'
            ? 'assetLibrary.referenceAudioIndexed'
            : 'assetLibrary.referenceImageIndexed',
        { index },
      ),
    })
    const options = access.connectNodes ? canvasMentionOptions(target, state.nodes, state.edges, candidates).options : candidates
    return options.slice(0, MENTION_CANDIDATE_LIMIT).map(({ referenceIndex, ...item }) => ({
      ...item, ...(referenceIndex === undefined ? {} : { index: referenceIndex }),
    }))
  }
}

/** 素材库清单 → @ 候选的形状（只要图 / 视频 / 音频、要有地址）。按清单身份记一次，同一份清单不重算。 */
const mentionLibraryByAssets = new WeakMap<readonly AssetRef[], MentionLibraryAsset[]>()
function toMentionLibraryAssets(assets: readonly AssetRef[]): MentionLibraryAsset[] {
  const cached = mentionLibraryByAssets.get(assets)
  if (cached) return cached
  const next = assets.flatMap((asset): MentionLibraryAsset[] => {
    if ((asset.kind !== 'image' && asset.kind !== 'video' && asset.kind !== 'audio') || !asset.renderUrl) return []
    return [{ id: asset.id, name: asset.name, url: asset.renderUrl, kind: asset.kind, origin: asset.origin, ...(asset.thumbUrl ? { thumbnailUrl: asset.thumbUrl } : {}) }]
  })
  mentionLibraryByAssets.set(assets, next)
  return next
}

export type ReferenceImportRetry = { fileName: string; run: () => void }

export function useNodeMentionSource(node: GenerationCanvasNode, reportFeedback: (message: string, retry?: ReferenceImportRetry) => void, writeAccess: NodeWriteAccess | undefined, graph: ComposerGraph, editor: Editor | null) {
  const inheritedAccess = useNodeWriteAccess()
  const access = writeAccess ?? inheritedAccess
  const { t } = useTranslation()
  // 边**照读**，两个宿主读的是同一张图：付费确认卡上印的参考数量必须等于真正会发出去的那些
  // （连线接进来的首帧/参考卡也算）。只有**改**图的权能才归画布宿主（`access.connectNodes`）。
  // 图读生成框那一份快照（依赖面没变就不重算），内容没变就沿用同一个数组：每敲一个字都换新数组会让编辑器
  // 跟着重排 chip 编号（2026-09-25 画布跟手）。以前靠「选择器里 JSON.stringify」防抖，每次 store 写都整表算一遍。
  const orderedReferenceUrls = useContentStable(
    React.useMemo(() => currentReferenceUrls(node, graph.nodes, graph.edges), [node, graph]),
    sameStrings,
  )
  const orderedMediaReferences = useContentStable(
    React.useMemo(() => currentReferenceMedia(node, graph.nodes, graph.edges), [node, graph]),
    sameFlatRecords,
  )

  // 素材库那一组**推迟到真去用的那一刻**：用户打了 @ 才要候选。清单在内存里就同步给；还没载过就载一次再给
  // （TipTap suggestion 的 items 官方允许返回 Promise）。挂载生成框这一刻不碰素材库。
  const mentionSearch = React.useMemo(() => {
    const search = (assets: readonly AssetRef[], query: string) =>
      createMentionSearch({ node, access, libraryAssets: toMentionLibraryAssets(assets), t })(query)
    return (query: string): MentionSuggestionItem[] | Promise<MentionSuggestionItem[]> => {
      const loaded = peekAllProjectAssets()
      return loaded ? search(loaded, query) : loadAllProjectAssets().then((assets) => search(assets, query))
    }
  }, [node, t, access])

  // 选中只会发生在候选已经列出来之后，那时清单一定在内存里。
  const onMentionSelect = React.useMemo(
    () => (item: MentionSuggestionItem) => createMentionSelect({
      nodeId: node.id, access, libraryAssets: toMentionLibraryAssets(peekAllProjectAssets() ?? []), reportFeedback, t,
    })(item),
    [node.id, access, reportFeedback, t],
  )

  const inputRef = React.useRef<HTMLInputElement>(null)
  const importing = React.useRef(false)
  const disposePick = React.useRef<(() => void) | undefined>(undefined)
  React.useEffect(() => () => disposePick.current?.(), [node.id])
  const consumeTrigger = () => {
    if (!editor || editor.isDestroyed || !editor.isEditable || access.canWrite?.() === false) return false
    const match = activeSuggestion(editor.state)
    if (match?.char !== '@') return false
    const at = takeTrigger(editor, match.range)
    return at.from === at.to || editor.commands.deleteRange(at)
  }
  const actions = {
    pick() {
      if (!editor || !consumeTrigger()) return
      const { nodes, edges } = useGenerationCanvasStore.getState()
      const target = access.latestNode(node.id)
      if (!target) return
      const items = buildMentionCandidates({ target, nodes, edges, libraryAssets: [], query: '', currentLabel: String, limit: Infinity })
      const candidates = new Map<string, MentionSuggestionItem>()
      for (const { source, item } of canvasMentionOptions(target, nodes, edges, items).sources) candidates.set(source.id, item)
      for (const item of items) {
        if (item.group === 'current' && item.sourceNodeId) candidates.set(item.sourceNodeId, { ...item, index: item.referenceIndex })
      }
      disposePick.current = enterCanvasPickMode({
        eligible: id => candidates.has(id),
        onPick(id) {
          const item = candidates.get(id)
          if (!item) return
          if (editor.isDestroyed) return
          commitWithReferences(editor, () => onMentionSelect(item), (index) => {
            if (typeof index === 'number') editor.commands.insertAssetMention(item.url, index, item.kind)
          })
        },
      })
    },
    upload() { if (!importing.current && consumeTrigger()) inputRef.current?.click() },
  }
  function uploadReference(file: File, context: ProjectExecutionContext): void {
    if (importing.current || !editor || editor.isDestroyed || !editor.isEditable ||
        access.canWrite?.() === false || !access.latestNode(node.id) || !isProjectExecutionContextCurrent(context)) return
    const kind = dropKindFromFile(file)
    if (!kind) return reportFeedback(t('generationCommon.node.assetDrop.unsupported'))
    importing.current = true
    reportFeedback('')
    const selection = (async () => {
      try {
        const url = await importNodeReferenceFile(file, node.id, context)
        if (editor.isDestroyed || !editor.isEditable) return null
        if (!url) throw new AssetImportError({ code: 'capability_execution_failed', reason: 'import-failed' })
        return { url, index: () => {
          if (!isProjectExecutionContextCurrent(context) || editor.isDestroyed || !editor.isEditable) return null
          const index = onMentionSelect({ key: url, group: 'upload', label: file.name, kind, url })
          return typeof index === 'number' ? index : null
        } }
      } catch (error) {
        if (!editor.isDestroyed && access.latestNode(node.id) &&
            isProjectExecutionContextCurrent(context) && !isProjectImportCancellation(error)) {
          const mustReselect = error instanceof LocalFileReselectionRequired
          const message = userFailureText('generationCommon.node.assetDrop.uploadFailed', error,
            mustReselect ? 'assetLibrary.importReselectLocal' : null)
          const retry = mustReselect ? undefined : { fileName: file.name, run: () => uploadReference(file, context) }
          reportFeedback(message, retry)
        }
        return null
      } finally {
        importing.current = false
      }
    })()
    insertAssetMentionWhenReady(editor, selection, kind)
  }

  function onUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) withProjectAction(context => uploadReference(file, context))
  }
  return { orderedReferenceUrls, orderedMediaReferences, mentionSearch, onMentionSelect, actions, inputRef, onUpload }
}
