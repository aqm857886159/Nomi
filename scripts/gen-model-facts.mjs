#!/usr/bin/env node
// 上游模型事实代码生成器（Arch Wave W0-B · Proposal #7）。
//
// 从三个唯一真源确定性生成只读文件 `electron/shared/modelFacts.generated.ts`：
//   1. 已安装的 `@earendil-works/pi-ai`（schema 常量、`getSupportedThinkingLevels` 与出品方 `dist/providers/data/*.json`）；
//   2. `electron/catalog/piOwnerMap.json`（内置文本模型到出品方行的映射 + 必填实测证据的 `relayOverrides`）；
//   3. `electron/catalog/seedBuiltins.ts#applyBuiltinSeeds`（现役内置模型表，供 `modelRetirement.ts` 在 tsc 编译期校验后继）。
//
// 用法：
//   pnpm run gen:model-facts            重生成 electron/shared/modelFacts.generated.ts
//   pnpm run gen:model-facts -- --check 漂移校验（进 gates:contracts 与推送前门岗）
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { getSupportedThinkingLevels } from '@earendil-works/pi-ai/models'
import {
  MODEL_INPUT_MODALITIES,
  MODEL_THINKING_LEVELS,
  THINKING_LEVELS,
} from '@earendil-works/pi-ai/providers/model-schema'
import {
  resolveProductionDefaultAssistants,
  validateDefaultAssistantEvidence,
} from './check-default-assistant-completeness.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const OWNER_MAP_REL = 'electron/catalog/piOwnerMap.json'
export const GENERATED_FILE_REL = 'electron/shared/modelFacts.generated.ts'
export const GENERATED_BUILTINS_FILE_REL = 'electron/shared/activeBuiltinCatalog.generated.ts'

const EXTRA_INPUT_MODALITIES = ['pdf', 'audio', 'video']
const ALLOWED_RELAY_OVERRIDE_KEYS = new Set([
  'evidence',
  'checkedAt',
  'reasoning',
  'thinkingLevelMap',
  'offToken',
  'inputModalities',
])
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export const CAPABILITY_FLAGS = Object.freeze([
  'reasoning',
  'turn_off_thinking',
  'input_text',
  'input_image',
  'input_pdf',
  'input_audio',
  'input_video',
])

function isPlainRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function orderedThinkingLevelMap(rawMap, thinkingLevels) {
  if (!rawMap) return null
  const ordered = {}
  for (const level of thinkingLevels) {
    if (Object.prototype.hasOwnProperty.call(rawMap, level)) {
      ordered[level] = rawMap[level]
    }
  }
  return ordered
}

function deriveCapabilityFlags({ reasoning, canTurnOffThinking, inputModalities }) {
  const flags = []
  if (reasoning) flags.push('reasoning')
  if (canTurnOffThinking) flags.push('turn_off_thinking')
  for (const modality of inputModalities) {
    const flag = `input_${modality}`
    if (CAPABILITY_FLAGS.includes(flag) && !flags.includes(flag)) flags.push(flag)
  }
  return flags
}

/**
 * 校验单条 `piOwnerMap.json` 记录并合成确定性事实（纯函数，单测直接覆全正反例）。
 */
