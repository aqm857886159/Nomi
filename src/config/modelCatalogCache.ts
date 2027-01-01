import {
  annotateCatalogModelContextWindows, getWorkbenchAgentModelSnapshot, getWorkbenchModelCatalogHealth, getWorkbenchModelCatalogSnapshot,
  listWorkbenchModelCatalogMappings, listWorkbenchModelCatalogModels, listWorkbenchModelCatalogVendors,
  type BillingModelKind, type ModelCatalogHealthDto, type ModelCatalogModelDto,
  type ModelCatalogSnapshotDto, type ModelCatalogVendorDto, type ProfileKind,
} from '../workbench/api/modelCatalogApi'
import type { ModelOption, NodeKind } from './models'
import { toCatalogModelOptions, vendorNameMapFrom } from './modelOptionMappers'
import {
  deriveCatalogCollectionState, isCatalogKindConfirmedEmpty, normalizeCatalogLoadError, resolveCatalogKind,
  type CollectionRemoteState, type EmptyCatalogReason, type ModelCatalogStatus,
} from './modelCatalogStatus'
import { rowServesMode } from '../../electron/shared/modelPublication'
import type { AgentModelEntry } from '../../electron/shared/agentCapabilities/availableModels'
import { toNonEmptyReadonlyArray, type NonEmptyReadonlyArray, type RemoteState } from '../../electron/shared/contracts/remoteState'
import { getDesktopBridge } from '../desktop/bridge'

/** @internal 只给测试用 */
export const MODEL_REFRESH_EVENT = 'nomi-models-refresh'
export type ModelQueryMode = ProfileKind | 'any-published'
type RefreshDetail = 'openai' | 'anthropic' | 'all' | undefined

export type RendererCatalogSnapshot = Readonly<{
  revision: number
  vendors: readonly ModelCatalogVendorDto[]
  models: readonly ModelCatalogModelDto[]
  mappings: readonly unknown[] | undefined
  health: ModelCatalogHealthDto | null
  fullModelsLoaded: boolean
  vendorsLoaded: boolean
  loadedKinds: ReadonlySet<BillingModelKind>
  mappingsResolved: boolean
  seededOptions?: ReadonlyMap<string, readonly ModelOption[]>
}>

export type CatalogStoreState = RemoteState<RendererCatalogSnapshot, Error>

export type ProjectedModelOptionsState = Readonly<{
  options: ModelOption[]
  catalogState: CollectionRemoteState<ModelOption, Error, EmptyCatalogReason>
  error: Error | null
  healthError: Error | null
  loading: boolean
  health: ModelCatalogHealthDto | null
  status: ModelCatalogStatus
  statusMessage: string
}>

type ChannelMappingsSnapshot = Readonly<{ loaded: boolean; list: readonly unknown[] | undefined }>
const NOT_LOADED_MAPPINGS: ChannelMappingsSnapshot = Object.freeze({ loaded: false, list: undefined })
const EMPTY_OPTIONS: ModelOption[] = Object.freeze([]) as unknown as ModelOption[]
const ALL_CATALOG_KINDS: ReadonlySet<BillingModelKind> = new Set(['text', 'image', 'video', 'audio', 'model3d'])
const RESIDENT_CATALOG_KINDS: readonly NodeKind[] = ['image', 'video', 'audio', 'model3d', 'text']

function emptySnapshot(revision: number): RendererCatalogSnapshot {
  return Object.freeze({
    revision,
    vendors: Object.freeze([]),
    models: Object.freeze([]),
    mappings: undefined,
    health: null,
    fullModelsLoaded: false,
    vendorsLoaded: false,
    loadedKinds: new Set<BillingModelKind>(),
    mappingsResolved: false,
  })
}

