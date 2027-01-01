import type { AutomationPolicy, ProductionJob } from './productionRunTypes'

type ProductionPolicyProviderModel = {
  provider: string
  model: string
}

export type ProductionPolicyReadiness = {
  ready: boolean
  issueCount: number
  requiredProviderModels: ProductionPolicyProviderModel[]
  missingProviders: string[]
  missingModels: string[]
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)]
}

export function evaluateProductionPolicyReadiness(
  policy: Pick<AutomationPolicy, 'allowedProviders' | 'allowedModels'>,
  jobs: readonly Pick<ProductionJob, 'provider' | 'model'>[],
): ProductionPolicyReadiness {
  const requiredProviderModels = jobs
    .map((job) => ({ provider: job.provider.trim(), model: job.model.trim() }))
    .filter((item) => item.provider && item.model)
    .filter((item, index, values) => values.findIndex((candidate) =>
      candidate.provider === item.provider && candidate.model === item.model) === index)
  const requiredProviders = unique(requiredProviderModels.map((item) => item.provider))
  const requiredModels = unique(requiredProviderModels.map((item) => item.model))
  const missingProviders = requiredProviders.filter((provider) => !policy.allowedProviders.includes(provider))
  const missingModels = requiredModels.filter((model) => !policy.allowedModels.includes(model))
  const issueCount = missingProviders.length + missingModels.length

  return {
    ready: issueCount === 0,
    issueCount,
    requiredProviderModels,
    missingProviders,
    missingModels,
  }
}

/**
 * 名单有两种，读出来是两件事：应用自己的 Run，名单就是这台机器接好的全部（`connectedModelScope`），不在里面 = 没接；
 * 带生成计划的草稿，名单是起草时那几个候选，不在里面 = 这份计划没批过它，它多半早就接好了。
 */
type ProductionPolicyScope = 'connected' | 'plan'

/** 这份计划没批过的那几个（哪个模型、哪一家）。 */
function outsidePlan(readiness: ProductionPolicyReadiness): ProductionPolicyProviderModel[] {
  return readiness.requiredProviderModels.filter(({ provider, model }) =>
    readiness.missingProviders.includes(provider) || readiness.missingModels.includes(model))
}

export class ProductionPolicyIncompleteError extends Error {
  readonly readiness: ProductionPolicyReadiness
  readonly scope: ProductionPolicyScope
  readonly outside: readonly ProductionPolicyProviderModel[]

  constructor(readiness: ProductionPolicyReadiness, scope: ProductionPolicyScope) {
    const outside = outsidePlan(readiness)
    const issues = scope === 'plan'
      ? [`这份计划没有批过「${outside.map(({ provider, model }) => `${model}（${provider}）`).join('、')}」，要用它请另起一份并重新确认`]
      : [
          ...(readiness.missingProviders.length
            ? [`供应商「${readiness.missingProviders.join('、')}」未接入`]
            : []),
          ...(readiness.missingModels.length
            ? [`模型「${readiness.missingModels.join('、')}」未接入或不可用`]
            : []),
        ]
    super(`制作合同暂不能批准：${issues.join('；')}`)
    this.name = 'ProductionPolicyIncompleteError'
    this.readiness = readiness
    this.scope = scope
    this.outside = outside
  }
}

export function assertProductionPolicyReady(
  run: Readonly<{ policy: Pick<AutomationPolicy, 'allowedProviders' | 'allowedModels'>; generationPlan?: unknown }>,
  jobs: readonly Pick<ProductionJob, 'provider' | 'model'>[],
): void {
  const readiness = evaluateProductionPolicyReadiness(run.policy, jobs)
  if (!readiness.ready) throw new ProductionPolicyIncompleteError(readiness, run.generationPlan ? 'plan' : 'connected')
}