export function resolveTextModelFact(
  modelKey,
  entry,
  piRow,
  {
    thinkingLevels = MODEL_THINKING_LEVELS,
    upstreamInputModalities = MODEL_INPUT_MODALITIES,
  } = {},
) {
  const errors = []
  const validLevels = new Set(thinkingLevels)
  const validModalities = new Set([...upstreamInputModalities, ...EXTRA_INPUT_MODALITIES])

  if (!isPlainRecord(entry)) {
    return { fact: null, errors: [`${modelKey}: owner entry must be an object`] }
  }
  if (typeof entry.file !== 'string' || !entry.file.endsWith('.json')) {
    errors.push(`${modelKey}: file must be a *.json filename in pi-ai providers/data`)
  }
  if (typeof entry.api !== 'string' || !entry.api.trim()) {
    errors.push(`${modelKey}: api must be a non-empty string`)
  }
  if (typeof entry.declareReasoning !== 'boolean') {
    errors.push(`${modelKey}: declareReasoning must be a boolean`)
  }
  if (Object.hasOwn(entry, 'textProtocol')) {
    errors.push(`${modelKey}: textProtocol is derived from file and api, remove the duplicate field`)
  }
  if (!piRow) {
    errors.push(`${modelKey}: upstream pi-ai row not found in ${String(entry.file)}#${String(entry.api)}`)
    return { fact: null, errors }
  }

  let normalizedOverride = null
  if (entry.relayOverrides !== undefined) {
    const ov = entry.relayOverrides
    if (!isPlainRecord(ov)) {
      errors.push(`${modelKey}: relayOverrides must be an object`)
    } else {
      for (const key of Object.keys(ov)) {
        if (!ALLOWED_RELAY_OVERRIDE_KEYS.has(key)) {
          errors.push(`${modelKey}: relayOverrides contains unsupported key "${key}"`)
        }
      }
      if (typeof ov.evidence !== 'string' || ov.evidence.trim().length < 8) {
        errors.push(`${modelKey}: relayOverrides.evidence is required (>= 8 chars citing measured proof)`)
      }
      if (typeof ov.checkedAt !== 'string' || !ISO_DATE_RE.test(ov.checkedAt)) {
        errors.push(`${modelKey}: relayOverrides.checkedAt must be YYYY-MM-DD`)
      }
      if (ov.reasoning !== undefined && typeof ov.reasoning !== 'boolean') {
        errors.push(`${modelKey}: relayOverrides.reasoning must be boolean`)
      }
      if (ov.offToken !== undefined && ov.offToken !== null && typeof ov.offToken !== 'string') {
        errors.push(`${modelKey}: relayOverrides.offToken must be string | null`)
      }
      if (ov.thinkingLevelMap !== undefined) {
        if (!isPlainRecord(ov.thinkingLevelMap)) {
          errors.push(`${modelKey}: relayOverrides.thinkingLevelMap must be an object`)
        } else {
          for (const [k, v] of Object.entries(ov.thinkingLevelMap)) {
            if (!validLevels.has(k)) errors.push(`${modelKey}: relayOverrides.thinkingLevelMap has unknown level "${k}"`)
            if (v !== null && typeof v !== 'string') {
              errors.push(`${modelKey}: relayOverrides.thinkingLevelMap.${k} must be string | null`)
            }
          }
        }
      }
      if (
        ov.offToken !== undefined &&
        isPlainRecord(ov.thinkingLevelMap) &&
        Object.prototype.hasOwnProperty.call(ov.thinkingLevelMap, 'off') &&
        ov.thinkingLevelMap.off !== ov.offToken
      ) {
        errors.push(`${modelKey}: relayOverrides.offToken conflicts with relayOverrides.thinkingLevelMap.off`)
      }
      if (ov.inputModalities !== undefined) {
        if (
          !Array.isArray(ov.inputModalities) ||
          ov.inputModalities.length === 0 ||
          ov.inputModalities.some((m) => typeof m !== 'string' || !validModalities.has(m))
        ) {
          errors.push(`${modelKey}: relayOverrides.inputModalities must be a non-empty array of valid modalities`)
        }
      }
      if (errors.length === 0) {
        normalizedOverride = {
          evidence: ov.evidence.trim(),
          checkedAt: ov.checkedAt,
          ...(ov.reasoning !== undefined ? { reasoning: ov.reasoning } : {}),
          ...(ov.offToken !== undefined ? { offToken: ov.offToken } : {}),
          ...(ov.thinkingLevelMap !== undefined
            ? { thinkingLevelMap: orderedThinkingLevelMap(ov.thinkingLevelMap, thinkingLevels) }
            : {}),
          ...(ov.inputModalities !== undefined ? { inputModalities: [...new Set(ov.inputModalities)] } : {}),
        }
      }
    }
  }

  const defaultEvidence = validateDefaultAssistantEvidence(modelKey, entry, { thinkingLevels })
  if (defaultEvidence.errors.length > 0) errors.push(...defaultEvidence.errors)
  if (errors.length > 0) return { fact: null, errors }

  const effectiveReasoning = normalizedOverride?.reasoning ?? Boolean(piRow.reasoning)
  const baseMap = isPlainRecord(piRow.thinkingLevelMap) ? { ...piRow.thinkingLevelMap } : null
  let mergedMap = baseMap ? { ...baseMap } : null
  if (normalizedOverride?.thinkingLevelMap) {
    mergedMap = { ...(mergedMap ?? {}), ...normalizedOverride.thinkingLevelMap }
  }
  if (normalizedOverride && Object.prototype.hasOwnProperty.call(normalizedOverride, 'offToken')) {
    mergedMap = { ...(mergedMap ?? {}), off: normalizedOverride.offToken }
  }
  const thinkingLevelMap = orderedThinkingLevelMap(mergedMap, thinkingLevels)
  const offToken =
    thinkingLevelMap && Object.prototype.hasOwnProperty.call(thinkingLevelMap, 'off')
      ? thinkingLevelMap.off
      : undefined
  const canTurnOffThinking = typeof offToken === 'string' && offToken.length > 0

  const reasoningLevels = getSupportedThinkingLevels({
    reasoning: effectiveReasoning,
    ...(thinkingLevelMap ? { thinkingLevelMap } : {}),
  })

  if (entry.declareReasoning === true) {
    if (!effectiveReasoning) errors.push(`${modelKey}: declareReasoning=true but effective reasoning is false`)
    if (!thinkingLevelMap) errors.push(`${modelKey}: declareReasoning=true requires a thinkingLevelMap`)
    if (offToken === undefined) {
      errors.push(`${modelKey}: declareReasoning=true requires explicit offToken (null or wire string, never undefined)`)
    }
  }
  if (errors.length > 0) return { fact: null, errors }

  const rawInput = normalizedOverride?.inputModalities ?? (Array.isArray(piRow.input) ? piRow.input : ['text'])
  const inputModalities = [...new Set(rawInput)].filter((m) => validModalities.has(m))
  const piProvider = entry.file.replace(/\.json$/, '')
  const piModelId = entry.id ?? modelKey
  // 只有出品方自己的 Responses / Google 原生组决定中转协议。其他提供方也可借用同一接口组（如 xai.json）。
  const textProtocol =
    (entry.api === 'openai-responses' && entry.api === `${piProvider}-responses`)
    || (entry.api === 'google-generative-ai' && piProvider === 'google')
      ? entry.api
      : null

  return {
    fact: {
      piProvider,
      piApi: entry.api,
      piModelId,
      declareReasoning: entry.declareReasoning,
      textProtocol,
      reasoning: effectiveReasoning,
      reasoningLevels,
      offToken: offToken === undefined ? undefined : offToken,
      canTurnOffThinking,
      thinkingLevelMap,
      inputModalities,
      capabilityFlags: deriveCapabilityFlags({
        reasoning: effectiveReasoning,
        canTurnOffThinking,
        inputModalities,
      }),
      contextWindow: typeof piRow.contextWindow === 'number' ? piRow.contextWindow : null,
      maxOutputTokens: typeof piRow.maxTokens === 'number' ? piRow.maxTokens : null,
      relayOverrides: normalizedOverride,
    },
    errors: [],
  }
}

