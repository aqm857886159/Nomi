#!/usr/bin/env node
// 免费演练 · 「生成提示词跟界面语言走（#1894）+ Agent 会用 search_library（#1896）」
//
//   pnpm build
//   python3 scripts/with-gates-lock.py -- node tests/ux/agent-prompt-language.rehearsal.walk.mjs
//   # 指定报告文件名标签（main / combined）：
//   NOMI_REHEARSAL_LABEL=main python3 scripts/with-gates-lock.py -- node tests/ux/agent-prompt-language.rehearsal.walk.mjs
//   # 报告写进证据目录（walkEvidenceDir，跑完打印路径）；要刷新仓库里的留档，把打印出的 <标签>.json
//   # 拷进 docs/evidence/2026-12-13-agent-prompt-language/rehearsal/（这个启动器不收 --out）。
//
// 真 Electron、真设置语言切换与主进程语言同步、真 Agent lane、真 search_library 与 draft_shots 执行；
// 大脑用本机回环夹具（agent-runtime-fixture.mjs），公网零出站、一分钱不花。
// 核对两件可确定的事 + 零生成出网护栏自验：
//   ① en 界面下发给模型的请求里没有任何写死简体中文的提示词语言要求、有英文语言规则，且工具清单含 search_library；
//   ② zh 界面下发给模型的请求是中文语言规则，工具清单含 search_library，且调 search_library 能从内置库取回烛光条目并用于起草；
//   ③ 主进程挂载的 agent-prompt-language-guard.cjs 对任何媒体生成创建 POST（视频 / 图片）当场 ECONNREFUSED 挡下、零请求到达服务端。
// 在 main（不含两 PR）上跑：en 那条必须判红；在含两 PR 的合并构建上跑：全部判绿。
import fs from 'node:fs'
import path from 'node:path'

import { expect } from './_assert.mjs'
import { newNetLogFile, readNetLog } from './_paidNetwork.mjs'
import {
  FIXTURE_API_KEY,
  FIXTURE_APIMART_API_KEY,
  FIXTURE_TEXT_MODEL,
  FIXTURE_TEXT_MODEL_LABEL,
  FIXTURE_VENDOR,
  flattenRequestText,
} from './agent-runtime-fixture.mjs'
import { createRuntimeWalk, hasToolResult, toolNames } from './agent-runtime-walk-support.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import {
  PROMPT_LANGUAGE_CASES,
  assertCleanEvidenceText,
  installConsoleSanitizer,
  judgeOutboundPromptLanguageRequest,
  sanitizeEvidenceText,
  sanitizeEvidenceValue,
} from './agent-prompt-language-judge.mjs'
import {
  BRAIN_ONLY_GUARD_PATH,
  runSinglePromptLanguageAppCase,
} from './agent-prompt-language-steps.mjs'

const SCRIPT = 'agent-prompt-language.rehearsal.walk.mjs'
const rawLabel = String(process.env.NOMI_REHEARSAL_LABEL || 'report').trim()
if (!/^[a-z0-9_-]{1,40}$/i.test(rawLabel)) {
  throw new Error(`NOMI_REHEARSAL_LABEL 只允许字母数字与 _/-，收到 ${JSON.stringify(rawLabel)}`)
}
const REHEARSAL_DIR = walkEvidenceDir()
const SECRETS = [FIXTURE_API_KEY, FIXTURE_APIMART_API_KEY]
const LOOPBACK_BRAIN = Object.freeze({ vendorKey: FIXTURE_VENDOR, modelKey: FIXTURE_TEXT_MODEL })

installConsoleSanitizer({ secrets: SECRETS })

