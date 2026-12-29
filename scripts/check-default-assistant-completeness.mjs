#!/usr/bin/env node
// 默认助手登记完整性门岗（Issue #350 第 3 条）：
// 当默认助手的模型（新装机默认 + 老装机默认，直接从生产种子与选型器解析，不另抄第二份清单）
// 在单一真源里缺以下任意一项即判红：
//   1. 上下文窗口（modelFacts.generated.ts#UPSTREAM_TEXT_MODEL_FACTS.contextWindow，正整数）
//   2. 缓存读取价（种子目录行 tokenPricing.cacheReadPerMTokUsd，有限非负数）
//   3. 思考档登记与实测（declareReasoning=true、非空 thinkingLevelMap、显式 offToken、至少 2 个有效档位、piOwnerMap.json 含 thinkingProbe 实测证据）
//   4. 尺子基线数（piOwnerMap.json 含 rulerBaseline：首句耗时、总耗时、趟数、花费、缓存命中率 + 实测证据）
//
// 用法：
//   node scripts/check-default-assistant-completeness.mjs          检查当前仓库登记（缺失任一项退出 1）
//   node scripts/check-default-assistant-completeness.mjs --json   输出结构化 JSON 结果
import 'tsx'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { MODEL_THINKING_LEVELS } from '@earendil-works/pi-ai/providers/model-schema'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const OWNER_MAP_REL = 'electron/catalog/piOwnerMap.json'

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const ALLOWED_THINKING_PROBE_KEYS = new Set(['checkedAt', 'evidence', 'levels'])
const ALLOWED_RULER_BASELINE_KEYS = new Set(['checkedAt', 'evidence', 'metrics'])
const ALLOWED_RULER_METRIC_KEYS = new Set(['firstReplyMs', 'totalMs', 'turns', 'costUsd', 'cacheHitRate'])
const KNOWN_PROTOCOLS = new Set(['openai-compatible', 'openai-responses', 'anthropic', 'google-generative-ai'])

const textCapabilitiesMod = await import(pathToFileURL(path.join(repoRoot, 'electron/shared/textModelCapabilities.ts')).href)
const declaredToolCallsSupport =
  textCapabilitiesMod.declaredToolCallsSupport ?? textCapabilitiesMod.default?.declaredToolCallsSupport
const resolveStrictToolCallingSupport =
  textCapabilitiesMod.resolveStrictToolCallingSupport ?? textCapabilitiesMod.default?.resolveStrictToolCallingSupport

function isPlainRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isPositiveInteger(value) {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

function isFiniteNonNegative(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function isValidIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) return false
  const ms = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value
}

/**
 * 校验 `piOwnerMap.json` 单条模型记录上可选的 `thinkingProbe` 与 `rulerBaseline` 实测登记。
 * 由 `scripts/gen-model-facts.mjs` 与本门岗共用，避免两处各写一份 schema 判据。
 */
