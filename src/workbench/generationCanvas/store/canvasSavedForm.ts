import { isRetiredShotTableNode, normalizeShotTableMeta } from '../../../../electron/shared/canvas/shotTable'
import { GENERATION_NODE_STATUSES } from '../../../../electron/shared/canvas/generationNodeStatus'
import {
  asSavedArray,
  asSavedRecord,
  formatUnrecognized,
  orMalformed,
  patchSaved,
  trimmedText,
  unseenIn,
  writeRows,
  writeSavedItem,
  type SavedFormMalformed,
  type SavedRecord,
  type SavedRow,
} from '../../project/savedFormMerge'
import {
  generationCanvasEdgeModeSchema,
  generationCanvasEdgeSchema,
  generationCanvasNodeSchema,
  generationNodeRenderKindSchema,
  nodeGroupSchema,
} from '../model/generationCanvasSchema'
import { isGenerationNodeKind } from '../model/generationNodeKinds'
import { normalizeGroupColorToken } from '../model/groupColor'
import type {
  GenerationCanvasEdge,
  GenerationCanvasNode,
  GenerationCanvasSnapshot,
  NodeGroup,
} from '../model/generationCanvasTypes'
import { isLegacyScene3DNode } from '../nodes/director/migration/migrateScene3dNode'
import { isCategoryId } from './canvasGuards'
import { normalizeStoreSnapshot } from './canvasSnapshotNormalizer'

// 画布存盘那份和内存那份之间的未知内容保留（与 timelineSavedForm 共用 savedFormMerge）。
// 比这一版新的 Nomi 写的顶层字段、未知节点类型、连着未知节点的边、引用未知节点的分组及未知字段，
// 读时原样挂在 UnreadCanvasContent 里，存时照原样写回，只改这一版动过的已知内容。

export type UnreadCanvasContent = {
  file: SavedRecord
  nodes: SavedRow<GenerationCanvasNode>[]
  edges: SavedRow<GenerationCanvasEdge>[]
  groups: SavedRow<NodeGroup>[]
  /** 这一版认不出种类的节点编号；连线、分组只要有一头在里面，就原样留着。 */
  unknownNodeIds: ReadonlySet<string>
  /** 这一版认不出的全部内容，排好序连成一串；空串 = 没有。内容不变它就不变，与位置无关。 */
  unrecognized: string
  /** 该是列表 / 对象却不是的字段（空串 = 整张画布不是对象）：读不进来，由项目读取那一层隔离。 */
  malformed: SavedFormMalformed[]
}

export type LoadedCanvas = {
  snapshot: GenerationCanvasSnapshot
  unread: UnreadCanvasContent | null
}

const KNOWN_CANVAS_TOP_KEYS = new Set(['nodes', 'edges', 'groups', 'selectedNodeIds', 'workflowTemplates'])
// `locked` 是已撤掉的旧节点锁字段（normalizeStoreSnapshot 读盘丢掉），不算新版内容。
const KNOWN_NODE_KEYS = new Set([...Object.keys(generationCanvasNodeSchema.shape), 'locked'])
const KNOWN_EDGE_KEYS = new Set(Object.keys(generationCanvasEdgeSchema.shape))
const KNOWN_GROUP_KEYS = new Set(Object.keys(nodeGroupSchema.shape))
const KNOWN_EDGE_MODES = new Set<string>(generationCanvasEdgeModeSchema.options)
const KNOWN_RENDER_KINDS = new Set<string>(generationNodeRenderKindSchema.options)
const KNOWN_NODE_STATUSES = new Set<string>(GENERATION_NODE_STATUSES)

const idOf = (item: { id: string }) => item.id

function unknownEntriesOf(raw: SavedRecord, knownKeys: ReadonlySet<string>): unknown[] {
  const extra = Object.fromEntries(Object.entries(raw).filter(([key]) => !knownKeys.has(key)))
  return unseenIn(extra, {})
}

function unknownEnumEntry(raw: SavedRecord, field: string, allowed: ReadonlySet<string>): unknown[] {
  const value = raw[field]
  return typeof value === 'string' && value.trim() && !allowed.has(value) ? [[field, value]] : []
}

function isUnknownEdgeMode(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0 && !KNOWN_EDGE_MODES.has(value)
}