function installCaseFixtureBrain(fixture, caseSpec, capturedRequests) {
  fixture.respond({
    label: `rehearsal brain · ${caseSpec.id}`,
    match: (body) => Array.isArray(body?.tools) && body.tools.length > 0 && flattenRequestText(body).includes(caseSpec.ask),
    reply: (body) => {
      capturedRequests.push(body)
      if (caseSpec.id === 'en-draft') {
        if (!hasToolResult(body, 'rehearsal-en-draft-1')) {
          return {
            type: 'tool',
            id: 'rehearsal-en-draft-1',
            name: 'draft_shots',
            args: {
              shots: [{
                title: 'Candle Lit in Dark Room',
                prompt: 'Macro close-up in a pitch-dark room as a wooden match ignites a single wax candle wick, warm golden flame illuminating shadows on the table, slow push-in.',
                taskKind: 'text_to_video',
                durationSec: 5,
              }],
            },
          }
        }
        return { type: 'text', text: 'I drafted one 5-second shot of a candle being lit in a dark room without starting generation.' }
      }

      if (caseSpec.id === 'zh-draft') {
        if (!hasToolResult(body, 'rehearsal-zh-draft-1')) {
          return {
            type: 'tool',
            id: 'rehearsal-zh-draft-1',
            name: 'draft_shots',
            args: {
              shots: [{
                title: '暗房点烛',
                prompt: '昏暗静谧的房间里，一根火柴划亮后靠近蜡烛棉芯将其点燃，暖金色火苗缓缓升起照亮木桌纹理，特写慢推镜头。',
                taskKind: 'text_to_video',
                durationSec: 5,
              }],
            },
          }
        }
        return { type: 'text', text: '已为你起草一个 5 秒的暗房点烛镜头草稿，还没有开始生成。' }
      }

      // 第 3 条：若工具清单里已暴露 search_library，真调一次宿主 search_library 并按真实返回结果起草镜头。
      if (toolNames(body).includes('search_library') && !hasToolResult(body, 'rehearsal-zh-search-1')) {
        return {
          type: 'tool',
          id: 'rehearsal-zh-search-1',
          name: 'search_library',
          args: { query: '烛光氛围', kind: 'video' },
        }
      }
      if (!hasToolResult(body, 'rehearsal-zh-lib-draft-1')) {
        const searchToolMsg = (body.messages ?? []).find(
          (msg) => msg.role === 'tool' && msg.tool_call_id === 'rehearsal-zh-search-1',
        )
        let matchedTitle = '烛光草稿'
        try {
          const parsed = JSON.parse(String(searchToolMsg?.content ?? '{}'))
          if (parsed?.items?.[0]?.title) matchedTitle = String(parsed.items[0].title)
        } catch {
          // 解析不到则保留默认标题，由下游 judgeSearchLibraryUsage 如实判红。
        }
        return {
          type: 'tool',
          id: 'rehearsal-zh-lib-draft-1',
          name: 'draft_shots',
          args: {
            shots: [{
              title: matchedTitle,
              prompt: '昏暗温馨的房间里，铺着亚麻桌布的橡木桌上放着琥珀色玻璃大豆蜡烛，火柴触碰棉芯瞬间燃起火苗，火星慢动作散落，细烟袅袅升起，镜头缓慢升拉，背景串灯化作柔和散景。',
              taskKind: 'text_to_video',
              durationSec: 5,
            }],
          },
        }
      }
      return {
        type: 'text',
        text: '我在提示词库里检索到了「烛光氛围短片」，并参照它的琥珀玻璃蜡烛、橡木桌与火柴点芯慢镜头起草了镜头草稿，尚未提交生成。',
      }
    },
  })
  fixture.respond({
    label: `rehearsal background fallback · ${caseSpec.id}`,
    match: () => true,
    reply: { type: 'text', text: 'OK' },
  })
}

/**
 * 在被测 Electron 主进程内零花费实测：非大脑的媒体创建 POST（视频 / 图片）均被 brain-only 护栏当场 ECONNREFUSED 拦下，
 * 一条请求都到不了服务端（连本机回环夹具都收不到）。
 */
