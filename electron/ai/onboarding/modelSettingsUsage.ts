import { createRequire } from 'node:module'
import { normalizeApimartCanonicalModelId } from '../../catalog/apimartModelIds'
import { readCatalog } from '../../catalog/catalogStore'
import priceSnapshotJson from '../../catalog/priceSnapshot.json'
import { parsePriceSnapshot } from '../../catalog/priceSnapshotShape'
import { streamProjectEvents } from '../../events/eventLogRepository'
import type { NomiEvent } from '../../events/types'
import { isJsonRecord } from '../../jsonUtils'
import { getWorkspaceRepositoryDeps } from '../../runtimePaths'
import { builtinVendorKeyOfKey } from '../../shared/builtinVendorIdentity'
import type {
  ModelChatUsagePeriods, ModelUnitPrice, ModelUsagePeriod, ModelUsagePeriods, ModelUsageRow, ProjectChatUsagePeriods,
} from '../../shared/contracts/modelSettingsAccount'
import type { SnapshotPricePreview, VendorPriceQuery } from '../../shared/contracts/vendorPricePreview'
import { connectionWireModel } from '../../shared/modelArchetypes/wireModelIdentity'
import { listRegisteredProjectIds } from '../../workspace/workspaceRegistry'
import { resolveWorkspaceProjectDir } from '../../workspace/workspaceRepository'

const CALL_TYPES = new Set(['vendor.call.requested', 'vendor.call.completed'])
const DAY = 86_400_000
const PERIODS: readonly ModelUsagePeriod[] = ['today', 7, 30]
const snapshotFile = parsePriceSnapshot(priceSnapshotJson)
/** Board M1-usage reference rows. Each key must be a built-in APIMart catalog row (modelSettingsUsage.test.ts). */
export const UNIT_PRICE_MODEL_KEYS = ['gpt-image-2.6-flare', 'gpt-image-2', 'gemini-nano-banana-2.1', 'doubao-seedance-2.5'] as const

type UsageAcc = { modelKey: string; runs: number; credits: number | null; unknownRuns: number; failedChargedRuns: number }

function creditsPerUsdRate(vendor: string): number | null {
  const builtinKey = builtinVendorKeyOfKey(vendor)
  const rate = builtinKey ? snapshotFile.vendors[builtinKey]?.creditsPerUsd?.rate : undefined
  return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : null
}

function actualCreditsOf(cost: unknown, vendor: string): number | null {
  if (!isJsonRecord(cost) || typeof cost.amount !== 'number' || !Number.isFinite(cost.amount) || cost.amount < 0) return null
  if (cost.unit === 'credits') return cost.amount
  if (cost.unit === 'usd') {
    const rate = creditsPerUsdRate(vendor)
    return rate !== null ? cost.amount * rate : null
  }
  return null
}

export function summarizeModelChatUsage(vendor: string, items: Iterable<ProjectChatUsagePeriods>): ModelChatUsagePeriods {
  const rate = creditsPerUsdRate(vendor)
  const unit: 'credits' | 'usd' = rate !== null ? 'credits' : 'usd'
  const list = Array.isArray(items) ? items : [...items]
  const out: ModelChatUsagePeriods = {}
  for (const period of PERIODS) {
    let messages = 0
    let unknownMessages = 0
    let knownUsd = 0
    let hasKnown = false
    let incomplete = false
    for (const item of list) {
      const bucket = item[period]
      messages += bucket.messages
      unknownMessages += bucket.unknownMessages
      if (bucket.estimatedUsd !== null) {
        knownUsd += bucket.estimatedUsd
        hasKnown = true
      }
      if (bucket.incomplete) incomplete = true
    }
    if (messages === 0 && !hasKnown && unknownMessages === 0 && !incomplete) continue
    const estimatedUsd = hasKnown ? knownUsd : null
    const estimatedCredits = estimatedUsd !== null && rate !== null ? estimatedUsd * rate : null
    out[period] = {
      messages,
      estimatedUsd,
      estimatedCredits,
      unit,
      ...(unknownMessages > 0 ? { unknownMessages } : {}),
      ...(incomplete ? { incomplete: true } : {}),
    }
  }
  return out
}