function readKnownNode(input: unknown): GenerationCanvasNode | null {
  const raw = asSavedRecord(input)
  if (!raw || isRetiredShotTableNode(raw)) return null
  const id = trimmedText(raw.id)
  if (!id) return null
  const kind = isLegacyScene3DNode(raw) ? 'director' : isGenerationNodeKind(raw.kind) ? raw.kind : null
  if (!kind) return null
  const positionRaw = asSavedRecord(raw.position) ?? {}
  const x = typeof positionRaw.x === 'number' && Number.isFinite(positionRaw.x) ? positionRaw.x : 0
  const y = typeof positionRaw.y === 'number' && Number.isFinite(positionRaw.y) ? positionRaw.y : 0
  const rawCategoryId = typeof raw.categoryId === 'string' ? raw.categoryId.trim() : undefined
  const categoryId = isCategoryId(rawCategoryId) ? rawCategoryId : undefined
  const knownFields: SavedRecord = {}
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'categoryId' || key === 'locked') continue
    if (KNOWN_NODE_KEYS.has(key)) knownFields[key] = value
  }
  const node: GenerationCanvasNode = {
    ...(knownFields as Omit<GenerationCanvasNode, 'categoryId'>),
    id,
    kind,
    title: typeof raw.title === 'string' ? raw.title : id,
    position: { x, y },
    ...(kind === 'shot_table' ? { meta: normalizeShotTableMeta(raw.meta) } : {}),
    ...(categoryId ? { categoryId } : {}),
  }
  return node
}

function readKnownEdge(input: unknown): GenerationCanvasEdge | null {
  const raw = asSavedRecord(input)
  if (!raw) return null
  const id = trimmedText(raw.id)
  const source = trimmedText(raw.source)
  const target = trimmedText(raw.target)
  if (!id || !source || !target) return null
  const knownFields: SavedRecord = {}
  for (const [key, value] of Object.entries(raw)) {
    if (KNOWN_EDGE_KEYS.has(key)) knownFields[key] = value
  }
  return { ...(knownFields as GenerationCanvasEdge), id, source, target }
}

function isUnknownInputLink(entry: unknown, unknownNodeIds: ReadonlySet<string>): boolean {
  const link = asSavedRecord(entry)
  return Boolean(link && ((typeof link.sourceNodeId === 'string' && unknownNodeIds.has(link.sourceNodeId)) || isUnknownEdgeMode(link.mode)))
}

function isUnknownOutputLink(entry: unknown, unknownNodeIds: ReadonlySet<string>): boolean {
  const link = asSavedRecord(entry)
  return Boolean(link && typeof link.targetNodeId === 'string' && unknownNodeIds.has(link.targetNodeId))
}

/** 从入参里摘掉当前版本不认识的 mode，避免整组因为一条未来入参过不了 zod 而从画布消失。 */
function sanitizeGroupForKnownSchema(input: unknown): unknown {
  const raw = asSavedRecord(input)
  if (!raw || !Array.isArray(raw.inputLinks)) return input
  const filtered = raw.inputLinks.filter((entry) => {
    const link = asSavedRecord(entry)
    return !(link && isUnknownEdgeMode(link.mode))
  })
  return filtered.length === raw.inputLinks.length ? input : { ...raw, inputLinks: filtered }
}

function readKnownGroup(input: unknown, knownNodeIds?: ReadonlySet<string>): NodeGroup | null {
  const parsed = nodeGroupSchema.safeParse(sanitizeGroupForKnownSchema(input))
  if (!parsed.success) return null
  const { colorToken, ...groupFields } = parsed.data
  const token = normalizeGroupColorToken(colorToken)
  const nodeIds = knownNodeIds
    ? Array.from(new Set(parsed.data.nodeIds.filter((id) => knownNodeIds.has(id))))
    : parsed.data.nodeIds
  return {
    ...groupFields,
    ...(token ? { colorToken: token } : {}),
    nodeIds,
  }
}