const store = {
  state: { status: 'uninitialized' } as CatalogStoreState,
  generation: 0,
  lastAppliedMainRevision: 0,
  lastGoodSnapshot: null as RendererCatalogSnapshot | null,
  lastGoodOptionsByKey: new Map<string, NonEmptyReadonlyArray<ModelOption>>(),
  bucketErrors: new Map<BillingModelKind, Error>(),
  healthError: null as Error | null,
  agentModels: null as { revision: number; entries: readonly AgentModelEntry[] } | null,
  inFlightAgent: null as Promise<readonly AgentModelEntry[]> | null,
  inFlightFull: null as Promise<RendererCatalogSnapshot | null> | null,
  inFlightBuckets: new Map<BillingModelKind, Promise<readonly ModelCatalogModelDto[]>>(),
  inFlightVendors: null as Promise<readonly ModelCatalogVendorDto[]> | null,
  inFlightHealth: null as Promise<ModelCatalogHealthDto> | null,
  inFlightMappings: null as Promise<readonly unknown[] | undefined> | null,
  listeners: new Set<() => void>(),
  storeVersion: 0,
  computedOptionsByKey: new Map<string, ModelOption[]>(),
  projectedOptionsMemo: new Map<string, ProjectedModelOptionsState>(),
  lastProjectedByKey: new Map<string, ProjectedModelOptionsState>(),
  channelMappingsMemo: NOT_LOADED_MAPPINGS as ChannelMappingsSnapshot,
}

function activeSnapshot(): RendererCatalogSnapshot | null {
  if (store.state.status === 'ready') return store.state.data
  if (store.state.status === 'loading' || store.state.status === 'failed') return store.state.stale ?? null
  return null
}

function currentLiveSnapshot(): RendererCatalogSnapshot | null {
  return store.state.status === 'ready' ? store.state.data : null
}

function emit(): void {
  store.storeVersion += 1
  store.projectedOptionsMemo.clear()
  const live = currentLiveSnapshot()
  store.channelMappingsMemo = live?.mappingsResolved
    ? Object.freeze({ loaded: true, list: live.mappings })
    : NOT_LOADED_MAPPINGS
  for (const listener of [...store.listeners]) listener()
}

export function subscribeCatalogStore(listener: () => void): () => void {
  store.listeners.add(listener)
  return () => {
    store.listeners.delete(listener)
  }
}

export function getCatalogStoreState(): CatalogStoreState {
  return store.state
}

export function getCatalogStoreGeneration(): number {
  return store.generation
}

function defaultPublishedMode(kind?: NodeKind): ProfileKind {
  if (kind === 'imageEdit') return 'image_edit'
  if (kind === 'image') return 'text_to_image'
  if (kind === 'video') return 'text_to_video'
  if (kind === 'audio') return 'text_to_audio'
  if (kind === 'model3d') return 'text_to_3d'
  return 'chat'
}

function catalogOptionsKey(kind: NodeKind | undefined, requiredMode: ModelQueryMode) {
  const catalogKind = resolveCatalogKind(kind)
  return { catalogKind, cacheKey: `${catalogKind}:${requiredMode}` }
}

export function optionsFromRows(
  rows: readonly ModelCatalogModelDto[],
  vendors: readonly ModelCatalogVendorDto[],
  requiredMode: ModelQueryMode,
): ModelOption[] {
  const names = vendorNameMapFrom(vendors)
  const usableRows = rows.filter((row) => row.enabled && rowServesMode(row, requiredMode))
  return toCatalogModelOptions(usableRows).map((opt) => {
    const name = opt.vendor ? names.get(opt.vendor.toLowerCase()) : undefined
    return name ? { ...opt, vendorName: name } : opt
  })
}

function rememberNonEmptyOptions(cacheKey: string, options: readonly ModelOption[]): void {
  const nonEmpty = toNonEmptyReadonlyArray(options)
  if (nonEmpty) store.lastGoodOptionsByKey.set(cacheKey, nonEmpty)
}

function snapshotModelsForKind(
  snapshot: RendererCatalogSnapshot | null,
  catalogKind: BillingModelKind,
): readonly ModelCatalogModelDto[] {
  if (!snapshot) return []
  return snapshot.models.filter((row) => row.kind === catalogKind)
}

function getOrComputeOptions(
  rows: readonly ModelCatalogModelDto[],
  vendors: readonly ModelCatalogVendorDto[],
  requiredMode: ModelQueryMode,
  cacheKey: string,
): ModelOption[] {
  const existing = store.computedOptionsByKey.get(cacheKey)
  if (existing) return existing
  const computed = optionsFromRows(rows, vendors, requiredMode)
  store.computedOptionsByKey.set(cacheKey, computed)
  rememberNonEmptyOptions(cacheKey, computed)
  return computed
}

function invalidateComputedOptions(scope: 'all' | BillingModelKind | null): void {
  if (scope === null) return
  if (scope === 'all') {
    store.computedOptionsByKey.clear()
    return
  }
  const prefix = `${scope}:`
  for (const key of store.computedOptionsByKey.keys()) {
    if (key.startsWith(prefix)) store.computedOptionsByKey.delete(key)
  }
}