export function validateDefaultAssistantEvidence(
  modelKey,
  entry,
  { thinkingLevels = MODEL_THINKING_LEVELS } = {},
) {
  const errors = []
  const activeLevels = new Set(thinkingLevels.filter((level) => level !== 'off'))
  let thinkingProbe = null
  let rulerBaseline = null

  if (entry?.thinkingProbe !== undefined) {
    const probe = entry.thinkingProbe
    if (!isPlainRecord(probe)) {
      errors.push(`${modelKey}: thinkingProbe must be an object`)
    } else {
      for (const key of Object.keys(probe)) {
        if (!ALLOWED_THINKING_PROBE_KEYS.has(key)) {
          errors.push(`${modelKey}: thinkingProbe contains unsupported key "${key}"`)
        }
      }
      if (!isValidIsoDate(probe.checkedAt)) {
        errors.push(`${modelKey}: thinkingProbe.checkedAt must be a valid YYYY-MM-DD date`)
      }
      if (typeof probe.evidence !== 'string' || probe.evidence.trim().length < 8) {
        errors.push(`${modelKey}: thinkingProbe.evidence is required (>= 8 chars citing measured proof)`)
      }
      if (!Array.isArray(probe.levels) || probe.levels.length < 2) {
        errors.push(`${modelKey}: thinkingProbe.levels must list at least 2 distinct active thinking levels`)
      } else {
        const uniqueLevels = [...new Set(probe.levels)]
        if (uniqueLevels.length < 2) {
          errors.push(`${modelKey}: thinkingProbe.levels must contain at least 2 distinct active levels`)
        }
        for (const level of probe.levels) {
          if (typeof level !== 'string' || !activeLevels.has(level)) {
            errors.push(`${modelKey}: thinkingProbe.levels contains invalid active level "${String(level)}"`)
          }
        }
        if (errors.length === 0) {
          thinkingProbe = {
            checkedAt: probe.checkedAt,
            evidence: probe.evidence.trim(),
            levels: uniqueLevels,
          }
        }
      }
    }
  }

  if (entry?.rulerBaseline !== undefined) {
    const ruler = entry.rulerBaseline
    const beforeCount = errors.length
    if (!isPlainRecord(ruler)) {
      errors.push(`${modelKey}: rulerBaseline must be an object`)
    } else {
      for (const key of Object.keys(ruler)) {
        if (!ALLOWED_RULER_BASELINE_KEYS.has(key)) {
          errors.push(`${modelKey}: rulerBaseline contains unsupported key "${key}"`)
        }
      }
      if (!isValidIsoDate(ruler.checkedAt)) {
        errors.push(`${modelKey}: rulerBaseline.checkedAt must be a valid YYYY-MM-DD date`)
      }
      if (typeof ruler.evidence !== 'string' || ruler.evidence.trim().length < 8) {
        errors.push(`${modelKey}: rulerBaseline.evidence is required (>= 8 chars citing measured proof)`)
      }
      if (!isPlainRecord(ruler.metrics)) {
        errors.push(`${modelKey}: rulerBaseline.metrics must be an object`)
      } else {
        for (const key of Object.keys(ruler.metrics)) {
          if (!ALLOWED_RULER_METRIC_KEYS.has(key)) {
            errors.push(`${modelKey}: rulerBaseline.metrics contains unsupported key "${key}"`)
          }
        }
        const m = ruler.metrics
        if (typeof m.firstReplyMs !== 'number' || !Number.isFinite(m.firstReplyMs) || m.firstReplyMs <= 0) {
          errors.push(`${modelKey}: rulerBaseline.metrics.firstReplyMs must be a positive finite number`)
        }
        if (typeof m.totalMs !== 'number' || !Number.isFinite(m.totalMs) || m.totalMs <= 0) {
          errors.push(`${modelKey}: rulerBaseline.metrics.totalMs must be a positive finite number`)
        }
        if (!isPositiveInteger(m.turns)) {
          errors.push(`${modelKey}: rulerBaseline.metrics.turns must be a positive integer`)
        }
        if (!isFiniteNonNegative(m.costUsd)) {
          errors.push(`${modelKey}: rulerBaseline.metrics.costUsd must be a non-negative finite number`)
        }
        if (
          typeof m.cacheHitRate !== 'number' ||
          !Number.isFinite(m.cacheHitRate) ||
          m.cacheHitRate < 0 ||
          m.cacheHitRate > 1
        ) {
          errors.push(`${modelKey}: rulerBaseline.metrics.cacheHitRate must be a finite number in [0, 1]`)
        }
      }
      if (errors.length === beforeCount) {
        rulerBaseline = {
          checkedAt: ruler.checkedAt,
          evidence: ruler.evidence.trim(),
          metrics: {
            firstReplyMs: ruler.metrics.firstReplyMs,
            totalMs: ruler.metrics.totalMs,
            turns: ruler.metrics.turns,
            costUsd: ruler.metrics.costUsd,
            cacheHitRate: ruler.metrics.cacheHitRate,
          },
        }
      }
    }
  }

  return { thinkingProbe, rulerBaseline, errors }
}

