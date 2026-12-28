import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_VLM_MODEL,
  HARD_MAX_COST_USD,
  formatVlmLayoutMarkdown,
  parseBatchedVerdict,
  readImageDimensions,
  runVlmLayoutCheck,
  validateVlmConfig,
} from './vlm-layout-check.mjs'

function makeFakePngBuffer(width = 1280, height = 800) {
  const buf = Buffer.alloc(32)
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  buf.writeUInt32BE(13, 8)
  buf.write('IHDR', 12, 'ascii')
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  return buf
}

function makeVerdictJson(overrides = {}, summary = 'Clean layout') {
  const base = {
    A1: { pass: true, evidence: 'No text overlap' },
    A2: { pass: true, evidence: 'All bars inside viewport' },
    A3: { pass: true, evidence: 'Controls legible' },
    A4: { pass: true, evidence: 'Contrast clear' },
    A5: { pass: true, evidence: 'No broken boxes' },
    ...overrides,
  }
  const overall_pass = Object.values(base).every((item) => item.pass)
  return JSON.stringify({ overall_pass, assertions: base, summary })
}

test('无本机密钥时：0 次网络调用、清晰记 skipped 且标明跳过≠通过', async () => {
  let called = 0
  const report = await runVlmLayoutCheck({
    screenshots: [{ screen: 'library', path: 'library.png', buffer: makeFakePngBuffer() }],
    env: {},
    callVlm: async () => { called += 1; throw new Error('不该被调用') },
  })
  assert.equal(called, 0)
  assert.equal(report.status, 'skipped')
  assert.equal(report.skippedIsNotPass, true)
  assert.equal(report.reason, 'missing_local_api_key')
  const md = formatVlmLayoutMarkdown(report)
  assert.match(md, /跳过 ≠ 通过/)
  assert.match(md, /getBoundingClientRect/)
})

test('护栏 1a：拦截高价或未核价模型（gpt-4o / gemini-3.5-flash）以及超 $0.20 的上限配置', async () => {
  assert.throws(() => validateVlmConfig({ model: 'openai/gpt-4o' }), /不在低成本核价白名单/)
  assert.throws(() => validateVlmConfig({ model: 'google/gemini-3.5-flash' }), /不在低成本核价白名单/)
  assert.throws(() => validateVlmConfig({ model: DEFAULT_VLM_MODEL, maxCostUsd: 0.25 }), /超出硬上限 \$0\.20/)
  assert.throws(() => validateVlmConfig({ model: DEFAULT_VLM_MODEL, maxCostUsd: 0 }), /超出硬上限/)
  assert.equal(validateVlmConfig({ model: DEFAULT_VLM_MODEL, maxCostUsd: HARD_MAX_COST_USD }).model, 'google/gemini-2.5-flash')
})

test('护栏 1b：超 $0.20 预算批次在调用前即熔断（0 次网络请求）', async () => {
  const hugeBatch = Array.from({ length: 40 }, (_, i) => ({
    screen: `screen-${i}`,
    path: `screen-${i}.png`,
    buffer: makeFakePngBuffer(3840, 2160),
  }))
  let calls = 0
  await assert.rejects(
    () => runVlmLayoutCheck({
      screenshots: hugeBatch,
      maxCostUsd: 0.05,
      env: { GEMINI_API_KEY: 'local-test-key' },
      callVlm: async () => { calls += 1; return { text: makeVerdictJson() } },
    }),
    /预估花费 .* 超出单轮上限 \$0\.05，已执行 0 次调用/,
  )
  assert.equal(calls, 0)
})

test('单屏 1 次合批检出 A1 徽章压字与 A2 底栏裁剪，干净屏 0 误报，并披露物理边界护栏', async () => {
  const dims = readImageDimensions(makeFakePngBuffer(1440, 900))
  assert.deepEqual(dims, { width: 1440, height: 900 })

  const callsByScreen = []
  const report = await runVlmLayoutCheck({
    screenshots: [
      { screen: 'clean-canvas', path: 'clean-canvas.png', buffer: makeFakePngBuffer(1280, 800) },
      { screen: 'bug1-pill-overlap', path: 'bug1.png', buffer: makeFakePngBuffer(1280, 800) },
      { screen: 'bug2-bar-clipped', path: 'bug2.png', buffer: makeFakePngBuffer(1280, 800) },
    ],
    env: { NOMI_VLM_LAYOUT_API_KEY: 'local-only-key', NOMI_VLM_LAYOUT_PROVIDER: 'gemini' },
    callVlm: async ({ screen }) => {
      callsByScreen.push(screen)
      if (screen === 'bug1-pill-overlap') {
        return {
          text: makeVerdictJson(
            { A1: { pass: false, evidence: 'Floating status pill overlaps heading text' } },
            'Status pill overlaps title',
          ),
          inputTokens: 1550,
          outputTokens: 180,
        }
      }
      if (screen === 'bug2-bar-clipped') {
        return {
          text: makeVerdictJson(
            { A2: { pass: false, evidence: 'Bottom crop toolbar cut in half at viewport bottom' } },
            'Bottom toolbar clipped',
          ),
          inputTokens: 1550,
          outputTokens: 190,
        }
      }
      return { text: makeVerdictJson(), inputTokens: 1550, outputTokens: 150 }
    },
  })

  // 3 张屏恰好 3 次调用（单屏 5 断言合批，绝不拆成 15 次调用烧钱）
  assert.deepEqual(callsByScreen, ['clean-canvas', 'bug1-pill-overlap', 'bug2-bar-clipped'])
  assert.equal(report.vlmCalls, 3)
  assert.equal(report.status, 'failed')
  assert.equal(report.failedScreens.length, 2)
  assert.deepEqual(report.failedScreens[0], {
    screen: 'bug1-pill-overlap',
    failedAssertions: ['A1'],
    summary: 'Status pill overlaps title',
  })
  assert.deepEqual(report.failedScreens[1], {
    screen: 'bug2-bar-clipped',
    failedAssertions: ['A2'],
    summary: 'Bottom toolbar clipped',
  })
  assert.ok(report.spentCostUsd > 0 && report.spentCostUsd < 0.01)
  assert.equal(report.guardrails.blindSpots.length, 2)

  const md = formatVlmLayoutMarkdown(report)
  assert.match(md, /检出摆错 2 屏/)
  assert.match(md, /bug1-pill-overlap/)
  assert.match(md, /bug2-bar-clipped/)
})