function commitReadySnapshot(
  next: RendererCatalogSnapshot,
  invalidatedScope: 'all' | BillingModelKind | null = 'all',
): RendererCatalogSnapshot {
  const frozen = Object.freeze(next)
  store.state = { status: 'ready', data: frozen, revision: frozen.revision }
  store.lastGoodSnapshot = frozen
  invalidateComputedOptions(invalidatedScope)
  if (frozen.fullModelsLoaded && invalidatedScope === 'all') {
    // A complete catalog can confirm that a previously populated picker is now empty.
    // A later read failure must not bring back options excluded by that snapshot.
    for (const cacheKey of store.lastGoodOptionsByKey.keys()) {
      const [catalogKind, mode] = cacheKey.split(':') as [BillingModelKind, ModelQueryMode]
      const rows = snapshotModelsForKind(frozen, catalogKind)
      if (getOrComputeOptions(rows, frozen.vendors, mode, cacheKey).length === 0) {
        store.lastGoodOptionsByKey.delete(cacheKey)
      }
    }
  }
  if (frozen.vendors.length > 0 && frozen.models.length > 0) {
    for (const kind of RESIDENT_CATALOG_KINDS) {
      const mode = defaultPublishedMode(kind)
      const { catalogKind, cacheKey } = catalogOptionsKey(kind, mode)
      const bucketRows = snapshotModelsForKind(frozen, catalogKind)
      if (bucketRows.length > 0) getOrComputeOptions(bucketRows, frozen.vendors, mode, cacheKey)
    }
  }
  emit()
  return frozen
}

function mergePartialIntoSnapshot(
  patch: Partial<RendererCatalogSnapshot> & {
    mergeBucket?: { kind: BillingModelKind; rows: readonly ModelCatalogModelDto[] }
  },
): RendererCatalogSnapshot {
  const live = currentLiveSnapshot()
  const base = live ?? emptySnapshot(store.lastAppliedMainRevision || store.generation + 1)
  let models = patch.models ?? base.models
  let loadedKinds = patch.loadedKinds ?? base.loadedKinds
  let bucketChanged = false
  if (patch.mergeBucket) {
    const { kind, rows } = patch.mergeBucket
    const existing = snapshotModelsForKind(base, kind)
    const emptyUnchanged = existing.length === 0 && rows.length === 0
    if (!emptyUnchanged) {
      models = Object.freeze([...base.models.filter((row) => row.kind !== kind), ...rows])
      bucketChanged = true
    }
    if (!base.loadedKinds.has(kind)) {
      const nextKinds = new Set(base.loadedKinds)
      nextKinds.add(kind)
      loadedKinds = nextKinds
      bucketChanged = true
    }
  }
  const hasOtherPatch = patch.revision !== undefined
    || patch.vendors !== undefined
    || patch.models !== undefined
    || patch.mappings !== undefined
    || patch.health !== undefined
    || patch.fullModelsLoaded !== undefined
    || patch.vendorsLoaded !== undefined
    || patch.loadedKinds !== undefined
    || patch.mappingsResolved !== undefined
    || patch.seededOptions !== undefined
  if (live && patch.mergeBucket && !bucketChanged && !hasOtherPatch) {
    return live
  }
  const next: RendererCatalogSnapshot = {
    revision: patch.revision ?? Math.max(base.revision, store.lastAppliedMainRevision, 1),
    vendors: patch.vendors ?? base.vendors,
    models,
    mappings: patch.mappings !== undefined ? patch.mappings : base.mappings,
    health: patch.health !== undefined ? patch.health : base.health,
    fullModelsLoaded: patch.fullModelsLoaded ?? base.fullModelsLoaded,
    vendorsLoaded: patch.vendorsLoaded ?? base.vendorsLoaded,
    loadedKinds,
    mappingsResolved: patch.mappingsResolved ?? base.mappingsResolved,
    ...(patch.seededOptions !== undefined
      ? { seededOptions: patch.seededOptions }
      : base.seededOptions !== undefined
        ? { seededOptions: base.seededOptions }
        : {}),
  }
  const invalidatedScope: 'all' | BillingModelKind | null =
    patch.vendors !== undefined || patch.models !== undefined || patch.seededOptions !== undefined
      ? 'all'
      : patch.mergeBucket
        ? patch.mergeBucket.kind
        : null
  return commitReadySnapshot(next, invalidatedScope)
}