/** 只抽出组里真正认不出的引用子集（不含 name/frameBounds 等可变已知字段），保证改组不漂移 unrecognized 哈希。 */
function unknownGroupRefSubset(raw: SavedRecord, unknownNodeIds: ReadonlySet<string>): SavedRecord {
  const subset: SavedRecord = {}
  const nodeIds = asSavedArray(raw.nodeIds).filter((id) => typeof id === 'string' && unknownNodeIds.has(id))
  if (nodeIds.length) subset.nodeIds = nodeIds
  const inputLinks = asSavedArray(raw.inputLinks).filter((entry) => isUnknownInputLink(entry, unknownNodeIds))
  if (inputLinks.length) subset.inputLinks = inputLinks
  const outputLinks = asSavedArray(raw.outputLinks).filter((entry) => isUnknownOutputLink(entry, unknownNodeIds))
  if (outputLinks.length) subset.outputLinks = outputLinks
  return subset
}

function groupReferencesUnknown(raw: SavedRecord, unknownNodeIds: ReadonlySet<string>): boolean {
  return Object.keys(unknownGroupRefSubset(raw, unknownNodeIds)).length > 0
}

/** 组里只要有指向未知节点的成员或入/出参引用，改组时就原样保住，不让它们随 known 列表一起被滤掉。 */
function preserveGroupUnknownRefs(raw: SavedRecord, merged: SavedRecord, unknownNodeIds: ReadonlySet<string>): SavedRecord {
  let result = merged
  const rawNodeIds = asSavedArray(raw.nodeIds)
  if (rawNodeIds.some((id) => typeof id === 'string' && unknownNodeIds.has(id)) && Array.isArray(merged.nodeIds)) {
    const mergedSet = new Set(merged.nodeIds.filter((id): id is string => typeof id === 'string'))
    const kept = rawNodeIds.filter((id): id is string => typeof id === 'string' && (mergedSet.has(id) || unknownNodeIds.has(id)))
    const seen = new Set(kept)
    const added = merged.nodeIds.filter((id): id is string => typeof id === 'string' && !seen.has(id))
    result = { ...result, nodeIds: [...kept, ...added] }
  }
  const subset = unknownGroupRefSubset(raw, unknownNodeIds)
  if (Array.isArray(subset.inputLinks) && subset.inputLinks.length) {
    const existing = Array.isArray(result.inputLinks) ? result.inputLinks : []
    const existingKeys = new Set(existing.map((entry) => JSON.stringify(entry)))
    const missing = subset.inputLinks.filter((entry) => !existingKeys.has(JSON.stringify(entry)))
    if (missing.length) result = { ...result, inputLinks: [...existing, ...missing] }
  }
  if (Array.isArray(subset.outputLinks) && subset.outputLinks.length) {
    const existing = Array.isArray(result.outputLinks) ? result.outputLinks : []
    const existingKeys = new Set(existing.map((entry) => JSON.stringify(entry)))
    const missing = subset.outputLinks.filter((entry) => !existingKeys.has(JSON.stringify(entry)))
    if (missing.length) result = { ...result, outputLinks: [...existing, ...missing] }
  }
  return result
}

function unknownGroupRefsAsRecord(raw: SavedRecord, unknownNodeIds: ReadonlySet<string>): SavedRecord {
  const subset = unknownGroupRefSubset(raw, unknownNodeIds)
  const { inputLinks: _inputLinks, outputLinks: _outputLinks, ...rest } = raw
  return {
    ...rest,
    nodeIds: subset.nodeIds ?? [],
    ...(subset.inputLinks ? { inputLinks: subset.inputLinks } : {}),
    ...(subset.outputLinks ? { outputLinks: subset.outputLinks } : {}),
  }
}

