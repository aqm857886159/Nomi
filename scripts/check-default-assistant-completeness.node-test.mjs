import 'tsx'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  evaluateDefaultAssistantCapabilities,
  evaluateDefaultAssistantCompleteness,
  main,
  resolveProductionDefaultAssistants,
  validateDefaultAssistantEvidence,
} from './check-default-assistant-completeness.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function completeFixture() {
  return {
    defaults: [
      {
        role: 'fresh-install',
        vendorKey: 'apimart',
        vendorProviderKind: 'openai-compatible',
        modelKey: 'gemini-4-neon',
        tokenPricing: { inputPerMTokUsd: 2.4, outputPerMTokUsd: 12, cacheReadPerMTokUsd: 0.12 },
        meta: { textProtocol: 'google-generative-ai', supportsImageInput: true, supportsToolCalls: true },
      },
    ],
    ownerModels: {
      'gemini-4-neon': {
        file: 'google.json',
        api: 'google-generative-ai',
        declareReasoning: true,
        thinkingProbe: {
          checkedAt: '2026-12-26',
          evidence: 'docs/evidence/2026-12-26-chat-thinking-levels/eval-single.json',
          levels: ['low', 'high'],
        },
        rulerBaseline: {
          checkedAt: '2026-12-26',
          evidence: 'docs/evidence/2026-12-26-ruler/baseline.json',
          metrics: {
            firstReplyMs: 1800,
            totalMs: 42000,
            turns: 7,
            costUsd: 0.42,
            cacheHitRate: 0.82,
          },
        },
      },
    },
    textFacts: {
      'gemini-4-neon': {
        declareReasoning: true,
        reasoning: true,
        reasoningLevels: ['low', 'medium', 'high', 'xhigh'],
        offToken: null,
        thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: null },
        textProtocol: 'google-generative-ai',
        inputModalities: ['text', 'image'],
        contextWindow: 1_048_576,
        maxOutputTokens: 65_536,
      },
    },
  }
}

test('生产选型可发现默认助手候选，且不把仓库现状锁死为必须报红', async () => {
  const defaults = await resolveProductionDefaultAssistants(repoRoot)
  assert.ok(defaults.length >= 1, '应通过真实生产种子与选型器解析出默认助手模型')
  for (const row of defaults) {
    assert.ok(row.vendorKey && row.modelKey, `默认助手缺少 vendorKey/modelKey: ${JSON.stringify(row)}`)
    assert.ok(
      row.role.includes('fresh-install') || row.role.includes('existing-install'),
      `默认助手角色异常: ${row.role}`,
    )
  }
})

test('CLI 独立运行返回结构化 JSON，且退出码与 report.ok 严格一致（不锁死真仓必须为红）', () => {
  const scriptPath = path.join(repoRoot, 'scripts/check-default-assistant-completeness.mjs')
  const res = spawnSync(process.execPath, [scriptPath, '--json'], { cwd: repoRoot, encoding: 'utf8' })
  assert.ok(res.status === 0 || res.status === 1, `期望退出码 0 或 1，实际 ${String(res.status)}\nstderr=${res.stderr}`)
  const parsed = JSON.parse(res.stdout)
  assert.equal(typeof parsed.ok, 'boolean')
  assert.equal(res.status, parsed.ok ? 0 : 1, 'CLI 退出码必须严格等于 parsed.ok ? 0 : 1')
  assert.ok(Array.isArray(parsed.results) && parsed.results.length >= 1)
  assert.equal(parsed.errors.length === 0, parsed.ok)
  for (const row of parsed.results) {
    assert.ok(
      row.checks?.contextWindow &&
      row.checks?.maxOutputTokens &&
      row.checks?.cacheReadPrice &&
      row.checks?.thinkingLevel &&
      row.checks?.vision &&
      row.checks?.strictToolCalling &&
      row.checks?.rulerBaseline,
    )
  }
})

test('main() 在合成正例返回 0（绿），在缺任意一项的合成反例返回 1（红）', async () => {
  const originalLog = console.log
  const originalError = console.error
  const logs = []
  console.log = (...args) => logs.push(args.join(' '))
  console.error = () => {}
  try {
    const okCode = await main(['--json'], repoRoot, {
      check: async () => evaluateDefaultAssistantCompleteness(completeFixture()),
    })
    assert.equal(okCode, 0)
    assert.equal(JSON.parse(logs.at(-1)).ok, true)

    const incomplete = completeFixture()
    delete incomplete.ownerModels['gemini-4-neon'].rulerBaseline
    const failCode = await main(['--json'], repoRoot, {
      check: async () => evaluateDefaultAssistantCompleteness(incomplete),
    })
    assert.equal(failCode, 1)
    assert.equal(JSON.parse(logs.at(-1)).ok, false)
  } finally {
    console.log = originalLog
    console.error = originalError
  }
})