function normalizeSnapshotPayload(raw: unknown): RendererCatalogSnapshot | null {
  if (!raw || typeof raw !== 'object') return null
  const candidate = raw as Partial<ModelCatalogSnapshotDto>
  if (typeof candidate.revision !== 'number' || !Number.isFinite(candidate.revision)) return null
  if (!Array.isArray(candidate.vendors) || !Array.isArray(candidate.models)) return null
  return Object.freeze({
    revision: candidate.revision,
    vendors: Object.freeze([...candidate.vendors]),
    models: Object.freeze(annotateCatalogModelContextWindows(candidate.models)),
    mappings: Array.isArray(candidate.mappings) ? Object.freeze([...candidate.mappings]) : undefined,
    health: candidate.health ?? null,
    fullModelsLoaded: true,
    vendorsLoaded: true,
    loadedKinds: ALL_CATALOG_KINDS,
    mappingsResolved: true,
  })
}

/** 只在助手读模型时同步主进程版本。同一轮共享请求，目录更新之前的应答不能覆盖新结果。 */
export function preloadAgentModels(): Promise<readonly AgentModelEntry[]> {
  if (store.inFlightAgent) return store.inFlightAgent
  const request: Promise<readonly AgentModelEntry[]> = getWorkbenchAgentModelSnapshot(store.agentModels?.revision)
    .then((snapshot) => {
      if (store.inFlightAgent !== request) return store.inFlightAgent ?? store.agentModels?.entries ?? preloadAgentModels()
      if (snapshot.entries) store.agentModels = { revision: snapshot.revision, entries: snapshot.entries }
      if (store.agentModels?.revision !== snapshot.revision) throw new Error('Missing agent catalog snapshot')
      return store.agentModels.entries
    })
    .finally(() => {
      if (store.inFlightAgent === request) store.inFlightAgent = null
    })
  store.inFlightAgent = request
  return request
}

function clearInFlightAndErrors(): void {
  store.agentModels = null
  store.inFlightAgent = null
  store.bucketErrors.clear()
  store.healthError = null
  store.inFlightFull = null
  store.inFlightBuckets.clear()
  store.inFlightVendors = null
  store.inFlightHealth = null
  store.inFlightMappings = null
}

/**
 * Apply a sanitized, revisioned snapshot pushed from main (`commitCatalogChange`).
 * Out-of-order packets with `revision <= lastAppliedMainRevision` are discarded without invalidating.
 */
export function applyPushedCatalogSnapshot(raw: unknown): 'applied' | 'stale_ignored' | 'invalid_payload' {
  const snapshot = normalizeSnapshotPayload(raw)
  if (!snapshot) return 'invalid_payload'
  if (snapshot.revision <= store.lastAppliedMainRevision) return 'stale_ignored'
  store.generation += 1
  store.lastAppliedMainRevision = snapshot.revision
  clearInFlightAndErrors()
  commitReadySnapshot(snapshot)
  return 'applied'
}

function invalidateForRefresh(): void {
  store.generation += 1
  store.computedOptionsByKey.clear()
  clearInFlightAndErrors()
  store.state = { status: 'uninitialized' }
}

export function notifyModelOptionsRefresh(_detail?: RefreshDetail): void {
  invalidateForRefresh()
  emit()
}

/** Complete test reset (clears revision watermark and lastGood cache while advancing generation). @internal 只给测试用 */
export function resetCatalogStoreForTests(): void {
  store.generation += 1
  store.lastAppliedMainRevision = 0
  store.lastGoodSnapshot = null
  store.lastGoodOptionsByKey.clear()
  store.computedOptionsByKey.clear()
  store.lastProjectedByKey.clear()
  clearInFlightAndErrors()
  store.state = { status: 'uninitialized' }
  emit()
}

/** @internal 只给测试用 */
export function keepUsableModelRows<T extends { availability?: { usable: boolean } }>(
  rows: readonly T[],
): T[] {
  return rows.filter((row) => row.availability?.usable === true)
}

export function peekVendorDisplayName(vendorKey: string): string | undefined {
  const snap = activeSnapshot()
  if (!snap) return undefined
  return vendorNameMapFrom(snap.vendors).get(vendorKey.trim().toLowerCase())
}

/** 已选的模型只认原来的供应商和型号。删了这一家，调用方才会继续查原名。 */
export function peekExactCatalogRowLabel(vendorKey: string, modelKey: string): string | undefined {
  const vendor = vendorKey?.trim()
  const key = modelKey.trim()
  if (!vendor || !key) return undefined
  return activeSnapshot()?.models.find(row => row.vendorKey === vendor && row.modelKey === key)?.labelZh?.trim() || undefined
}