export function buildUpstreamTextFacts({
  ownerMap,
  readPiRow,
  thinkingLevels = MODEL_THINKING_LEVELS,
  upstreamInputModalities = MODEL_INPUT_MODALITIES,
}) {
  if (!isPlainRecord(ownerMap) || ownerMap.schemaVersion !== 1 || !isPlainRecord(ownerMap.models)) {
    return { facts: {}, errors: ['piOwnerMap.json must be { schemaVersion: 1, models: { ... } }'] }
  }
  const facts = {}
  const errors = []
  for (const modelKey of Object.keys(ownerMap.models).sort((a, b) => a.localeCompare(b))) {
    const entry = ownerMap.models[modelKey]
    const piRow = isPlainRecord(entry) ? readPiRow(entry, modelKey) : undefined
    const resolved = resolveTextModelFact(modelKey, entry, piRow, {
      thinkingLevels,
      upstreamInputModalities,
    })
    if (resolved.errors.length > 0) errors.push(...resolved.errors)
    else facts[modelKey] = resolved.fact
  }
  return { facts, errors }
}

const CONTEXT_WINDOW_MEASURES = new Set(['context-window', 'max-input-tokens'])
const HTTP_URL_RE = /^https?:\/\//

function isPositiveInteger(value) {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

/**
 * 校验单条非 APIMart / 历史 / 诚实未知模型的上下文窗口声明，并合成确定性事实。
 */
export function resolveContextWindowFact(modelKey, entry, piRow) {
  const errors = []
  if (!isPlainRecord(entry)) {
    return { fact: null, errors: [`contextWindows.${modelKey}: entry must be an object`] }
  }

  const hasPiRef = entry.file !== undefined || entry.api !== undefined || entry.id !== undefined
  const hasExplicitWindow = Object.hasOwn(entry, 'contextWindow')

  if (hasPiRef && hasExplicitWindow) {
    errors.push(`contextWindows.${modelKey}: cannot combine pi-ai reference (file/api) with explicit contextWindow`)
  }
  if (!hasPiRef && !hasExplicitWindow) {
    errors.push(`contextWindows.${modelKey}: must specify either pi-ai reference (file + api) or explicit contextWindow`)
  }

  if (typeof entry.source !== 'string' || !HTTP_URL_RE.test(entry.source)) {
    errors.push(`contextWindows.${modelKey}: source must be an http(s) URL`)
  }
  if (typeof entry.checkedAt !== 'string' || !ISO_DATE_RE.test(entry.checkedAt)) {
    errors.push(`contextWindows.${modelKey}: checkedAt must be YYYY-MM-DD`)
  }
  if (entry.derived !== undefined && typeof entry.derived !== 'boolean') {
    errors.push(`contextWindows.${modelKey}: derived must be boolean`)
  }
  if (entry.note !== undefined && (typeof entry.note !== 'string' || !entry.note.trim())) {
    errors.push(`contextWindows.${modelKey}: note must be a non-empty string when provided`)
  }

  let piProvider = null
  let piApi = null
  let piModelId = null
  let contextWindow = null

  if (hasPiRef) {
    if (typeof entry.file !== 'string' || !entry.file.endsWith('.json')) {
      errors.push(`contextWindows.${modelKey}: file must be a *.json filename in pi-ai providers/data`)
    }
    if (typeof entry.api !== 'string' || !entry.api.trim()) {
      errors.push(`contextWindows.${modelKey}: api must be a non-empty string`)
    }
    if (!piRow) {
      errors.push(`contextWindows.${modelKey}: upstream pi-ai row not found in ${String(entry.file)}#${String(entry.api)}`)
    } else if (!isPositiveInteger(piRow.contextWindow)) {
      errors.push(`contextWindows.${modelKey}: upstream pi-ai row has invalid contextWindow (${String(piRow.contextWindow)})`)
    } else {
      piProvider = entry.file.replace(/\.json$/, '')
      piApi = entry.api
      piModelId = entry.id ?? modelKey
      contextWindow = piRow.contextWindow
    }
  } else if (hasExplicitWindow) {
    if (entry.contextWindow !== null && !isPositiveInteger(entry.contextWindow)) {
      errors.push(`contextWindows.${modelKey}: contextWindow must be a positive integer or null`)
    } else {
      contextWindow = entry.contextWindow
    }
  }

  const derived = entry.derived === true
  let measures = null
  if (contextWindow !== null) {
    if (!CONTEXT_WINDOW_MEASURES.has(entry.measures)) {
      errors.push(`contextWindows.${modelKey}: measures must be 'context-window' or 'max-input-tokens' when contextWindow is present`)
    } else {
      measures = entry.measures
    }
    if (derived && (typeof entry.note !== 'string' || !entry.note.trim())) {
      errors.push(`contextWindows.${modelKey}: derived=true requires note explaining conversion`)
    }
  } else {
    if (entry.measures !== undefined) {
      errors.push(`contextWindows.${modelKey}: measures must be omitted when contextWindow is null`)
    }
    if (typeof entry.note !== 'string' || !entry.note.trim()) {
      errors.push(`contextWindows.${modelKey}: contextWindow=null requires note explaining why it is unknown`)
    }
  }

  if (errors.length > 0) return { fact: null, errors }

  return {
    fact: {
      piProvider,
      piApi,
      piModelId,
      contextWindow,
      measures,
      derived,
      source: entry.source,
      checkedAt: entry.checkedAt,
      note: entry.note ? entry.note.trim() : null,
    },
    errors: [],
  }
}

export function buildUpstreamContextWindows({ ownerMap, readPiRow, textFacts = {} }) {
  if (!isPlainRecord(ownerMap) || ownerMap.schemaVersion !== 1) {
    return { contextWindows: {}, errors: ['piOwnerMap.json must have schemaVersion: 1'] }
  }
  const raw = ownerMap.contextWindows
  if (raw === undefined) return { contextWindows: {}, errors: [] }
  if (!isPlainRecord(raw)) {
    return { contextWindows: {}, errors: ['piOwnerMap.json contextWindows must be an object when present'] }
  }

  const contextWindows = {}
  const errors = []
  const seenLower = new Map()
  for (const [key, fact] of Object.entries(textFacts)) {
    seenLower.set(key.toLowerCase(), `models.${key}`)
    if (fact?.piModelId && fact.piModelId !== key) {
      seenLower.set(fact.piModelId.toLowerCase(), `models.${key} (piModelId=${fact.piModelId})`)
    }
  }

  for (const modelKey of Object.keys(raw).sort((a, b) => a.localeCompare(b))) {
    const lower = modelKey.trim().toLowerCase()
    const existing = seenLower.get(lower)
    if (existing) {
      errors.push(`contextWindows.${modelKey}: conflicts with ${existing} (case-insensitive single-source collision)`)
      continue
    }
    seenLower.set(lower, `contextWindows.${modelKey}`)

    const entry = raw[modelKey]
    const piRow = isPlainRecord(entry) && typeof entry.file === 'string' && typeof entry.api === 'string'
      ? readPiRow(entry, modelKey)
      : undefined
    const resolved = resolveContextWindowFact(modelKey, entry, piRow)
    if (resolved.errors.length > 0) errors.push(...resolved.errors)
    else contextWindows[modelKey] = resolved.fact
  }
  return { contextWindows, errors }
}

export function collectActiveBuiltinModels(applyBuiltinSeedsFn) {
  const seeded = applyBuiltinSeedsFn(
    { version: 1, vendors: [], models: [], mappings: [], apiKeysByVendor: {} },
    '2026-12-13T00:00:00.000Z',
  ).state
  const grouped = new Map()
  for (const model of seeded.models) {
    let byKind = grouped.get(model.vendorKey)
    if (!byKind) {
      byKind = new Map()
      grouped.set(model.vendorKey, byKind)
    }
    let keys = byKind.get(model.kind)
    if (!keys) {
      keys = new Set()
      byKind.set(model.kind, keys)
    }
    keys.add(model.modelKey)
  }
  const out = {}
  for (const vendorKey of [...grouped.keys()].sort((a, b) => a.localeCompare(b))) {
    const byKind = grouped.get(vendorKey)
    const kindRecord = {}
    for (const kind of [...byKind.keys()].sort((a, b) => a.localeCompare(b))) {
      kindRecord[kind] = [...byKind.get(kind)].sort((a, b) => a.localeCompare(b))
    }
    out[vendorKey] = kindRecord
  }
  return out
}

function tsString(value) {
  return JSON.stringify(value)
}

function formatFactEntry(modelKey, fact) {
  const parts = [
    `    piProvider: ${tsString(fact.piProvider)},`,
    `    piApi: ${tsString(fact.piApi)},`,
    `    piModelId: ${tsString(fact.piModelId)},`,
    `    declareReasoning: ${String(fact.declareReasoning)},`,
    `    textProtocol: ${fact.textProtocol === null ? 'null' : tsString(fact.textProtocol)},`,
    `    reasoning: ${String(fact.reasoning)},`,
    `    reasoningLevels: ${JSON.stringify(fact.reasoningLevels)},`,
    `    offToken: ${fact.offToken === undefined ? 'undefined' : fact.offToken === null ? 'null' : tsString(fact.offToken)},`,
    `    canTurnOffThinking: ${String(fact.canTurnOffThinking)},`,
    `    thinkingLevelMap: ${fact.thinkingLevelMap === null ? 'null' : JSON.stringify(fact.thinkingLevelMap)},`,
    `    inputModalities: ${JSON.stringify(fact.inputModalities)},`,
    `    capabilityFlags: ${JSON.stringify(fact.capabilityFlags)},`,
    `    contextWindow: ${fact.contextWindow === null ? 'null' : String(fact.contextWindow)},`,
    `    maxOutputTokens: ${fact.maxOutputTokens === null ? 'null' : String(fact.maxOutputTokens)},`,
    `    relayOverrides: ${fact.relayOverrides === null ? 'null' : JSON.stringify(fact.relayOverrides)},`,
  ]
  return `  ${tsString(modelKey)}: {\n${parts.join('\n')}\n  },`
}

function formatContextWindowEntry(modelKey, fact) {
  const parts = [
    `    piProvider: ${fact.piProvider === null ? 'null' : tsString(fact.piProvider)},`,
    `    piApi: ${fact.piApi === null ? 'null' : tsString(fact.piApi)},`,
    `    piModelId: ${fact.piModelId === null ? 'null' : tsString(fact.piModelId)},`,
    `    contextWindow: ${fact.contextWindow === null ? 'null' : String(fact.contextWindow)},`,
    `    measures: ${fact.measures === null ? 'null' : tsString(fact.measures)},`,
    `    derived: ${String(fact.derived)},`,
    `    source: ${tsString(fact.source)},`,
    `    checkedAt: ${tsString(fact.checkedAt)},`,
    `    note: ${fact.note === null ? 'null' : tsString(fact.note)},`,
  ]
  return `  ${tsString(modelKey)}: {\n${parts.join('\n')}\n  },`
}

function formatActiveBuiltinsType(activeBuiltinModels) {
  const lines = []
  for (const [vendorKey, byKind] of Object.entries(activeBuiltinModels)) {
    const kindLines = Object.entries(byKind).map(([kind, modelKeys]) => {
      const union = modelKeys.map((key) => tsString(key)).join(' | ')
      return `    readonly ${tsString(kind)}: ${union}`
    })
    lines.push(`  readonly ${tsString(vendorKey)}: {\n${kindLines.join('\n')}\n  }`)
  }
  return lines.join('\n')
}

export function renderActiveBuiltinCatalogModule(activeBuiltinModels) {
  return [
    '// AUTO-GENERATED by scripts/gen-model-facts.mjs — DO NOT EDIT BY HAND.',
    '// Source: curated builtin seeds via electron/catalog/seedBuiltins.ts#applyBuiltinSeeds.',
    '// Regenerate with: pnpm run gen:model-facts',
    '',
    'export type ActiveBuiltinCatalog = {',
    formatActiveBuiltinsType(activeBuiltinModels),
    '}',
    '',
    'export type BuiltinVendorKey = keyof ActiveBuiltinCatalog',
    "export type BuiltinModelKind = 'text' | 'image' | 'video' | 'audio' | 'model3d'",
    '',
    'export type ActiveBuiltinModelRefForKind<K extends BuiltinModelKind> = {',
    '  [V in BuiltinVendorKey]: K extends keyof ActiveBuiltinCatalog[V]',
    '    ? ActiveBuiltinCatalog[V][K] extends string',
    '      ? Readonly<{ vendorKey: V; modelKey: ActiveBuiltinCatalog[V][K] }>',
    '      : never',
    '    : never',
    '}[BuiltinVendorKey]',
    '',
    'export type ActiveBuiltinModelKey = {',
    '  [V in BuiltinVendorKey]: {',
    '    [K in keyof ActiveBuiltinCatalog[V]]: ActiveBuiltinCatalog[V][K] extends string',
    '      ? ActiveBuiltinCatalog[V][K]',
    '      : never',
    '  }[keyof ActiveBuiltinCatalog[V]]',
    '}[BuiltinVendorKey]',
    '',
  ].join('\n')
}

export function renderModelFactsModule({
  piAiVersion,
  thinkingLevels = MODEL_THINKING_LEVELS,
  activeThinkingLevels = THINKING_LEVELS,
  upstreamInputModalities = MODEL_INPUT_MODALITIES,
  textFacts,
  contextWindows = {},
}) {
  const factEntries = Object.entries(textFacts)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, fact]) => formatFactEntry(key, fact))
    .join('\n')
  const contextWindowEntries = Object.entries(contextWindows)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, fact]) => formatContextWindowEntry(key, fact))
    .join('\n')

  return [
    '// AUTO-GENERATED by scripts/gen-model-facts.mjs — DO NOT EDIT BY HAND.',
    '// Sources: @earendil-works/pi-ai + electron/catalog/piOwnerMap.json + curated builtin seeds.',
    '// Regenerate with: pnpm run gen:model-facts',
    '',
    'export type {',
    '  ActiveBuiltinCatalog,',
    '  ActiveBuiltinModelKey,',
    '  ActiveBuiltinModelRefForKind,',
    '  BuiltinModelKind,',
    '  BuiltinVendorKey,',
    "} from './activeBuiltinCatalog.generated.js'",
    '',
    `export const PI_AI_SOURCE_VERSION = ${tsString(piAiVersion)} as const`,
    '',
    `export const GENERATED_THINKING_LEVELS = ${JSON.stringify(thinkingLevels)} as const`,
    'export type ThinkingLevel = (typeof GENERATED_THINKING_LEVELS)[number]',
    '',
    `export const GENERATED_ACTIVE_THINKING_LEVELS = ${JSON.stringify(activeThinkingLevels)} as const`,
    'export type ActiveThinkingLevel = (typeof GENERATED_ACTIVE_THINKING_LEVELS)[number]',
    '',
    `export const GENERATED_UPSTREAM_INPUT_MODALITIES = ${JSON.stringify(upstreamInputModalities)} as const`,
    "export type UpstreamInputModality = (typeof GENERATED_UPSTREAM_INPUT_MODALITIES)[number] | 'pdf' | 'audio' | 'video'",
    '',
    `export const GENERATED_CAPABILITY_FLAGS = ${JSON.stringify(CAPABILITY_FLAGS)} as const`,
    'export type CapabilityFlag = (typeof GENERATED_CAPABILITY_FLAGS)[number]',
    '',
    'export type ThinkingLevelMap = Readonly<Partial<Record<ThinkingLevel, string | null>>>',
    "export type TextModelProtocol = 'openai-compatible' | 'openai-responses' | 'anthropic' | 'google-generative-ai'",
    '',
    'export type RelayOverrideFacts = Readonly<{',
    '  evidence: string',
    '  checkedAt: string',
    '  reasoning?: boolean',
    '  offToken?: string | null',
    '  thinkingLevelMap?: ThinkingLevelMap',
    '  inputModalities?: readonly UpstreamInputModality[]',
    '}>',
    '',
    'export type UpstreamTextModelFact = Readonly<{',
    '  piProvider: string',
    '  piApi: string',
    '  piModelId: string',
    '  declareReasoning: boolean',
    '  textProtocol: TextModelProtocol | null',
    '  reasoning: boolean',
    '  reasoningLevels: readonly ThinkingLevel[]',
    '  offToken: string | null | undefined',
    '  canTurnOffThinking: boolean',
    '  thinkingLevelMap: ThinkingLevelMap | null',
    '  inputModalities: readonly UpstreamInputModality[]',
    '  capabilityFlags: readonly CapabilityFlag[]',
    '  contextWindow: number | null',
    '  maxOutputTokens: number | null',
    '  relayOverrides: RelayOverrideFacts | null',
    '}>',
    '',
    'export const UPSTREAM_TEXT_MODEL_FACTS = {',
    factEntries,
    '} as const satisfies Readonly<Record<string, UpstreamTextModelFact>>',
    '',
    'export type UpstreamTextModelKey = keyof typeof UPSTREAM_TEXT_MODEL_FACTS',
    '',
    'export type DeclaredUpstreamTextMeta = Readonly<{',
    '  textProtocol?: TextModelProtocol',
    '  reasoning?: true',
    '  thinkingLevelMap?: ThinkingLevelMap',
    '}>',
    '',
    '/** 返回已批准声明推理/协议的内置文本模型 meta 片段（单一生成真源，禁止手抄）。 */',
    'export function declaredTextModelMeta<K extends UpstreamTextModelKey>(modelKey: K): DeclaredUpstreamTextMeta {',
    '  const fact = UPSTREAM_TEXT_MODEL_FACTS[modelKey] as UpstreamTextModelFact | undefined',
    '  if (!fact) return {}',
    '  return {',
    '    ...(fact.textProtocol ? { textProtocol: fact.textProtocol } : {}),',
    '    ...(fact.declareReasoning && fact.reasoning && fact.thinkingLevelMap',
    '      ? { reasoning: true as const, thinkingLevelMap: fact.thinkingLevelMap }',
    '      : {}),',
    '  }',
    '}',
    '',
    "export type UpstreamContextWindowMeasures = 'context-window' | 'max-input-tokens'",
    '',
    'export type UpstreamContextWindowFact = Readonly<{',
    '  piProvider: string | null',
    '  piApi: string | null',
    '  piModelId: string | null',
    '  contextWindow: number | null',
    '  measures: UpstreamContextWindowMeasures | null',
    '  derived: boolean',
    '  source: string',
    '  checkedAt: string',
    '  note: string | null',
    '}>',
    '',
    'export const UPSTREAM_CONTEXT_WINDOWS = {',
    contextWindowEntries,
    '} as const satisfies Readonly<Record<string, UpstreamContextWindowFact>>',
    '',
    'export type UpstreamContextWindowKey = keyof typeof UPSTREAM_CONTEXT_WINDOWS',
    '',
  ].join('\n')
}