test('合法正例：窗口、缓存价、思考档登记+实测、尺子基线四项齐全时必须绿', () => {
  const report = evaluateDefaultAssistantCompleteness(completeFixture())
  assert.equal(report.ok, true, `正例不应报错：${report.errors.join('; ')}`)
  assert.deepEqual(report.errors, [])
  assert.equal(report.results.length, 1)
  assert.equal(report.results[0].ok, true)
})

test('四项缺任一项都必须红：窗口 / 缓存价 / 思考档登记或实测 / 尺子基线逐一反例', () => {
  // 1) 缺窗口
  const noWindow = completeFixture()
  noWindow.textFacts['gemini-4-neon'].contextWindow = null
  const r1 = evaluateDefaultAssistantCompleteness(noWindow)
  assert.equal(r1.ok, false)
  assert.equal(r1.results[0].checks.contextWindow.ok, false)

  // 2) 缺缓存读价
  const noCache = completeFixture()
  delete noCache.defaults[0].tokenPricing.cacheReadPerMTokUsd
  const r2 = evaluateDefaultAssistantCompleteness(noCache)
  assert.equal(r2.ok, false)
  assert.equal(r2.results[0].checks.cacheReadPrice.ok, false)

  // 3a) declareReasoning=false
  const noDeclare = completeFixture()
  noDeclare.textFacts['gemini-4-neon'].declareReasoning = false
  const r3a = evaluateDefaultAssistantCompleteness(noDeclare)
  assert.equal(r3a.ok, false)
  assert.equal(r3a.results[0].checks.thinkingLevel.ok, false)

  // 3b) thinkingLevelMap 为 null
  const nullMap = completeFixture()
  nullMap.textFacts['gemini-4-neon'].thinkingLevelMap = null
  const r3b = evaluateDefaultAssistantCompleteness(nullMap)
  assert.equal(r3b.ok, false)
  assert.equal(r3b.results[0].checks.thinkingLevel.ok, false)

  // 3c) offToken 未显式声明（undefined）
  const undefOff = completeFixture()
  undefOff.textFacts['gemini-4-neon'].offToken = undefined
  const r3c = evaluateDefaultAssistantCompleteness(undefOff)
  assert.equal(r3c.ok, false)
  assert.equal(r3c.results[0].checks.thinkingLevel.ok, false)

  // 3d) 缺 thinkingProbe 实测记录
  const noProbe = completeFixture()
  delete noProbe.ownerModels['gemini-4-neon'].thinkingProbe
  const r3d = evaluateDefaultAssistantCompleteness(noProbe)
  assert.equal(r3d.ok, false)
  assert.equal(r3d.results[0].checks.thinkingLevel.ok, false)

  // 3e) thinkingProbe 点名了该模型不支持的档位
  const badProbeLevel = completeFixture()
  badProbeLevel.ownerModels['gemini-4-neon'].thinkingProbe.levels = ['low', 'max']
  const r3e = evaluateDefaultAssistantCompleteness(badProbeLevel)
  assert.equal(r3e.ok, false)
  assert.equal(r3e.results[0].checks.thinkingLevel.ok, false)

  // 4) 缺 rulerBaseline
  const noRuler = completeFixture()
  delete noRuler.ownerModels['gemini-4-neon'].rulerBaseline
  const r4 = evaluateDefaultAssistantCompleteness(noRuler)
  assert.equal(r4.ok, false)
  assert.equal(r4.results[0].checks.rulerBaseline.ok, false)

  // 5) 换成未登记的新默认模型 → 必须红
  const swapped = completeFixture()
  swapped.defaults[0].modelKey = 'unregistered-model'
  const r5 = evaluateDefaultAssistantCompleteness(swapped)
  assert.equal(r5.ok, false)
  assert.equal(r5.results[0].checks.contextWindow.ok, false)
  assert.equal(r5.results[0].checks.thinkingLevel.ok, false)
  assert.equal(r5.results[0].checks.rulerBaseline.ok, false)
})

test('validateDefaultAssistantEvidence 拦截伪造日期、空证据、非法档位与越界尺子指标', () => {
  const bad = validateDefaultAssistantEvidence('gemini-4-neon', {
    thinkingProbe: { checkedAt: '2026-02-30', evidence: 'short', levels: ['off', 'high'] },
    rulerBaseline: {
      checkedAt: '2026-12-26',
      evidence: 'docs/evidence/2026-12-26-ruler/baseline.json',
      metrics: { firstReplyMs: 0, totalMs: -1, turns: 1.5, costUsd: -0.1, cacheHitRate: 1.2 },
    },
  })
  assert.equal(bad.thinkingProbe, null)
  assert.equal(bad.rulerBaseline, null)
  assert.ok(bad.errors.some((e) => e.includes('thinkingProbe.checkedAt')))
  assert.ok(bad.errors.some((e) => e.includes('thinkingProbe.evidence')))
  assert.ok(bad.errors.some((e) => e.includes('thinkingProbe.levels')))
  assert.ok(bad.errors.some((e) => e.includes('firstReplyMs')))
  assert.ok(bad.errors.some((e) => e.includes('totalMs')))
  assert.ok(bad.errors.some((e) => e.includes('turns')))
  assert.ok(bad.errors.some((e) => e.includes('costUsd')))
  assert.ok(bad.errors.some((e) => e.includes('cacheHitRate')))
})