/** 这一家的这个型号现在是不是被名单停住（主进程算好的可用性，渲染层不重算）。 */
export function isCatalogRowPaused(vendorKey: string, modelKey: string): boolean {
  const vendor = vendorKey.trim()
  const key = modelKey.trim()
  const availability = activeSnapshot()?.models.find(row => row.vendorKey === vendor && row.modelKey === key)?.availability
  return availability !== undefined && !availability.usable && availability.reason === 'model_paused'
}

/** 旧稿只有型号时显示目录中的名称。此查询不确定供应商，不能用来选择或发送任务。 */
export function peekCatalogLabelByModelOnly(vendorKey: null | undefined | '', modelKey: string): string | undefined {
  const key = modelKey.trim()
  if (vendorKey || !key) return undefined
  return activeSnapshot()?.models.find(row => row.modelKey === key)?.labelZh?.trim() || undefined
}

export function peekChannelMappings(): ChannelMappingsSnapshot {
  return store.channelMappingsMemo
}

function hasNativeSnapshotBridge(): boolean {
  return typeof getDesktopBridge()?.modelCatalog?.snapshot === 'function'
}

export async function hydrateModelCatalog(
  options: { force?: boolean } = {},
): Promise<RendererCatalogSnapshot | null> {
  const live = currentLiveSnapshot()
  if (!options.force && live?.fullModelsLoaded && live.mappingsResolved) {
    return live
  }
  if (!options.force && store.inFlightFull) return store.inFlightFull

  const generation = store.generation
  if (store.state.status === 'uninitialized' || (options.force && store.state.status !== 'ready')) {
    store.state = store.lastGoodSnapshot
      ? { status: 'loading', stale: store.lastGoodSnapshot }
      : { status: 'loading' }
    emit()
  }

  let currentPromise: Promise<RendererCatalogSnapshot | null> | null = null
  const promise = (async (): Promise<RendererCatalogSnapshot | null> => {
    try {
      if (hasNativeSnapshotBridge()) {
        const dto = await getWorkbenchModelCatalogSnapshot()
        if (generation !== store.generation) return currentLiveSnapshot()
        if (dto) {
          if (dto.revision < store.lastAppliedMainRevision) return currentLiveSnapshot()
          store.lastAppliedMainRevision = Math.max(store.lastAppliedMainRevision, dto.revision)
          store.bucketErrors.clear()
          store.healthError = null
          const normalized = normalizeSnapshotPayload(dto)
          if (normalized) return commitReadySnapshot(normalized)
        }
      }

      let healthFailure: Error | null = null
      const [models, vendors, mappingsResult, health] = await Promise.all([
        listWorkbenchModelCatalogModels(),
        listWorkbenchModelCatalogVendors(),
        listWorkbenchModelCatalogMappings().catch((error: unknown) => {
          void error
          return undefined
        }),
        getWorkbenchModelCatalogHealth().catch((caught: unknown) => {
          healthFailure = normalizeCatalogLoadError(caught)
          return currentLiveSnapshot()?.health ?? null
        }),
      ])
      if (generation !== store.generation) return currentLiveSnapshot()

      store.bucketErrors.clear()
      store.healthError = healthFailure
      return mergePartialIntoSnapshot({
        revision: Math.max(store.lastAppliedMainRevision + 1, store.generation + 1),
        vendors: Object.freeze(Array.isArray(vendors) ? vendors : []),
        models: Object.freeze(Array.isArray(models) ? models : []),
        mappings: mappingsResult,
        health,
        fullModelsLoaded: true,
        vendorsLoaded: true,
        loadedKinds: ALL_CATALOG_KINDS,
        mappingsResolved: true,
      })
    } catch (caught: unknown) {
      if (generation !== store.generation) return currentLiveSnapshot()
      const error = normalizeCatalogLoadError(caught)
      store.state = store.lastGoodSnapshot
        ? { status: 'failed', error, stale: store.lastGoodSnapshot }
        : { status: 'failed', error }
      emit()
      return null
    } finally {
      if (store.inFlightFull === currentPromise) store.inFlightFull = null
    }
  })()

  currentPromise = promise
  store.inFlightFull = promise
  return promise
}