function resolveEffectiveProtocol(target, fact) {
  const declared = isPlainRecord(target.meta) && typeof target.meta.textProtocol === 'string' ? target.meta.textProtocol : null
  const candidate = declared ?? fact?.textProtocol ?? target.vendorProviderKind ?? 'openai-compatible'
  return KNOWN_PROTOCOLS.has(candidate) ? candidate : null
}

function evaluateCoreCapabilities(target, fact, evidenceCheck, { requireDeclaredReasoning }) {
  const { modelKey, tokenPricing, meta } = target
  const metaRecord = isPlainRecord(meta) ? meta : null
  const modelId = (typeof target.modelAlias === 'string' && target.modelAlias.trim()) || modelKey
  const protocol = resolveEffectiveProtocol(target, fact)
  const itemErrors = []

  const contextWindowOk = isPositiveInteger(fact?.contextWindow)
  if (!contextWindowOk) {
    itemErrors.push(fact ? `contextWindow is missing or invalid (${String(fact.contextWindow)})` : 'missing from UPSTREAM_TEXT_MODEL_FACTS (contextWindow unknown)')
  }

  const maxOutputTokensOk = isPositiveInteger(fact?.maxOutputTokens)
  if (!maxOutputTokensOk) {
    itemErrors.push(fact ? `maxOutputTokens is missing or invalid (${String(fact.maxOutputTokens)})` : 'missing from UPSTREAM_TEXT_MODEL_FACTS (maxOutputTokens unknown)')
  }

  const cacheReadPrice = tokenPricing?.cacheReadPerMTokUsd
  const cacheReadPriceOk = isFiniteNonNegative(cacheReadPrice)
  if (!cacheReadPriceOk) itemErrors.push('tokenPricing.cacheReadPerMTokUsd is missing or invalid')

  const thinkingReasons = []
  if (!fact) {
    thinkingReasons.push('missing from UPSTREAM_TEXT_MODEL_FACTS')
  } else {
    if (typeof fact.reasoning !== 'boolean') thinkingReasons.push('reasoning must be boolean')
    if (typeof fact.declareReasoning !== 'boolean') thinkingReasons.push('declareReasoning must be boolean')
    const activeLevels = (Array.isArray(fact.reasoningLevels) ? fact.reasoningLevels : []).filter((level) => level !== 'off')
    if (requireDeclaredReasoning || fact.declareReasoning === true) {
      if (fact.declareReasoning !== true) thinkingReasons.push('declareReasoning is not true')
      if (fact.reasoning !== true) thinkingReasons.push('effective reasoning is false')
      if (!isPlainRecord(fact.thinkingLevelMap)) thinkingReasons.push('thinkingLevelMap is null')
      if (fact.offToken === undefined) thinkingReasons.push('offToken is undefined (must be null or explicit wire string)')
      if (activeLevels.length < 2) thinkingReasons.push(`fewer than 2 active reasoningLevels (${JSON.stringify(activeLevels)})`)
    } else if (fact.reasoning === true && activeLevels.length < 1) {
      thinkingReasons.push('reasoning model has empty active reasoningLevels')
    }
    if (requireDeclaredReasoning || fact.reasoning === true) {
      if (!evidenceCheck.thinkingProbe) {
        thinkingReasons.push('missing measured thinkingProbe in piOwnerMap.json')
      } else {
        const supported = new Set(activeLevels)
        const unmapped = evidenceCheck.thinkingProbe.levels.filter((level) => !supported.has(level))
        if (unmapped.length > 0) thinkingReasons.push(`thinkingProbe.levels contains unsupported level(s): ${unmapped.join(', ')}`)
      }
    }
  }
  for (const err of evidenceCheck.errors) if (err.includes('thinkingProbe')) thinkingReasons.push(err)
  const thinkingLevelOk = thinkingReasons.length === 0
  if (!thinkingLevelOk) itemErrors.push(`thinkingLevel incomplete: ${thinkingReasons.join('; ')}`)

  const visionReasons = []
  const modalities = Array.isArray(fact?.inputModalities) ? fact.inputModalities : []
  if (!fact) visionReasons.push('missing from UPSTREAM_TEXT_MODEL_FACTS')
  else if (!modalities.includes('text')) visionReasons.push('inputModalities must include "text"')
  const declaredVision = metaRecord?.supportsImageInput
  if (typeof declaredVision !== 'boolean') {
    visionReasons.push('meta.supportsImageInput must be an explicit boolean')
  } else if (declaredVision) {
    if (fact && !modalities.includes('image')) visionReasons.push('meta.supportsImageInput=true contradicts upstream inputModalities without "image"')
    if (/(?:^|\/)gemini/i.test(modelId) && protocol !== 'google-generative-ai') {
      visionReasons.push('Gemini vision requires native google-generative-ai protocol')
    }
  }
  const visionOk = visionReasons.length === 0
  if (!visionOk) itemErrors.push(`vision incomplete: ${visionReasons.join('; ')}`)

  const strictReasons = []
  if (declaredToolCallsSupport(meta) !== true) strictReasons.push('meta.supportsToolCalls must be explicitly true')
  if (!protocol) strictReasons.push('effective textProtocol is unrecognized')
  const compat = isPlainRecord(metaRecord?.compat) ? metaRecord.compat : undefined
  if (protocol === 'anthropic' && compat && 'supportsStrictTools' in compat && typeof compat.supportsStrictTools !== 'boolean') {
    strictReasons.push('meta.compat.supportsStrictTools must be boolean when set')
  }
  if (protocol && protocol !== 'anthropic' && compat && 'supportsStrictMode' in compat && typeof compat.supportsStrictMode !== 'boolean') {
    strictReasons.push('meta.compat.supportsStrictMode must be boolean when set')
  }
  const strictResolution = protocol ? resolveStrictToolCallingSupport({ kind: protocol, modelId, compat }) : null
  const strictToolCallingOk = strictReasons.length === 0 && strictResolution !== null
  if (!strictToolCallingOk) itemErrors.push(`strictToolCalling incomplete: ${strictReasons.join('; ')}`)

  return {
    itemErrors,
    checks: {
      contextWindow: { ok: contextWindowOk, value: fact?.contextWindow ?? null },
      maxOutputTokens: { ok: maxOutputTokensOk, value: fact?.maxOutputTokens ?? null },
      cacheReadPrice: { ok: cacheReadPriceOk, value: cacheReadPriceOk ? cacheReadPrice : null },
      thinkingLevel: {
        ok: thinkingLevelOk,
        declareReasoning: fact?.declareReasoning ?? false,
        reasoningLevels: fact?.reasoningLevels ?? [],
        thinkingProbe: evidenceCheck.thinkingProbe,
        reasons: thinkingReasons,
      },
      vision: { ok: visionOk, supportsImageInput: typeof declaredVision === 'boolean' ? declaredVision : null, inputModalities: modalities, reasons: visionReasons },
      strictToolCalling: { ok: strictToolCallingOk, protocol, resolution: strictResolution, reasons: strictReasons },
    },
  }
}

