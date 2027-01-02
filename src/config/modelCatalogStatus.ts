import type { BillingModelKind, ModelCatalogHealthDto } from '../workbench/api/modelCatalogApi'
import type { ModelOption, NodeKind } from './models'
import i18n from '../i18n'
import {
  toNonEmptyReadonlyArray,
  type CollectionRemoteState,
  type EmptyCatalogReason,
} from '../../electron/shared/contracts/remoteState'

export type { CollectionRemoteState, EmptyCatalogReason }

export function sameCollectionState(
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

export function resolveCatalogKind(kind?: NodeKind): BillingModelKind {
  if (kind === 'image' || kind === 'imageEdit') {
    return 'image'
  }
  if (kind === 'video') {
    return 'video'
  }
  if (kind === 'audio') {
    return 'audio'
  }
  // 3D 模型节点：其目录桶就是 'model3d'（catalog 按 kind 拉取时才拉得到已接入的 3D 模型，
  // 否则落回 'text' 桶 → 3D 节点的模型选择器永远空 → 生成路径断在选型）。
  if (kind === 'model3d') {
    return 'model3d'
  }
  return 'text'
}

export function normalizeCatalogLoadError(caught: unknown): Error {
  if (caught instanceof Error) {
    const message = caught.message.trim()
    if (caught instanceof TypeError || /failed to fetch|networkerror|load failed|fetch failed/i.test(message)) {
      return new Error(i18n.t('runtime.modelCatalog.desktopUnavailable'))
    }
    return caught
  }
  return new Error(i18n.t('runtime.modelCatalog.loadFailed'))
}

export type ModelCatalogStatus =
  | 'loading'
  | 'api_unreachable'
  | 'stale_kept'
  | 'catalog_empty'
  | 'kind_empty'
  | 'incomplete'
  | 'ready'

const BLOCKING_INCOMPLETE_ISSUE_CODES = new Set([
  'vendor_api_key_locked',
  'vendor_api_key_needs_resave',
  'model_mapping_missing',
])

/**
 * 渲染层是否已被主进程健康度明确确认为「当前确实没有可执行模型」。
 *
 * 严格区分「确认空」与「失败/不完整」：`api_unreachable`（IPC 不可达/抛错）与
 * `incomplete`（钥匙串锁住 / 凭据需重存 / 磁盘损坏只读）属于失败态，绝不归为确认空，
 * 避免生成位误把连接故障说成「你没有模型，去连接模型」（Proposal #8）。
 */
export function isConfirmedEmptyCatalogStatus(status: ModelCatalogStatus | undefined): boolean {
  return status === 'catalog_empty' || status === 'kind_empty'
}

/**
 * 主进程健康度是否报告了会掩盖已有配置的完整性问题（钥匙串锁定、密钥需重存、映射缺失、盘上只读）。
 * 这类情形用户可能已接好模型但暂时不可用，属于 `incomplete`（failed）而非 `confirmed_empty`。
 */
export function hasBlockingCatalogIncompleteIssue(
  health: ModelCatalogHealthDto | null,
  kind?: NodeKind,
): boolean {
  if (!health) return false
  if (health.readOnly) return true
  const catalogKind = resolveCatalogKind(kind)
  return health.issues.some(
    (issue) =>
      issue.severity === 'error'
      && BLOCKING_INCOMPLETE_ISSUE_CODES.has(issue.code)
      && (issue.kind === catalogKind || typeof issue.kind === 'undefined'),
  )
}

/**
 * 健康度是否已明确确认这个种类当前没有可执行的模型（区别于冷启动还没读到目录或锁钥/损坏态）。
 */
export function isCatalogKindConfirmedEmpty(
  health: ModelCatalogHealthDto | null,
  kind?: NodeKind,
): boolean {
  if (!health) return false
  if (hasBlockingCatalogIncompleteIssue(health, kind)) return false
  if (health.counts.enabledModels === 0) return true
  if (health.issues.some((issue) => issue.code === 'catalog_empty' && issue.severity === 'error')) return true
  const catalogKind = resolveCatalogKind(kind)
  const kindSummary = health.byKind.find((item) => item.kind === catalogKind)
  if (kindSummary) {
    return kindSummary.enabledModels === 0 || kindSummary.executableModels === 0
  }
  return false
}

export function deriveCatalogCollectionState(input: {
  kind?: NodeKind
  options: readonly ModelOption[]
  health: ModelCatalogHealthDto | null
  error: Error | null
  healthError?: Error | null
  loading: boolean
  hasBucketRows?: boolean
  revision?: number
}): {
  catalogState: CollectionRemoteState<ModelOption, Error, EmptyCatalogReason>
  status: ModelCatalogStatus
  message: string
} {
  const nonEmptyOptions = toNonEmptyReadonlyArray(input.options)
  const revision = input.revision ?? 0

  if (input.loading) {
    return {
      catalogState: nonEmptyOptions ? { status: 'loading', stale: nonEmptyOptions } : { status: 'loading' },
      status: 'loading',
      message: i18n.t('runtime.modelCatalog.loading'),
    }
  }
  if (input.error && nonEmptyOptions) {
    // 这一次没读到，但上一份清单还在屏上：说清楚「仍是旧的」和原因，而不是装作一切正常。
    return {
      catalogState: { status: 'failed', error: input.error, stale: nonEmptyOptions },
      status: 'stale_kept',
      message: i18n.t('runtime.modelCatalog.staleKept', { message: input.error.message }),
    }
  }
  if (input.error) {
    return {
      catalogState: { status: 'failed', error: input.error },
      status: 'api_unreachable',
      message: i18n.t('runtime.modelCatalog.loadFailedWithMessage', { message: input.error.message }),
    }
  }
  if (input.healthError) {
    const message = i18n.t('runtime.modelCatalog.healthFailed', { message: input.healthError.message })
    return {
      catalogState: nonEmptyOptions
        ? { status: 'failed', error: input.healthError, stale: nonEmptyOptions }
        : { status: 'failed', error: input.healthError },
      status: nonEmptyOptions ? 'stale_kept' : 'api_unreachable',
      message,
    }
  }
  if (nonEmptyOptions) {
    return {
      catalogState: { status: 'ready', items: nonEmptyOptions, revision },
      status: 'ready',
      message: i18n.t('runtime.modelCatalog.ready'),
    }
  }

  const catalogKind = resolveCatalogKind(input.kind)
  const health = input.health
  if (hasBlockingCatalogIncompleteIssue(health, input.kind)) {
    const message = i18n.t('runtime.modelCatalog.incomplete')
    return {
      catalogState: { status: 'failed', error: new Error(message) },
      status: 'incomplete',
      message,
    }
  }
  if (
    health?.counts.enabledModels === 0
    || health?.issues.some((issue) => issue.code === 'catalog_empty' && issue.severity === 'error')
  ) {
    return {
      catalogState: { status: 'confirmed_empty', reason: 'catalog_empty', revision },
      status: 'catalog_empty',
      message: i18n.t('runtime.modelCatalog.empty'),
    }
  }
  if (isCatalogKindConfirmedEmpty(health, input.kind) || input.hasBucketRows) {
    const label = i18n.t(`runtime.modelCatalog.kind.${catalogKind}` as 'runtime.modelCatalog.kind.image')
    return {
      catalogState: { status: 'confirmed_empty', reason: 'kind_empty', revision },
      status: 'kind_empty',
      message: i18n.t('runtime.modelCatalog.noKind', { kind: label }),
    }
  }

  // 健康度未确认空且桶内尚无原始行：不能伪造 confirmed_empty，保持 loading 诚实表达「未知/未到」。
  return {
    catalogState: { status: 'loading' },
    status: 'loading',
    message: i18n.t('runtime.modelCatalog.loading'),
  }
}

export function deriveModelCatalogStatus(input: {
  kind?: NodeKind
  options: readonly ModelOption[]
  health: ModelCatalogHealthDto | null
  error: Error | null
  healthError?: Error | null
  loading: boolean
  hasBucketRows?: boolean
  revision?: number
}): { status: ModelCatalogStatus; message: string } {
  const { status, message } = deriveCatalogCollectionState(input)
  return { status, message }
}