async function fetchVendorRows(): Promise<readonly ModelCatalogVendorDto[]> {
  const live = currentLiveSnapshot()
  if (live && live.vendors.length > 0) return live.vendors
  if (store.inFlightVendors) return store.inFlightVendors
  const generation = store.generation
  const promise = (async () => {
    try {
      const vendors = await listWorkbenchModelCatalogVendors()
      const list = Object.freeze(Array.isArray(vendors) ? vendors : [])
      if (generation === store.generation && (list.length > 0 || !currentLiveSnapshot()?.vendorsLoaded)) {
        mergePartialIntoSnapshot({ vendors: list, vendorsLoaded: true })
      }
      return list
    } finally {
      if (generation === store.generation) store.inFlightVendors = null
    }
  })()
  store.inFlightVendors = promise
  return promise
}

export async function getCatalogHealth(
  { force = false }: { force?: boolean } = {},
): Promise<ModelCatalogHealthDto> {
  const live = currentLiveSnapshot()
  if (!force && live?.health) return live.health
  if (!force && store.inFlightHealth) return store.inFlightHealth
  const generation = store.generation
  let currentPromise: Promise<ModelCatalogHealthDto> | null = null
  const promise = (async () => {
    try {
      const health = await getWorkbenchModelCatalogHealth()
      if (generation !== store.generation) return health
      store.healthError = null
      mergePartialIntoSnapshot({ health })
      return health
    } catch (caught: unknown) {
      const normalized = normalizeCatalogLoadError(caught)
      if (generation === store.generation) {
        store.healthError = normalized
        emit()
      }
      throw normalized
    } finally {
      if (generation === store.generation && currentPromise && store.inFlightHealth === currentPromise) {
        store.inFlightHealth = null
      }
    }
  })()
  currentPromise = promise
  store.inFlightHealth = promise
  return promise
}

export function loadChannelMappings(): Promise<readonly unknown[] | undefined> {
  const live = currentLiveSnapshot()
  if (live?.mappingsResolved) return Promise.resolve(live.mappings)
  if (store.inFlightMappings) return store.inFlightMappings
  const generation = store.generation
  let threw = false
  let currentPromise: Promise<readonly unknown[] | undefined> | null = null
  const promise: Promise<readonly unknown[] | undefined> = listWorkbenchModelCatalogMappings()
    .catch((error: unknown) => {
      void error
      threw = true
      return undefined
    })
    .then((list) => {
      if (store.inFlightMappings !== currentPromise || generation !== store.generation) return list
      store.inFlightMappings = null
      if (threw) return undefined
      mergePartialIntoSnapshot({ mappings: list, mappingsResolved: true })
      return list
    })
  currentPromise = promise
  store.inFlightMappings = promise
  return promise
}

async function loadBucketRows(catalogKind: BillingModelKind): Promise<readonly ModelCatalogModelDto[]> {
  const live = currentLiveSnapshot()
  if (live) {
    const existing = snapshotModelsForKind(live, catalogKind)
    if (existing.length > 0) return existing
    if (live.fullModelsLoaded) return existing
  }
  const inflight = store.inFlightBuckets.get(catalogKind)
  if (inflight) return inflight
  const generation = store.generation
  const promise = (async () => {
    try {
      const rows = await listWorkbenchModelCatalogModels({ kind: catalogKind, enabled: true })
      const list = Object.freeze(Array.isArray(rows) ? rows : [])
      if (generation === store.generation) {
        const clearedError = store.bucketErrors.delete(catalogKind)
        const prev = currentLiveSnapshot()
        const next = mergePartialIntoSnapshot({ mergeBucket: { kind: catalogKind, rows: list } })
        if (clearedError && next === prev) emit()
      }
      return list
    } catch (caught: unknown) {
      const normalized = normalizeCatalogLoadError(caught)
      if (generation === store.generation) {
        store.bucketErrors.set(catalogKind, normalized)
        emit()
      }
      throw normalized
    } finally {
      if (generation === store.generation) store.inFlightBuckets.delete(catalogKind)
    }
  })()
  store.inFlightBuckets.set(catalogKind, promise)
  return promise
}