function createPiRowReader(piRoot) {
  const fileCache = new Map()
  return (owner, modelKey) => {
    const file = path.join(piRoot, 'dist/providers/data', owner.file)
    if (!fs.existsSync(file)) return undefined
    let parsed = fileCache.get(file)
    if (!parsed) {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      fileCache.set(file, parsed)
    }
    const id = owner.id ?? modelKey
    const group = parsed[owner.api]
    if (!group || typeof group !== 'object') return undefined
    return Object.values(group).find((row) => row?.id === id && row.api === owner.api)
  }
}

export async function generateModelFactsOutputs(root = repoRoot) {
  const piRoot = fs.realpathSync(path.join(root, 'node_modules/@earendil-works/pi-ai'))
  const piPkg = JSON.parse(fs.readFileSync(path.join(piRoot, 'package.json'), 'utf8'))
  const ownerMapPath = path.join(root, OWNER_MAP_REL)
  const ownerMap = JSON.parse(fs.readFileSync(ownerMapPath, 'utf8'))
  const readPiRow = createPiRowReader(piRoot)
  const { facts, errors } = buildUpstreamTextFacts({
    ownerMap,
    readPiRow,
  })
  const { contextWindows, errors: contextWindowErrors } = buildUpstreamContextWindows({
    ownerMap,
    readPiRow,
    textFacts: facts,
  })
  const allErrors = [...errors, ...contextWindowErrors]
  const defaultAssistants = await resolveProductionDefaultAssistants(root)
  for (const target of defaultAssistants) {
    const fact = facts[target.modelKey]
    if (!fact || !isPositiveInteger(fact.contextWindow)) {
      allErrors.push(`default assistant ${target.vendorKey}/${target.modelKey} (${target.role}): missing positive contextWindow in piOwnerMap.json / pi-ai`)
    }
    const cacheRead = target.tokenPricing?.cacheReadPerMTokUsd
    if (typeof cacheRead !== 'number' || !Number.isFinite(cacheRead) || cacheRead < 0) {
      allErrors.push(`default assistant ${target.vendorKey}/${target.modelKey} (${target.role}): missing tokenPricing.cacheReadPerMTokUsd`)
    }
  }
  if (allErrors.length > 0) {
    throw new Error(`Invalid model facts inputs:\n${allErrors.map((e) => `  - ${e}`).join('\n')}`)
  }
  const seedUrl = pathToFileURL(path.join(root, 'electron/catalog/seedBuiltins.ts')).href
  const seedMod = await import(seedUrl)
  const applyBuiltinSeeds = seedMod.applyBuiltinSeeds ?? seedMod.default?.applyBuiltinSeeds
  if (typeof applyBuiltinSeeds !== 'function') {
    throw new Error('Could not load applyBuiltinSeeds from electron/catalog/seedBuiltins.ts')
  }
  const activeBuiltinModels = collectActiveBuiltinModels(applyBuiltinSeeds)
  return {
    [GENERATED_FILE_REL]: renderModelFactsModule({
      piAiVersion: piPkg.version,
      textFacts: facts,
      contextWindows,
    }),
    [GENERATED_BUILTINS_FILE_REL]: renderActiveBuiltinCatalogModule(activeBuiltinModels),
  }
}