test('evaluateDefaultAssistantCapabilities 守住全部五维能力注册（窗口 / 输出上限 / 思考 / 读图 / 严格工具调用）', () => {
  const okReport = evaluateDefaultAssistantCapabilities(completeFixture())
  assert.equal(okReport.ok, true, `正例不应报错：${okReport.errors.join('; ')}`)
  assert.equal(okReport.results[0].checks.strictToolCalling.resolution?.supported, true)

  // 缺 maxOutputTokens -> 红
  const noMaxOut = completeFixture()
  noMaxOut.textFacts['gemini-4-neon'].maxOutputTokens = null
  const rOut = evaluateDefaultAssistantCapabilities(noMaxOut)
  assert.equal(rOut.ok, false)
  assert.equal(rOut.results[0].checks.maxOutputTokens.ok, false)

  // 缺显式 supportsImageInput -> 红
  const noVisionDecl = completeFixture()
  delete noVisionDecl.defaults[0].meta.supportsImageInput
  const rVis1 = evaluateDefaultAssistantCapabilities(noVisionDecl)
  assert.equal(rVis1.ok, false)
  assert.equal(rVis1.results[0].checks.vision.ok, false)

  // 声明 supportsImageInput: true 但上游 inputModalities 仅 text -> 红
  const visionConflict = completeFixture()
  visionConflict.textFacts['gemini-4-neon'].inputModalities = ['text']
  const rVis2 = evaluateDefaultAssistantCapabilities(visionConflict)
  assert.equal(rVis2.ok, false)
  assert.equal(rVis2.results[0].checks.vision.ok, false)

  // 缺显式 supportsToolCalls: true -> 红
  const noTools = completeFixture()
  delete noTools.defaults[0].meta.supportsToolCalls
  const rTools1 = evaluateDefaultAssistantCapabilities(noTools)
  assert.equal(rTools1.ok, false)
  assert.equal(rTools1.results[0].checks.strictToolCalling.ok, false)

  // compat.supportsStrictMode 非布尔 -> 红
  const badStrict = completeFixture()
  badStrict.defaults[0].meta.compat = { supportsStrictMode: 'yes' }
  const rTools2 = evaluateDefaultAssistantCapabilities(badStrict)
  assert.equal(rTools2.ok, false)
  assert.equal(rTools2.results[0].checks.strictToolCalling.ok, false)

  // reasoning=true 且 declareReasoning=false（如 deepseek-v4-pro）有 thinkingProbe 放行，缺 probe 必红
  const suppressed = completeFixture()
  suppressed.defaults[0].modelKey = 'deepseek-v4-pro'
  suppressed.defaults[0].meta = { supportsImageInput: false, supportsToolCalls: true }
  suppressed.ownerModels = {
    'deepseek-v4-pro': {
      file: 'deepseek.json',
      api: 'openai-completions',
      declareReasoning: false,
      thinkingProbe: { checkedAt: '2026-12-27', evidence: 'APIMart live probe (#350): high vs max', levels: ['high', 'max'] },
    },
  }
  suppressed.textFacts = {
    'deepseek-v4-pro': {
      declareReasoning: false,
      reasoning: true,
      reasoningLevels: ['off', 'high', 'max'],
      offToken: undefined,
      thinkingLevelMap: { minimal: null, low: null, medium: null, high: 'high', max: 'max' },
      textProtocol: null,
      inputModalities: ['text'],
      contextWindow: 1_000_000,
      maxOutputTokens: 384_000,
    },
  }
  const rSuppressedOk = evaluateDefaultAssistantCapabilities(suppressed)
  assert.equal(rSuppressedOk.ok, true, `已实测的受限推理默认模型应通过：${rSuppressedOk.errors.join('; ')}`)
  assert.equal(rSuppressedOk.results[0].checks.strictToolCalling.resolution?.supported, false)

  delete suppressed.ownerModels['deepseek-v4-pro'].thinkingProbe
  const rSuppressedNoProbe = evaluateDefaultAssistantCapabilities(suppressed)
  assert.equal(rSuppressedNoProbe.ok, false)
  assert.equal(rSuppressedNoProbe.results[0].checks.thinkingLevel.ok, false)
})