export async function preloadModelOptions(
  kind?: NodeKind,
  requiredMode: ModelQueryMode = defaultPublishedMode(kind),
): Promise<ModelOption[]> {
  const { catalogKind, cacheKey } = catalogOptionsKey(kind, requiredMode)
  const live = currentLiveSnapshot()
  const seeded = live?.seededOptions?.get(cacheKey)
  if (seeded) return [...seeded]

  if (hasNativeSnapshotBridge()) {
    const snap = await hydrateModelCatalog()
    if (!snap) {
      if (store.state.status === 'failed') throw store.state.error
      return []
    }
    return getOrComputeOptions(snapshotModelsForKind(snap, catalogKind), snap.vendors, requiredMode, cacheKey)
  }

  const generation = store.generation
  try {
    const rows = await loadBucketRows(catalogKind)
    const vendors = await fetchVendorRows()
    const computed = generation === store.generation
      ? getOrComputeOptions(rows, vendors, requiredMode, cacheKey)
      : optionsFromRows(rows, vendors, requiredMode)
    if (generation === store.generation && store.bucketErrors.delete(catalogKind)) {
      emit()
    }
    return computed
  } catch (caught: unknown) {
    const normalized = normalizeCatalogLoadError(caught)
    if (generation === store.generation) {
      store.bucketErrors.set(catalogKind, normalized)
      emit()
    }
    throw normalized
  }
}

export async function hydrateModelCatalogBucket(
  kind?: NodeKind,
  requiredMode: ModelQueryMode = defaultPublishedMode(kind),
): Promise<void> {
  const { catalogKind, cacheKey } = catalogOptionsKey(kind, requiredMode)
  const live = currentLiveSnapshot()
  if (live?.seededOptions?.has(cacheKey)) return

  if (hasNativeSnapshotBridge()) {
    await hydrateModelCatalog()
    return
  }

  const bucketLoaded = Boolean(live && (live.fullModelsLoaded || live.loadedKinds.has(catalogKind)))
  const healthLoaded = Boolean(live?.health)
  const hasBucketError = store.bucketErrors.has(catalogKind)
  if (bucketLoaded && healthLoaded && live?.vendorsLoaded) return
  if (hasBucketError && (healthLoaded || store.healthError)) return

  if (store.state.status === 'uninitialized') {
    store.state = store.lastGoodSnapshot
      ? { status: 'loading', stale: store.lastGoodSnapshot }
      : { status: 'loading' }
    emit()
  }

  await Promise.allSettled([
    preloadModelOptions(kind, requiredMode),
    getCatalogHealth(),
  ])
}

export async function warmModelCatalog(): Promise<void> {
  if (hasNativeSnapshotBridge()) {
    await hydrateModelCatalog()
    return
  }
  await Promise.allSettled([
    getCatalogHealth(),
    fetchVendorRows(),
    loadChannelMappings(),
    ...RESIDENT_CATALOG_KINDS.map((kind) => loadBucketRows(resolveCatalogKind(kind))),
  ])
  emit()
}

export function seedModelCatalogForTests(
  health: ModelCatalogHealthDto,
  entries: readonly { kind: NodeKind; requiredMode: ModelQueryMode; options: readonly ModelOption[] }[],
  rows?: readonly ModelCatalogModelDto[],
): void {
  const existing = currentLiveSnapshot()?.seededOptions
  const seededOptions = new Map<string, readonly ModelOption[]>(existing ?? [])
  for (const entry of entries) {
    const cacheKey = `${resolveCatalogKind(entry.kind)}:${entry.requiredMode}`
    const copied = [...entry.options]
    seededOptions.set(cacheKey, copied)
    rememberNonEmptyOptions(cacheKey, copied)
  }
  store.bucketErrors.clear()
  store.healthError = null
  mergePartialIntoSnapshot({
    revision: Math.max(store.lastAppliedMainRevision, 1),
    health,
    seededOptions,
    ...(rows ? { models: Object.freeze([...rows]) } : {}),
  })
}

export function peekCatalogModelOptions(
  kind?: NodeKind,
  requiredMode?: ModelQueryMode,
): ModelOption[] | null {
  const mode = requiredMode ?? defaultPublishedMode(kind)
  const { catalogKind, cacheKey } = catalogOptionsKey(kind, mode)
  const live = currentLiveSnapshot()
  if (!live) return null
  const seeded = live.seededOptions?.get(cacheKey)
  if (seeded) return [...seeded]

  const rows = snapshotModelsForKind(live, catalogKind)
  if (rows.length > 0 && live.vendors.length > 0) {
    return getOrComputeOptions(rows, live.vendors, mode, cacheKey)
  }
  if (live.loadedKinds.has(catalogKind) && isCatalogKindConfirmedEmpty(live.health, kind)) {
    return []
  }
  return null
}