export async function main(argv = process.argv.slice(2), root = repoRoot) {
  const check = argv.includes('--check')
  const outputs = await generateModelFactsOutputs(root)
  const relPaths = Object.keys(outputs)
  if (check) {
    const drifted = []
    for (const rel of relPaths) {
      const fullPath = path.join(root, rel)
      if (!fs.existsSync(fullPath)) {
        drifted.push(`${rel}（缺失）`)
        continue
      }
      const actual = fs.readFileSync(fullPath, 'utf8')
      if (actual !== outputs[rel]) drifted.push(rel)
    }
    if (drifted.length > 0) {
      console.error(`✖ 模型事实生成文件已漂移：${drifted.join('、')}`)
      console.error('  → 请运行 pnpm run gen:model-facts 同步更新，禁止手改生成文件。')
      return 1
    }
    console.log(`✅ 模型事实生成同步：${relPaths.join(' + ')} 与 @earendil-works/pi-ai + piOwnerMap.json + curated 种子一致。`)
    return 0
  }
  for (const rel of relPaths) {
    const fullPath = path.join(root, rel)
    fs.mkdirSync(path.dirname(fullPath), { recursive: true })
    fs.writeFileSync(fullPath, outputs[rel], 'utf8')
  }
  console.log(`✅ 已生成 ${relPaths.map((rel) => `${rel}（${outputs[rel].split('\n').length} 行）`).join('，')}`)
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const code = await main()
  if (code !== 0) process.exit(code)
}