/** 读入唯一入口（保留未知内容）：实时画布归一化仍由 normalizeStoreSnapshot 负责，零重复逻辑。 */
export function loadCanvas(saved?: unknown): LoadedCanvas {
  const file = asSavedRecord(saved) ?? {}
  const malformed: SavedFormMalformed[] = saved === undefined || saved === null || asSavedRecord(saved)
    ? []
    : [{ field: '', raw: saved }]
  const listAt = (value: unknown, field: string): unknown[] => {
    if (value !== undefined && value !== null && !Array.isArray(value)) malformed.push({ field, raw: value })
    return asSavedArray(value)
  }

  const rawGroups = listAt(file.groups, 'groups')
  const sanitizedGroups = rawGroups.map(sanitizeGroupForKnownSchema)
  const hasSanitizedGroup = sanitizedGroups.some((group, index) => group !== rawGroups[index])
  const normalized = normalizeStoreSnapshot(hasSanitizedGroup ? { ...file, groups: sanitizedGroups } : saved)
  const knownNodeIds = new Set(normalized.nodes.map((node) => node.id))
  const rawNodes = listAt(file.nodes, 'nodes')
  const rawEdges = listAt(file.edges, 'edges')

  const unseen: unknown[] = [...unknownEntriesOf(file, KNOWN_CANVAS_TOP_KEYS)]
  const unknownNodeIds = new Set<string>()
  const retiredNodeIds = new Set<string>()

  const nodeRows: SavedRow<GenerationCanvasNode>[] = rawNodes.flatMap((raw, index): SavedRow<GenerationCanvasNode>[] => {
    const rawNode = asSavedRecord(raw)
    if (!rawNode) {
      malformed.push({ field: `nodes[${index}]`, raw })
      return [{ raw, before: null, key: '' }]
    }
    if (isRetiredShotTableNode(rawNode)) {
      const retiredId = trimmedText(rawNode.id)
      if (retiredId) retiredNodeIds.add(retiredId)
      return []
    }
    const id = trimmedText(rawNode.id)
    if (!id) {
      malformed.push({ field: `nodes[${index}]`, raw })
      return [{ raw, before: null, key: '' }]
    }
    const before = readKnownNode(rawNode)
    if (!before) {
      unknownNodeIds.add(id)
      unseen.push(['node', rawNode])
      return [{ raw, before: null, key: '' }]
    }
    const nodeUnseen = [
      ...unknownEntriesOf(rawNode, KNOWN_NODE_KEYS),
      ...unknownEnumEntry(rawNode, 'renderKind', KNOWN_RENDER_KINDS),
      ...unknownEnumEntry(rawNode, 'status', KNOWN_NODE_STATUSES),
    ]
    if (nodeUnseen.length) unseen.push(['nodeField', { id, unseen: nodeUnseen }])
    return [{ raw, before, key: id }]
  })

  const usedEdgeIds = new Set<string>()
  const edgeRows: SavedRow<GenerationCanvasEdge>[] = rawEdges.flatMap((raw, index): SavedRow<GenerationCanvasEdge>[] => {
    const rawEdge = asSavedRecord(raw)
    const id = trimmedText(rawEdge?.id)
    const source = trimmedText(rawEdge?.source)
    const target = trimmedText(rawEdge?.target)
    if (!rawEdge || !id || !source || !target) {
      malformed.push({ field: `edges[${index}]`, raw })
      return [{ raw, before: null, key: '' }]
    }
    if (unknownNodeIds.has(source) || unknownNodeIds.has(target)) {
      unseen.push(['edge', rawEdge])
      return [{ raw, before: null, key: '' }]
    }
    if (retiredNodeIds.has(source) || retiredNodeIds.has(target)) {
      return []
    }
    let uniqueId = id
    if (usedEdgeIds.has(uniqueId)) {
      let suffix = typeof rawEdge.order === 'number' && Number.isFinite(rawEdge.order) ? rawEdge.order : usedEdgeIds.size
      uniqueId = `${id}::${suffix}`
      while (usedEdgeIds.has(uniqueId)) {
        suffix += 1
        uniqueId = `${id}::${suffix}`
      }
    }
    usedEdgeIds.add(uniqueId)
    const before = readKnownEdge(rawEdge)
    const edgeUnseen = [
      ...unknownEntriesOf(rawEdge, KNOWN_EDGE_KEYS),
      ...unknownEnumEntry(rawEdge, 'mode', KNOWN_EDGE_MODES),
    ]
    if (edgeUnseen.length) unseen.push(['edgeField', { id, unseen: edgeUnseen }])
    return [{ raw, before: before ? { ...before, id: uniqueId } : null, key: uniqueId }]
  })

  const hiddenUnknownGroupIds = new Set<string>()
  const groupRows: SavedRow<NodeGroup>[] = rawGroups.map((raw, index) => {
    const rawGroup = asSavedRecord(raw)
    const id = trimmedText(rawGroup?.id)
    if (!rawGroup || !id) {
      malformed.push({ field: `groups[${index}]`, raw })
      return { raw, before: null, key: '' }
    }
    const before = readKnownGroup(rawGroup, knownNodeIds)
    if (!before) {
      hiddenUnknownGroupIds.add(id)
      unseen.push(['group', rawGroup])
      return { raw, before: null, key: '' }
    }
    const rawNodeIds = asSavedArray(rawGroup.nodeIds)
    if (rawNodeIds.length > 0 && rawNodeIds.every((nodeId) => typeof nodeId === 'string' && unknownNodeIds.has(nodeId))) {
      hiddenUnknownGroupIds.add(id)
      unseen.push(['group', rawGroup])
      return { raw, before: null, key: '' }
    }
    const refSubset = unknownGroupRefSubset(rawGroup, unknownNodeIds)
    const groupUnseen = [
      ...unknownEntriesOf(rawGroup, KNOWN_GROUP_KEYS),
      ...(Object.keys(refSubset).length ? [['refs', refSubset]] : []),
    ]
    if (groupUnseen.length) unseen.push(['groupField', { id, unseen: groupUnseen }])
    return { raw, before, key: id }
  })

  const snapshot: GenerationCanvasSnapshot = hiddenUnknownGroupIds.size
    ? { ...normalized, groups: normalized.groups.filter((group) => !hiddenUnknownGroupIds.has(group.id)) }
    : normalized

  if (malformed.length === 0 && unseen.length === 0) return { snapshot, unread: null }
  const unrecognized = formatUnrecognized(unseen)
  return {
    snapshot,
    unread: { file, nodes: nodeRows, edges: edgeRows, groups: groupRows, unknownNodeIds, unrecognized, malformed },
  }
}