/** @internal 只给测试用 */
export function peekLastGoodModelOptions(
  kind?: NodeKind,
  requiredMode?: ModelQueryMode,
): ModelOption[] | null {
  const mode = requiredMode ?? defaultPublishedMode(kind)
  const { cacheKey } = catalogOptionsKey(kind, mode)
  const kept = store.lastGoodOptionsByKey.get(cacheKey)
  return (kept as ModelOption[] | undefined) ?? null
}

function sameCollectionState(
  a: CollectionRemoteState<ModelOption, Error, EmptyCatalogReason>,
  b: CollectionRemoteState<ModelOption, Error, EmptyCatalogReason>,
): boolean {
  if (a === b) return true
  if (a.status !== b.status) return false
  switch (a.status) {
    case 'uninitialized': return true
    case 'loading': return a.stale === (b as typeof a).stale
    case 'ready': return a.items === (b as typeof a).items && a.revision === (b as typeof a).revision
    case 'confirmed_empty': return a.reason === (b as typeof a).reason && a.revision === (b as typeof a).revision
    case 'failed': return a.error === (b as typeof a).error && a.stale === (b as typeof a).stale
  }
}

export function selectModelOptionsState(
  kind?: NodeKind,
  requiredMode?: ModelQueryMode,
): ProjectedModelOptionsState {
  const mode = requiredMode ?? defaultPublishedMode(kind)
  const { catalogKind, cacheKey } = catalogOptionsKey(kind, mode)
  const memoized = store.projectedOptionsMemo.get(cacheKey)
  if (memoized) return memoized

  const live = currentLiveSnapshot()
  const seeded = live?.seededOptions?.get(cacheKey)
  const globalError = store.state.status === 'failed' ? store.state.error : null
  const bucketError = store.bucketErrors.get(catalogKind) ?? null
  const error = bucketError ?? globalError
  const healthError = store.healthError
  const health = live?.health ?? null

  let options: ModelOption[] = EMPTY_OPTIONS
  let hasBucketRows = false
  if (seeded) {
    options = seeded as ModelOption[]
    hasBucketRows = options.length > 0
  } else if (live) {
    const rows = snapshotModelsForKind(live, catalogKind)
    hasBucketRows = rows.length > 0
    if (rows.length > 0) {
      options = getOrComputeOptions(rows, live.vendors, mode, cacheKey)
    }
  }

  if (options.length === 0 && (error || healthError)) {
    const stale = store.lastGoodOptionsByKey.get(cacheKey)
    if (stale) options = stale as unknown as ModelOption[]
  }

  const bucketSettled = Boolean(seeded)
    || Boolean(live && (live.fullModelsLoaded || live.loadedKinds.has(catalogKind)))
  const hasAnyError = Boolean(error || healthError)
  const loading = !hasAnyError && (
    store.state.status === 'uninitialized'
    || store.state.status === 'loading'
    || !bucketSettled
    || (options.length === 0 && !hasBucketRows && !health)
  )

  const derived = deriveCatalogCollectionState({
    kind,
    options,
    health,
    error,
    healthError,
    loading,
    hasBucketRows,
    revision: live?.revision ?? 0,
  })

  const prev = store.lastProjectedByKey.get(cacheKey)
  const nextLoading = derived.status === 'loading'
  if (
    prev
    && prev.options === options
    && prev.error === error
    && prev.healthError === healthError
    && prev.loading === nextLoading
    && prev.health === health
    && prev.status === derived.status
    && prev.statusMessage === derived.message
    && sameCollectionState(prev.catalogState, derived.catalogState)
  ) {
    store.projectedOptionsMemo.set(cacheKey, prev)
    return prev
  }

  const result: ProjectedModelOptionsState = Object.freeze({
    options,
    catalogState: derived.catalogState,
    error,
    healthError,
    loading: nextLoading,
    health,
    status: derived.status,
    statusMessage: derived.message,
  })
  store.lastProjectedByKey.set(cacheKey, result)
  store.projectedOptionsMemo.set(cacheKey, result)
  return result
}

export async function readCatalogModelByIdentity(
  vendorKey: string,
  modelKey: string,
  options: { force?: boolean } = {},
): Promise<ModelCatalogModelDto | null> {
  const snap = await hydrateModelCatalog(options)
  const source = snap ?? activeSnapshot()
  if (!source) return null
  return source.models.find((row) => row.vendorKey === vendorKey && row.modelKey === modelKey) ?? null
}