export async function summarizeModelUsage(
  vendor: string,
  projects: Iterable<AsyncIterable<NomiEvent> | Iterable<NomiEvent>>,
  now = Date.now(),
): Promise<ModelUsagePeriods> {
  const windows: Record<ModelUsagePeriod, Map<string, UsageAcc>> = { today: new Map(), 7: new Map(), 30: new Map() }
  const midnight = new Date(now).setHours(0, 0, 0, 0)
  const within: Record<ModelUsagePeriod, (age: number) => boolean> = {
    today: age => now - age >= midnight, 7: age => age <= 7 * DAY, 30: age => age <= 30 * DAY,
  }
  for (const events of projects) {
    const pending = new Map<string, string>()
    for await (const { type, ts, payload } of events) {
      const id = payload.runId
      if (typeof id !== 'string') continue
      if (type === 'vendor.call.requested') {
        const recipe = payload.recipe
        if (isJsonRecord(recipe) && recipe.vendorKey === vendor && typeof recipe.modelKey === 'string') pending.set(id, recipe.modelKey)
      } else if (type === 'vendor.call.completed') {
        const modelKey = pending.get(id)
        pending.delete(id)
        const age = now - Date.parse(ts)
        if (!modelKey || !Number.isFinite(age) || age < 0 || age > 30 * DAY) continue
        const credits = actualCreditsOf(payload.cost, vendor)
        const failedCharged = payload.status === 'failed' && credits !== null && credits > 0
        if (payload.status !== 'succeeded' && !failedCharged) continue
        for (const period of PERIODS) {
          if (!within[period](age)) continue
          const row = windows[period].get(modelKey) ?? { modelKey, runs: 0, credits: null, unknownRuns: 0, failedChargedRuns: 0 }
          row.runs += 1
          if (credits !== null) row.credits = (row.credits ?? 0) + credits
          else row.unknownRuns += 1
          if (failedCharged) row.failedChargedRuns += 1
          windows[period].set(modelKey, row)
        }
      }
    }
  }
  const sorted = (rows: Map<string, UsageAcc>): ModelUsageRow[] => [...rows.values()]
    .map(({ modelKey, runs, credits, unknownRuns, failedChargedRuns }) => ({
      modelKey,
      runs,
      credits,
      ...(unknownRuns > 0 ? { unknownRuns } : {}),
      ...(failedChargedRuns > 0 ? { failedChargedRuns } : {}),
    }))
    .sort((a, b) => (b.credits ?? -1) - (a.credits ?? -1) || a.modelKey.localeCompare(b.modelKey))
  return { today: sorted(windows.today), 7: sorted(windows[7]), 30: sorted(windows[30]) }
}

function readProjectChatUsageViaBridge(projectDir: string, vendor: string, now: number): Promise<ProjectChatUsagePeriods> {
  const native = createRequire(__filename)('../../agentLane/laneNativeLoader.cjs') as {
    readProjectChatUsage(dir: string, vendorKey: string, at?: number): Promise<ProjectChatUsagePeriods>
  }
  return native.readProjectChatUsage(projectDir, vendor, now)
}

export function readModelSettingsUsage(vendor: string) {
  if (typeof vendor !== 'string' || !vendor.trim()) return null
  const projects = listRegisteredProjectIds(getWorkspaceRepositoryDeps().settingsRoot)
  return summarizeModelUsage(vendor, projects.map(id => streamProjectEvents(id, CALL_TYPES)))
}

export async function readModelSettingsChatUsage(
  vendor: string,
  readProject: (projectDir: string, vendorKey: string, now: number) => Promise<ProjectChatUsagePeriods> = readProjectChatUsageViaBridge,
  now = Date.now(),
): Promise<ModelChatUsagePeriods | null> {
  if (typeof vendor !== 'string' || !vendor.trim()) return null
  const deps = getWorkspaceRepositoryDeps()
  const projects = listRegisteredProjectIds(deps.settingsRoot)
  const items: ProjectChatUsagePeriods[] = []
  for (const id of projects) {
    const dir = resolveWorkspaceProjectDir(id, deps)
    if (!dir) {
      items.push({
        today: { messages: 0, estimatedUsd: null, unknownMessages: 0, incomplete: true },
        7: { messages: 0, estimatedUsd: null, unknownMessages: 0, incomplete: true },
        30: { messages: 0, estimatedUsd: null, unknownMessages: 0, incomplete: true },
      })
      continue
    }
    items.push(await readProject(dir, vendor, now))
  }
  return summarizeModelChatUsage(vendor, items)
}

/** Quote the board's reference specs only for models present in this connection's catalog. */
export function readModelUnitPrices(
  vendor: string,
  readQuote: (query: VendorPriceQuery) => SnapshotPricePreview | null,
): ModelUnitPrice[] {
  if (typeof vendor !== 'string' || builtinVendorKeyOfKey(vendor) !== 'apimart') return []
  const models = readCatalog().models.filter(m => m.vendorKey === vendor)
  const rows: ModelUnitPrice[] = []
  for (const id of UNIT_PRICE_MODEL_KEYS) {
    const model = models.find(m => m.modelKey === id || m.modelAlias === id)
    if (!model || (model.kind !== 'image' && model.kind !== 'video')) continue
    const kind = model.kind
    // 线上 model 字段与真请求同一规范化（doubao-seedance-2.5 → seedance-2.5），否则价目查不到同一行。
    const wire = normalizeApimartCanonicalModelId({ model: connectionWireModel(model) }) as { model: string }
    const preview = readQuote({ vendorKey: vendor, modelId: wire.model, kind,
      resolution: kind === 'video' ? '720p' : '1k', size: '1:1', quality: 'medium', count: 1,
      durationSec: 1, referenceCount: 0, hasAudio: false, hasVideoInput: false })
    rows.push({ modelKey: model.modelKey, label: model.labelZh || model.modelKey, kind,
      preview })
  }
  return rows
}