function writeGroups(
  unread: UnreadCanvasContent,
  groups: readonly NodeGroup[],
  knownNodeIds: ReadonlySet<string>,
): unknown[] {
  const added = [...groups]
  const written = unread.groups.flatMap(({ raw, before, key }) => {
    const rawGroup = asSavedRecord(raw)
    if (!before) return [raw]
    const at = added.findIndex((group) => group.id === key)
    if (at < 0) {
      if (rawGroup && groupReferencesUnknown(rawGroup, unread.unknownNodeIds)) {
        return [unknownGroupRefsAsRecord(rawGroup, unread.unknownNodeIds)]
      }
      return []
    }
    const [group] = added.splice(at, 1)
    const merged = asSavedRecord(writeSavedItem(raw, group, (entry) => readKnownGroup(entry, knownNodeIds)))
    return [rawGroup && merged ? preserveGroupUnknownRefs(rawGroup, merged, unread.unknownNodeIds) : merged ?? group]
  })
  return [...written, ...added]
}

/** 写回项目文件里的画布。没有认不出的内容时零拷贝直通；有就按文件原样和行次序合并。 */
export function saveCanvas(
  snapshot: Omit<GenerationCanvasSnapshot, 'selectedNodeIds'>,
  unread: UnreadCanvasContent | null,
): Omit<GenerationCanvasSnapshot, 'selectedNodeIds'> {
  if (!unread) return snapshot
  const { file, unknownNodeIds } = unread
  const knownNodeIds = new Set([
    ...snapshot.nodes.map((node) => node.id),
    ...unread.nodes.flatMap((row) => row.key && !unknownNodeIds.has(row.key) ? [row.key] : []),
  ])
  const nodes = orMalformed(writeRows(unread.nodes, snapshot.nodes, readKnownNode, idOf), file.nodes)
  const edges = orMalformed(writeRows(unread.edges, snapshot.edges, readKnownEdge, idOf), file.edges)
  const groups = orMalformed(writeGroups(unread, snapshot.groups, knownNodeIds), file.groups)
  const includeTemplates = 'workflowTemplates' in file || Boolean(snapshot.workflowTemplates?.length)
  const nowTop: SavedRecord = {
    nodes,
    edges,
    groups,
    ...(includeTemplates ? { workflowTemplates: snapshot.workflowTemplates ?? [] } : {}),
  }
  const beforeTop = Object.fromEntries(
    ['nodes', 'edges', 'groups', 'workflowTemplates']
      .filter((key) => key in file)
      .map((key) => [key, file[key]]),
  )
  return patchSaved(file, beforeTop, nowTop) as Omit<GenerationCanvasSnapshot, 'selectedNodeIds'>
}