test('损坏或缺断言的 VLM JSON 一律 fail-closed 报错，不静默算过', () => {
  assert.throws(() => parseBatchedVerdict('not-json'), /非法 JSON/)
  assert.throws(() => parseBatchedVerdict(JSON.stringify({ overall_pass: true, assertions: { A1: { pass: true } } })), /断言 A2 缺少布尔值 pass/)
})

test('按提供商严格绑定凭证：不匹配模型在读图和 fetch 前直接拒跑（零跨站回退），双凭证时选对通道', async () => {
  const originalFetch = globalThis.fetch
  const fetchCalls = []
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({
      url: String(url),
      auth: init?.headers?.authorization ?? null,
      redirect: init?.redirect ?? null,
    })
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: makeVerdictJson() }] } }],
        usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 120 },
        choices: [{ message: { content: makeVerdictJson() } }],
        usage: { prompt_tokens: 800, completion_tokens: 120 },
      }),
    }
  }
  try {
    // 1. 仅配 GEMINI_API_KEY 但选 OpenRouter-only 模型（qwen）：读图/fetch 前直接拒跑，0 次 fetch
    await assert.rejects(
      () => runVlmLayoutCheck({
        screenshots: [{ screen: 's1', path: '/Users/fake/abs/s1.png', buffer: makeFakePngBuffer() }],
        model: 'qwen/qwen3-vl-30b-a3b-instruct',
        env: { GEMINI_API_KEY: 'fake-gemini-only-token' },
      }),
      /仅支持 Gemini 的凭证 GEMINI_API_KEY.*拒绝跨站发送/,
    )
    assert.equal(fetchCalls.length, 0)

    // 2. 通用 key 未显式指定 NOMI_VLM_LAYOUT_PROVIDER：拒绝按前缀猜测，0 次 fetch
    await assert.rejects(
      () => runVlmLayoutCheck({
        screenshots: [{ screen: 's1', path: 's1.png', buffer: makeFakePngBuffer() }],
        model: DEFAULT_VLM_MODEL,
        env: { NOMI_VLM_LAYOUT_API_KEY: 'fake-generic-token' },
      }),
      /必须显式指定 NOMI_VLM_LAYOUT_PROVIDER/,
    )
    assert.equal(fetchCalls.length, 0)

    // 3. 双向 BASE_URL 跨站阻断反例：
    // 3a. 残留 OpenRouter 地址 + Gemini 专用凭证 + Gemini 模型 -> 发出前拒绝，0 次 fetch
    await assert.rejects(
      () => runVlmLayoutCheck({
        screenshots: [{ screen: 's1', path: 's1.png', buffer: makeFakePngBuffer() }],
        model: DEFAULT_VLM_MODEL,
        env: {
          GEMINI_API_KEY: 'fake-gemini-token-A',
          NOMI_VLM_LAYOUT_BASE_URL: 'https://openrouter.ai/api/v1/chat/completions',
        },
      }),
      /仅绑定可信接收方 https:\/\/generativelanguage\.googleapis\.com.*已拒绝将它发往 "https:\/\/openrouter\.ai"/,
    )
    assert.equal(fetchCalls.length, 0)

    // 3b. 残留 Gemini 地址 + OpenRouter 专用凭证 + OpenRouter 模型 -> 发出前拒绝，0 次 fetch
    await assert.rejects(
      () => runVlmLayoutCheck({
        screenshots: [{ screen: 's1', path: 's1.png', buffer: makeFakePngBuffer() }],
        model: 'openai/gpt-4o-mini',
        env: {
          OPENROUTER_API_KEY: 'fake-openrouter-token-B',
          NOMI_VLM_LAYOUT_BASE_URL: 'https://generativelanguage.googleapis.com',
        },
      }),
      /仅绑定可信接收方 https:\/\/openrouter\.ai.*已拒绝将它发往 "https:\/\/generativelanguage\.googleapis\.com"/,
    )
    assert.equal(fetchCalls.length, 0)

    // 3c. 任意第三方代理地址 + 专用凭证 -> 拒绝，0 次 fetch
    await assert.rejects(
      () => runVlmLayoutCheck({
        screenshots: [{ screen: 's1', path: 's1.png', buffer: makeFakePngBuffer() }],
        model: DEFAULT_VLM_MODEL,
        env: {
          GEMINI_API_KEY: 'fake-gemini-token-A',
          NOMI_VLM_LAYOUT_BASE_URL: 'https://proxy.example.invalid/vlm',
        },
      }),
      /NOMI_VLM_LAYOUT_CUSTOM_API_KEY/,
    )
    assert.equal(fetchCalls.length, 0)

    // 4. 同时配 GEMINI_API_KEY 与 OPENROUTER_API_KEY，默认域正例：
    // 4a. OpenRouter-only 模型 -> 只带 OpenRouter 凭证去 openrouter.ai 且 redirect:'error'
    const report = await runVlmLayoutCheck({
      screenshots: [{ screen: 's1', path: '/Users/fake/abs/sub/s1.png', buffer: makeFakePngBuffer() }],
      screenshotDir: '/Users/fake/abs',
      model: 'openai/gpt-4o-mini',
      env: {
        GEMINI_API_KEY: 'fake-gemini-token-A',
        OPENROUTER_API_KEY: 'fake-openrouter-token-B',
      },
    })
    assert.equal(fetchCalls.length, 1)
    assert.match(fetchCalls[0].url, /^https:\/\/openrouter\.ai\//)
    assert.equal(fetchCalls[0].auth, 'Bearer fake-openrouter-token-B')
    assert.equal(fetchCalls[0].redirect, 'error')
    assert.equal(report.status, 'passed')
    assert.equal(report.credentialSource, 'OPENROUTER_API_KEY')
    assert.equal(report.provider, 'openrouter')
    // 输出路径绝不含本机绝对路径
    assert.equal(report.results[0].path, 'sub/s1.png')
    assert.ok(!JSON.stringify(report).includes('/Users/'))

    // 4b. 默认 Gemini 模型 -> 只带 Gemini 凭证去 generativelanguage.googleapis.com 且 redirect:'error'
    const geminiReport = await runVlmLayoutCheck({
      screenshots: [{ screen: 's2', path: 's2.png', buffer: makeFakePngBuffer() }],
      model: DEFAULT_VLM_MODEL,
      env: {
        GEMINI_API_KEY: 'fake-gemini-token-A',
        OPENROUTER_API_KEY: 'fake-openrouter-token-B',
      },
    })
    assert.equal(fetchCalls.length, 2)
    assert.match(fetchCalls[1].url, /^https:\/\/generativelanguage\.googleapis\.com\//)
    assert.match(fetchCalls[1].url, /key=fake-gemini-token-A/)
    assert.equal(fetchCalls[1].redirect, 'error')
    assert.equal(geminiReport.status, 'passed')
    assert.equal(geminiReport.provider, 'gemini')

    // 5. 显式自定义通道 + 独立 NOMI_VLM_LAYOUT_CUSTOM_API_KEY（即使壳里有残留专用凭证，也只发送独立凭证且禁跳转）
    const customReport = await runVlmLayoutCheck({
      screenshots: [{ screen: 's3', path: 's3.png', buffer: makeFakePngBuffer() }],
      model: 'openai/gpt-4o-mini',
      env: {
        GEMINI_API_KEY: 'fake-gemini-token-A',
        OPENROUTER_API_KEY: 'fake-openrouter-token-B',
        NOMI_VLM_LAYOUT_PROVIDER: 'openrouter',
        NOMI_VLM_LAYOUT_BASE_URL: 'https://relay.example.test/v1/chat/completions',
        NOMI_VLM_LAYOUT_CUSTOM_API_KEY: 'fake-custom-relay-token-C',
      },
    })
    assert.equal(fetchCalls.length, 3)
    assert.equal(fetchCalls[2].url, 'https://relay.example.test/v1/chat/completions')
    assert.equal(fetchCalls[2].auth, 'Bearer fake-custom-relay-token-C')
    assert.equal(fetchCalls[2].redirect, 'error')
    assert.equal(customReport.status, 'passed')
    assert.equal(customReport.credentialSource, 'NOMI_VLM_LAYOUT_CUSTOM_API_KEY')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('有本机凭证但待检截图为 0 张时绝不报 passed，而是 failed 且 0 次调用', async () => {
  let calls = 0
  const report = await runVlmLayoutCheck({
    screenshots: [],
    env: { GEMINI_API_KEY: 'fake-gemini-token' },
    callVlm: async () => { calls += 1; return { text: makeVerdictJson() } },
  })
  assert.equal(calls, 0)
  assert.equal(report.status, 'failed')
  assert.equal(report.reason, 'no_screenshots_found')
  assert.equal(report.screensChecked, 0)
  const md = formatVlmLayoutMarkdown(report)
  assert.match(md, /0 屏绝不判通过/)
})