/**
 * CI-blocking capability registry gate for production default assistants (used by `gen-model-facts.mjs --check`).
 * Enforces explicit contextWindow, maxOutputTokens, reasoning/thinking, vision, strict tool-calling, and cacheRead pricing.
 */
export function evaluateDefaultAssistantCapabilities({ defaults, ownerModels, textFacts, thinkingLevels = MODEL_THINKING_LEVELS }) {
  if (!Array.isArray(defaults) || defaults.length === 0) {
    return { ok: false, results: [], errors: ['no default assistant models resolved from builtin seeds'] }
  }
  const results = []
  const errors = []
  for (const target of defaults) {
    const { role, vendorKey, modelKey } = target
    const fact = textFacts?.[modelKey]
    const ownerEntry = ownerModels?.[modelKey]
    const evidenceCheck = ownerEntry
      ? validateDefaultAssistantEvidence(modelKey, ownerEntry, { thinkingLevels })
      : { thinkingProbe: null, rulerBaseline: null, errors: [] }
    const { itemErrors, checks } = evaluateCoreCapabilities(target, fact, evidenceCheck, { requireDeclaredReasoning: false })
    for (const msg of itemErrors) errors.push(`${vendorKey}/${modelKey} (${role}): ${msg}`)
    results.push({ role, vendorKey, modelKey, checks, ok: itemErrors.length === 0, errors: itemErrors })
  }
  return { ok: errors.length === 0, results, errors }
}

