// P2 三案回放（Arch Wave W0-B）：验证 model-facts-single-source ESLint 规则真挂在 eslint.config.mjs 上，
// 能拦住手写 thinkingLevelMap、重复 VendorAuthType（含漏写 'query' 的 3 项变体）与手抄思考档位列表，
// 同时不误伤合法窄联合（'none' | 'bearer'）、图片质量档位（low..max 无 off/minimal）与生成产物本身。
import assert from 'node:assert/strict'
import path from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'
import { MODEL_FACTS_RULE_ID } from './model-facts-single-source.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const eslint = new ESLint({ cwd: REPO_ROOT })

async function lintRule(relativePath, source) {
  const [result] = await eslint.lintText(source, { filePath: path.join(REPO_ROOT, relativePath) })
  return result.messages.filter((message) => message.ruleId === MODEL_FACTS_RULE_ID)
}

describe('model-facts-single-source ESLint rule (P2 three-case replay)', () => {
  it('catches handwritten thinkingLevelMap object literals in production files', async () => {
    const messages = await lintRule(
      'electron/catalog/rogueTextSeed.ts',
      'export const meta = { reasoning: true, thinkingLevelMap: { off: "none", high: "high" } }\n',
    )
    assert.equal(messages.length, 1)
    assert.match(messages[0].message, /thinkingLevelMap/)
  })

  it('catches duplicated VendorAuthType unions (both full 4-way and dropped-query 3-way) and arrays', async () => {
    const fullUnion = await lintRule(
      'src/ui/onboarding/rogueAuth.ts',
      'export type RogueAuth = "none" | "bearer" | "x-api-key" | "query"\n',
    )
    assert.equal(fullUnion.length, 1)
    assert.match(fullUnion[0].message, /VendorAuthType/)

    const droppedQueryUnion = await lintRule(
      'src/ui/onboarding/rogueAuthMissingQuery.ts',
      'export type RogueAuth = "none" | "bearer" | "x-api-key"\n',
    )
    assert.equal(droppedQueryUnion.length, 1)
    assert.match(droppedQueryUnion[0].message, /VendorAuthType/)

    const authArray = await lintRule(
      'electron/providerAdapter/rogueValidator.ts',
      'export const AUTH = ["none", "bearer", "x-api-key", "query"] as const\n',
    )
    assert.equal(authArray.length, 1)
    assert.match(authArray[0].message, /VendorAuthType/)
  })

  it('catches duplicated thinking-level literal arrays and unions', async () => {
    const arrayCase = await lintRule(
      'electron/shared/agentLane/rogueLevels.ts',
      'export const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const\n',
    )
    assert.equal(arrayCase.length, 1)
    assert.match(arrayCase[0].message, /GENERATED_THINKING_LEVELS/)

    const unionCase = await lintRule(
      'src/workbench/ai/rogueThinking.ts',
      'export type RogueLevel = "off" | "low" | "medium" | "high"\n',
    )
    assert.equal(unionCase.length, 1)
    assert.match(unionCase[0].message, /GENERATED_THINKING_LEVELS/)
  })

  it('does not false-positive legitimate neighbors (narrowed 2-way auth, image quality options, generated file, contract owner)', async () => {
    // 1. Narrowed custom-call draft auth ('none' | 'bearer')
    assert.deepEqual(
      await lintRule('electron/catalog/customCallDraft.ts', 'export type DraftAuth = "none" | "bearer"\n'),
      [],
    )
    // 2. Image quality options (low..max without off/minimal)
    assert.deepEqual(
      await lintRule('electron/shared/modelArchetypes/gptImage26.ts', 'export const QUALITY = ["low", "medium", "high", "xhigh", "max"] as const\n'),
      [],
    )
    // 3. Generated file itself is exempt
    assert.deepEqual(
      await lintRule('electron/shared/modelFacts.generated.ts', 'export const X = { thinkingLevelMap: { off: "none" } }\n'),
      [],
    )
    // 4. Single literal contract owner for VENDOR_AUTH_TYPES is exempt
    assert.deepEqual(
      await lintRule('electron/shared/contracts/modelAccessCapabilities.ts', 'export const VENDOR_AUTH_TYPES = ["none", "bearer", "x-api-key", "query"] as const\n'),
      [],
    )
    // 5. Importing canonical symbols passes cleanly
    assert.deepEqual(
      await lintRule(
        'electron/catalog/cleanConsumer.ts',
        'import type { VendorAuthType } from "../shared/catalog/vendorAuth"\nexport const kind = (a: VendorAuthType) => a\n',
      ),
      [],
    )
  })
})
