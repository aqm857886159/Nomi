import type { BillingModelKind, ModelCatalogHealthDto } from '../workbench/api/modelCatalogApi'
import type { ModelOption, NodeKind } from './models'
import i18n from '../i18n'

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

export type ModelCatalogStatus = 'loading' | 'api_unreachable' | 'stale_kept' | 'catalog_empty' | 'kind_empty' | 'incomplete' | 'ready'

/**
 * 渲染层是否已被目录状态明确告知「当前没有可执行模型」（区别于仍在加载、或目录就绪但其他条件过滤为空）。
 */
export function isConfirmedEmptyCatalogStatus(status: ModelCatalogStatus | undefined): boolean {
  return (
    status === 'catalog_empty'
    || status === 'kind_empty'
    || status === 'api_unreachable'
    || status === 'incomplete'
  )
}

/**
 * 健康度是否已明确确认这个种类当前没有可执行的模型（区别于冷启动还没读到目录）。
 */
export function isCatalogKindConfirmedEmpty(
  health: ModelCatalogHealthDto | null,
  kind?: NodeKind,
): boolean {
  if (!health) return false
  if (health.counts.enabledModels === 0) return true
  if (health.issues.some((issue) => issue.code === 'catalog_empty' && issue.severity === 'error')) return true
  const catalogKind = resolveCatalogKind(kind)
  const kindSummary = health.byKind.find((item) => item.kind === catalogKind)
  if (kindSummary) {
    return kindSummary.enabledModels === 0 || kindSummary.executableModels === 0
  }
  return false
}

export function deriveModelCatalogStatus(input: {
  kind?: NodeKind
  options: readonly ModelOption[]
  health: ModelCatalogHealthDto | null
  error: Error | null
  healthError?: Error | null
  loading: boolean
}): { status: ModelCatalogStatus; message: string } {
  if (input.loading) {
    return { status: 'loading', message: i18n.t('runtime.modelCatalog.loading') }
  }
  if (input.error && input.options.length > 0) {
    // 这一次没读到，但上一份清单还在屏上：说清楚「仍是旧的」和原因，而不是装作一切正常。
    return {
      status: 'stale_kept',
      message: i18n.t('runtime.modelCatalog.staleKept', { message: input.error.message }),
    }
  }
  if (input.error) {
    return {
      status: 'api_unreachable',
      message: i18n.t('runtime.modelCatalog.loadFailedWithMessage', { message: input.error.message }),
    }
  }
  if (input.healthError) {
    return {
      status: 'api_unreachable',
      message: i18n.t('runtime.modelCatalog.healthFailed', { message: input.healthError.message }),
    }
  }
  const catalogKind = resolveCatalogKind(input.kind)
  const health = input.health
  if (health?.issues.some((issue) => issue.code === 'catalog_empty' && issue.severity === 'error')) {
    return { status: 'catalog_empty', message: i18n.t('runtime.modelCatalog.empty') }
  }
  const kindSummary = health?.byKind.find((item) => item.kind === catalogKind)
  if (kindSummary && kindSummary.enabledModels === 0) {
    const label = i18n.t(`runtime.modelCatalog.kind.${catalogKind}` as 'runtime.modelCatalog.kind.image')
    return { status: 'kind_empty', message: i18n.t('runtime.modelCatalog.noKind', { kind: label }) }
  }
  if (
    health?.issues.some(
      (issue) => issue.severity === 'error' && (issue.kind === catalogKind || typeof issue.kind === 'undefined'),
    )
  ) {
    return { status: 'incomplete', message: i18n.t('runtime.modelCatalog.incomplete') }
  }
  if (input.options.length === 0) {
    const label = i18n.t(`runtime.modelCatalog.kind.${catalogKind}` as 'runtime.modelCatalog.kind.image')
    return { status: 'kind_empty', message: i18n.t('runtime.modelCatalog.noKind', { kind: label }) }
  }
  return { status: 'ready', message: i18n.t('runtime.modelCatalog.ready') }
}