/**
 * 评估一组默认助手候选模型的完整登记（含能力注册 + 思考档开放 + 尺子基线，纯函数，单测直接注入正反例）。
 */
export function evaluateDefaultAssistantCompleteness({
  defaults,
  ownerModels,
  textFacts,
  thinkingLevels = MODEL_THINKING_LEVELS,
}) {
  if (!Array.isArray(defaults) || defaults.length === 0) {
    return { ok: false, results: [], errors: ['no default assistant models resolved from builtin seeds'] }
  }

  const results = []
  const errors = []

  for (const target of defaults) {
    const { role, vendorKey, modelKey } = target
    const id = `${vendorKey}/${modelKey}`
    const fact = textFacts?.[modelKey]
    const ownerEntry = ownerModels?.[modelKey]
    const evidenceCheck = ownerEntry
      ? validateDefaultAssistantEvidence(modelKey, ownerEntry, { thinkingLevels })
      : { thinkingProbe: null, rulerBaseline: null, errors: [] }

    const { itemErrors, checks } = evaluateCoreCapabilities(target, fact, evidenceCheck, { requireDeclaredReasoning: true })

    // 尺子基线数
    const rulerReasons = []
    if (!evidenceCheck.rulerBaseline) rulerReasons.push('missing measured rulerBaseline in piOwnerMap.json')
    for (const err of evidenceCheck.errors) if (err.includes('rulerBaseline')) rulerReasons.push(err)
    const rulerBaselineOk = rulerReasons.length === 0
    if (!rulerBaselineOk) itemErrors.push(`rulerBaseline incomplete: ${rulerReasons.join('; ')}`)

    for (const msg of itemErrors) errors.push(`${id} (${role}): ${msg}`)

    results.push({
      role,
      vendorKey,
      modelKey,
      checks: {
        ...checks,
        rulerBaseline: { ok: rulerBaselineOk, rulerBaseline: evidenceCheck.rulerBaseline, reasons: rulerReasons },
      },
      ok: itemErrors.length === 0,
      errors: itemErrors,
    })
  }

  return { ok: errors.length === 0, results, errors }
}

/**
 * 通过真实的生产种子与选型器解析新装机与存量升级的默认助手模型（不手抄模型名）。
 */