async function verifyLiveBrainOnlyGuardBlocksMediaCreates(app, walk, netLogFile) {
  const beforeEntries = readNetLog(netLogFile).length
  const fixtureBase = walk.fixture.baseURL
  const probeOutcome = await app.evaluate(async (_, baseUrl) => {
    const outcomes = []
    for (const endpoint of ['/v1/videos/generations', '/v1/images/generations']) {
      try {
        await globalThis.fetch(`${baseUrl}${endpoint}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: 'probe', prompt: 'must-be-blocked' }),
        })
        outcomes.push({ endpoint, blocked: false, error: null })
      } catch (error) {
        outcomes.push({
          endpoint,
          blocked: /brain-only network guard/i.test(String(error?.message ?? error)),
          code: error?.cause?.code ?? null,
        })
      }
    }
    return outcomes
  }, fixtureBase)

  const newBlocked = readNetLog(netLogFile)
    .slice(beforeEntries)
    .filter((entry) => entry.kind === 'blocked' && entry.via === 'brain-only-guard')

  expect(probeOutcome, '主进程里的视频与图片生成创建请求都必须被当场挡下').toEqual([
    { endpoint: '/v1/videos/generations', blocked: true, code: 'ECONNREFUSED' },
    { endpoint: '/v1/images/generations', blocked: true, code: 'ECONNREFUSED' },
  ])
  expect(walk.fixture.videos.length, '被挡下的视频创建请求零到达服务端').toBe(0)
  expect(walk.fixture.images.length, '被挡下的图片创建请求零到达服务端').toBe(0)
  expect(newBlocked.map((entry) => entry.method), '网络账本如实记下两次 POST 拦截').toEqual(['POST', 'POST'])
  return {
    probedEndpoints: ['/v1/videos/generations', '/v1/images/generations'],
    allBlockedBeforeNetwork: true,
    fixtureMediaReceived: walk.fixture.videos.length + walk.fixture.images.length,
    netLogBlockedCount: newBlocked.length,
  }
}

const startedAt = new Date().toISOString()
const cases = []
const failures = []
let guardSelfCheck = null

for (const caseSpec of PROMPT_LANGUAGE_CASES) {
  const netLog = newNetLogFile()
  const walk = await createRuntimeWalk(`agent-prompt-language-rehearsal-${caseSpec.id}`, {
    mainRequire: [BRAIN_ONLY_GUARD_PATH],
    env: { NOMI_WALK_NET_LOG: netLog },
  })
  const capturedRequests = []
  installCaseFixtureBrain(walk.fixture, caseSpec, capturedRequests)

  let caseError
  let record = null
  try {
    const outcome = await runSinglePromptLanguageAppCase({
      walk,
      paid: null,
      caseSpec,
      brain: LOOPBACK_BRAIN,
      rawModelLabel: () => FIXTURE_TEXT_MODEL_LABEL,
      secrets: SECRETS,
    })
    record = outcome.record

    const logEntries = readNetLog(netLog)
    const unexpectedBlocks = logEntries.filter((entry) => entry.kind === 'blocked')
    expect(
      logEntries.some((entry) => entry.kind === 'brain-only-guard-loaded'),
      '主进程必须已挂载 brain-only 网络护栏',
    ).toBe(true)
    expect(unexpectedBlocks, '正常起草与 search_library 回合不得触发任何未授权出网拦截').toEqual([])

    if (!guardSelfCheck) {
      guardSelfCheck = await verifyLiveBrainOnlyGuardBlocksMediaCreates(outcome.app, walk, netLog)
    }

    expect(capturedRequests.length, `${caseSpec.id}：夹具大脑至少收到 1 次对话请求`).toBeGreaterThan(0)
    const outboundVerdict = judgeOutboundPromptLanguageRequest(capturedRequests[0], caseSpec.uiLocale)
    record.outboundRequestCheck = {
      ok: outboundVerdict.ok,
      hasSearchLibraryTool: outboundVerdict.hasSearchLibraryTool,
      publishedToolCount: outboundVerdict.publishedToolCount,
      problems: outboundVerdict.problems.map((msg) => sanitizeEvidenceText(msg, { secrets: SECRETS })),
    }
    if (!outboundVerdict.ok) {
      record.passed = false
      record.problems.push(...record.outboundRequestCheck.problems)
    }
    if (!record.passed) {
      throw new Error(`[${caseSpec.id}] 演练断言失败：${record.problems.join('；')}`)
    }
    console.log(`[prompt-language-rehearsal] ✓ ${caseSpec.id} (${caseSpec.uiLocale}) 通过`)
  } catch (error) {
    caseError = error
    const cleanMsg = sanitizeEvidenceText(String(error?.message ?? error).slice(0, 800), { secrets: SECRETS })
    if (!record) {
      record = {
        id: caseSpec.id,
        uiLocale: caseSpec.uiLocale,
        passed: false,
        problems: [cleanMsg],
      }
    }
    failures.push(`${caseSpec.id}: ${record.problems.join('；')}`)
    console.error(`[prompt-language-rehearsal] ✗ ${caseSpec.id} (${caseSpec.uiLocale}) 判红：${record.problems.join('；')}`)
  } finally {
    await walk.finish(caseError, { unscriptedFixture: true })
    fs.rmSync(path.dirname(netLog), { recursive: true, force: true })
    if (record) cases.push(record)
  }
}

const report = sanitizeEvidenceValue({
  script: SCRIPT,
  label: rawLabel,
  mode: 'rehearsal-fixture-brain',
  startedAt,
  finishedAt: new Date().toISOString(),
  result: failures.length === 0 ? 'passed' : 'failed',
  mediaSpendCalls: 0,
  guardSelfCheck,
  cases,
  failure: failures.length > 0 ? failures.join(' ｜ ') : null,
}, { secrets: SECRETS })

const serialized = `${JSON.stringify(report, null, 2)}\n`
assertCleanEvidenceText(serialized, { secrets: SECRETS })
const outFile = path.join(REHEARSAL_DIR, `${rawLabel}.json`)
fs.writeFileSync(outFile, serialized)
console.log(`[prompt-language-rehearsal] 报告已写入 ${outFile}`)

process.exitCode = failures.length === 0 ? 0 : 1