export async function resolveProductionDefaultAssistants(root = repoRoot) {
  const seedPath = path.join(root, 'electron/catalog/seedBuiltins.ts')
  const availPath = path.join(root, 'electron/catalog/catalogModelAvailability.ts')
  const resolverPath = fs.existsSync(path.join(root, 'electron/ai/textBrainResolver.ts'))
    ? path.join(root, 'electron/ai/textBrainResolver.ts')
    : path.join(repoRoot, 'electron/ai/textBrainResolver.ts')
  const seedMod = await import(pathToFileURL(seedPath).href)
  const resolverMod = await import(pathToFileURL(resolverPath).href)
  const availMod = await import(pathToFileURL(availPath).href)

  const applyBuiltinSeeds = seedMod.applyBuiltinSeeds ?? seedMod.default?.applyBuiltinSeeds
  const selectTextModelCandidates =
    resolverMod.selectTextModelCandidates ?? resolverMod.default?.selectTextModelCandidates
  const createCatalogAvailability =
    availMod.createCatalogAvailability ?? availMod.default?.createCatalogAvailability

  const pickDefault = (isFreshCatalog) => {
    const empty = { version: 11, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }
    const seeded = applyBuiltinSeeds(empty, '2026-12-26T00:00:00.000Z', { isFreshCatalog }).state
    const apimartOnly = {
      ...seeded,
      vendors: seeded.vendors.map((vendor) => ({
        ...vendor,
        enabled: vendor.key === 'apimart',
        ...(vendor.key === 'apimart' ? { authType: 'none' } : {}),
      })),
    }
    const availability = createCatalogAvailability(apimartOnly, () => 'ok')
    const top = selectTextModelCandidates(apimartOnly, undefined, false, availability)[0]
    if (!top) return null
    return {
      role: isFreshCatalog ? 'fresh-install' : 'existing-install',
      vendorKey: top.vendor.key,
      vendorProviderKind: top.vendor.providerKind,
      modelKey: top.model.modelKey,
      modelAlias: top.model.modelAlias,
      tokenPricing: top.model.tokenPricing,
      meta: top.model.meta,
    }
  }

  const seen = new Map()
  for (const candidate of [pickDefault(true), pickDefault(false)]) {
    if (!candidate) continue
    const key = `${candidate.vendorKey}/${candidate.modelKey}`
    const prev = seen.get(key)
    if (prev) {
      prev.role = `${prev.role}+${candidate.role}`
    } else {
      seen.set(key, candidate)
    }
  }
  return [...seen.values()]
}

export async function checkDefaultAssistantCompletenessFromRepo(root = repoRoot) {
  const ownerMap = JSON.parse(fs.readFileSync(path.join(root, OWNER_MAP_REL), 'utf8'))
  const factsMod = await import(pathToFileURL(path.join(root, 'electron/shared/modelFacts.generated.ts')).href)
  const textFacts = factsMod.UPSTREAM_TEXT_MODEL_FACTS ?? factsMod.default?.UPSTREAM_TEXT_MODEL_FACTS
  const defaults = await resolveProductionDefaultAssistants(root)
  return evaluateDefaultAssistantCompleteness({
    defaults,
    ownerModels: ownerMap.models,
    textFacts,
  })
}

export async function main(
  argv = process.argv.slice(2),
  root = repoRoot,
  { check = checkDefaultAssistantCompletenessFromRepo } = {},
) {
  const asJson = argv.includes('--json')
  const report = await check(root)
  if (asJson) {
    console.log(JSON.stringify(report, null, 2))
    return report.ok ? 0 : 1
  }
  if (report.ok) {
    console.log(
      `✅ 默认助手完整性检查通过：${report.results.map((r) => `${r.vendorKey}/${r.modelKey} (${r.role})`).join('、')} 四项登记齐备。`,
    )
    return 0
  }
  console.error('✖ 默认助手完整性检查未通过（缺窗口 / 缓存价 / 思考档实测 / 尺子基线任一项即红）：')
  for (const row of report.results) {
    const status = [
      `window=${row.checks.contextWindow.ok ? row.checks.contextWindow.value : 'MISSING'}`,
      `maxOut=${row.checks.maxOutputTokens.ok ? row.checks.maxOutputTokens.value : 'MISSING'}`,
      `cacheRead=${row.checks.cacheReadPrice.ok ? row.checks.cacheReadPrice.value : 'MISSING'}`,
      `thinking=${row.checks.thinkingLevel.ok ? 'OK' : 'MISSING'}`,
      `vision=${row.checks.vision.ok ? String(row.checks.vision.supportsImageInput) : 'MISSING'}`,
      `strict=${row.checks.strictToolCalling.ok ? String(row.checks.strictToolCalling.resolution?.supported) : 'MISSING'}`,
      `ruler=${row.checks.rulerBaseline.ok ? 'OK' : 'MISSING'}`,
    ].join(' · ')
    console.error(`  ${row.ok ? '✅' : '❌'} ${row.vendorKey}/${row.modelKey} [${row.role}] (${status})`)
    for (const err of row.errors) {
      console.error(`      - ${err}`)
    }
  }
  return 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const code = await main()
  if (code !== 0) process.exit(code)
}
