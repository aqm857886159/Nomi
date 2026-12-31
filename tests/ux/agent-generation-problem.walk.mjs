#!/usr/bin/env node
// 真实场景复现（2026-11-08）：用户原话「很多时候我们参数不合法什么的，没有最后有一个错误码，或者说分析码
// 以及下一步该怎么办这些东西」；截图里 Agent 面板那一行是「起草镜头卡 ⊘2 这一步没做成（generation_input_invalid）」。
//
// 现场：用户在画布面板里让 Agent 起草镜头，Agent 点名的模型 / 比例宿主收不了，被拒。修之前，点名的模型不存在
// 和真没配默认模型，都说「这个模型不接受这组参数，这一步没有执行。」；比例错误另有字段行，但展开体仍用笼统句。
// 模型那边更糟：点名的 id 不存在时它读到「没有配置可用的图片模型」，
// 于是去劝用户「先去设置里选默认模型」（39 题轨迹里 9 次）。
//
// 这条走查按真人的手法走（一个窗口、只点界面、对话模型从下拉里选），零额度：对话模型是 loopback 夹具，
// 工具调用真实走生产起草路径。用 39 题里出现的模型名和三类拒绝意图适配现行工具：
//   A unknown_model    —— 点名 doubao-seedream-5-0-pro@volcengine（不带日期后缀；P07）；
//   B ratio_not_in_mode —— 21:9 现在会就近取横向比例，改用目录没有的 ultrawide 宽幅别名触发同一种拒绝；
//   C no_default_model  —— 镜头没点名模型，用户也没存默认图片模型。
// 每种拒收一回合；修后再跑自动选时脚本模型显式点名的成功回合。它证明链路，不证明真实模型会选。
//
// 参考超量（reference_over_capacity）**真走不到**：生产的起草路径今天没有一处在起草时按模式上限拒参考
// （注册表清单的 `assetInputSchema.references` 不带 max，`admitPlanCandidate` 那条检查在生产里走不到），
// 超量要到提交那一步才由供应商适配器拒。所以修前 / 修后最后各加一组**夹具图**：关掉 App，把 A 那一回合
// 写进 lane 转录的失败信封里的原因改写成「参考最多 4 个」，冷启动重开，让真面板照转录渲染。文件名和画面
// 都标「夹具 / FIXTURE」——它证的是面板读到这个原因时说什么，不证生产会抛它（那一条由单测证）。
//
// 用法：GENPROBLEM_REPLAY=before node tests/ux/agent-generation-problem.walk.mjs   （最新 main 的构建上）
//       node tests/ux/agent-generation-problem.walk.mjs                            （修后，缺省）
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { clickOrFail, expect, proveProbe } from './_assert.mjs'
import { laneMessages, readLaneTranscripts } from './agent-lane-observer.mjs'
import { FIXTURE_TEXT_MODEL_LABEL, flattenRequestText } from './agent-runtime-fixture.mjs'
import {
  ASSISTANT_MESSAGE,
  CANVAS_PANEL,
  COMPOSER_MODEL,
  MODEL_POPOVER,
  FAILED_TOOL,
  PROCESS,
  TOOL_ERROR,
  TOOL_GROUP,
  TOOL_RECEIPT,
  chooseAssistantModel,
  createRuntimeWalk,
  isolatedRuntimeHome,
  hasToolResult,
  openCanvas,
  openProcess,
  readProject,
  recorded,
  sendCanvas,
  waitForV4TurnIdle,
} from './agent-runtime-walk-support.mjs'
import { switchAppLocale } from './_permissionTiersPaidSteps.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'

const MODE = process.env.GENPROBLEM_REPLAY === 'before' ? 'before' : 'after'

function recordSecurityAgents(stage) {
  if (process.platform !== 'darwin') return
  const result = spawnSync('pgrep', ['-x', 'SecurityAgent'], { encoding: 'utf8' })
  expect([0, 1], 'SecurityAgent 进程检查成功').toContain(result.status)
  console.log(`[security-agent] ${stage}: ${result.stdout.trim() || 'none'}`)
}

const CASES = [
  {
    key: 'unknown_model',
    // 面板只说「没有这个模型」，不给最接近的 id（那是 Agent 写错了，它自己换）；模型正文说「不在目录里 + 最接近的那个」。
    panelKey: 'agentToolFailure.problemUnknownModel',
    modelReads: /doubao-seedream-5-0-pro@volcengine is not in the model list[\s\S]*Use one of: ([^\s@]+)@([^\s.]+)\./,
    ask: 'GENPROB_UNKNOWN：用 Seedream 5.0 Pro 起草一镜「窗台橘猫」海报，先不生成。',
    done: 'GENPROB_UNKNOWN_DONE：这一镜没起草成。',
    args: { media: 'image', model: 'doubao-seedream-5-0-pro@volcengine', shots: [{
      title: '设定·午后窗台',
      prompt: '午后斜阳洒进窗户的室内窗台，一只橘白相间的短毛猫慵懒地趴在窗台上，暖黄色调，柔和自然光。',
    }] },
  },
  {
    key: 'ratio_not_in_mode',
    panelKey: 'agentToolFailure.problemRatioNotOffered',
    modelReads: /cannot make ultrawide/,
    ask: 'GENPROB_RATIO：用 Z-Image Turbo 起草一张 ultrawide 的「海边灯塔」宽幅图，先不生成。',
    done: 'GENPROB_RATIO_DONE：这一镜没起草成。',
    args: { media: 'image', model: 'z-image-turbo@apimart', aspectRatio: 'ultrawide', shots: [{
      title: '海边灯塔',
      prompt: '深夜海岸，一座白墙红纹的灯塔矗立在岩礁上，光柱扫过漆黑海面，冷蓝夜雾。',
    }] },
  },
  {
    key: 'no_default_model',
    panelKey: 'agentToolFailure.problemNoDefaultImage',
    modelReads: /No image model was named and the user has no default image model/,
    ask: 'GENPROB_NODEFAULT：起草一镜「雪夜木屋」，先不生成。',
    done: 'GENPROB_NODEFAULT_DONE：这一镜没起草成。',
    args: { media: 'image', shots: [{
      title: '木屋·雪夜暖灯',
      prompt: '夜晚细雪，一座小木屋窗户透出暖黄色灯光，烟囱飘出白烟，周围是银装素裹的松树林。',
    }] },
  },
]
const AUTOPICK_ASK = 'GENPROB_AUTOPICK：用你认为合适的模型起草一镜「雪夜木屋」，只起草，不生成。'
const AUTOPICK_DONE = '我选了 Z-Image Turbo，已起草「雪夜木屋」，还没有生成。'
const callId = (key) => `genprob-${key}`

const lastUserText = (body) => {
  const users = (body.messages ?? []).filter((message) => message.role === 'user')
  const last = users[users.length - 1]
  if (!last) return ''
  if (typeof last.content === 'string') return last.content
  return (Array.isArray(last.content) ? last.content : []).filter((part) => part?.type === 'text').map((part) => part.text).join('\n')
}
const toolText = (body, id) => (body.messages ?? [])
  .filter((message) => message.role === 'tool' && message.tool_call_id === id)
  .map((message) => (typeof message.content === 'string' ? message.content : JSON.stringify(message.content)))
  .join('\n')

recordSecurityAgents('before fixture encryption')
const walk = await createRuntimeWalk(`generation-problem-${MODE}`, { generationProvider: 'apimart', env: isolatedRuntimeHome() })
let failure
try {
  recordSecurityAgents('before first app launch')
  let { win } = await walk.start({ first: true })
  const { projectId, projectRoot, name } = await walk.newProject()
  await openCanvas(win)
  await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL, CANVAS_PANEL)
  const consent = win.getByRole('button', { name: '不分享', exact: true }).first()
  if (await consent.isVisible().catch(() => false)) await consent.click()
  const panel = win.locator(CANVAS_PANEL)

  // 夹具模型的策略：按**最后一条用户消息**认是哪一回合；没读到拒收就发一次 add_shots，读到了就收尾。
  const seen = {}
  let finishAutopick
  const autopicked = new Promise(resolve => { finishAutopick = resolve })
  const settles = {}
  const settled = Object.fromEntries(CASES.map((item) => [item.key, new Promise((resolve) => { settles[item.key] = resolve })]))
  walk.fixture.respond({
    label: 'scripted model: one add_shots per turn, then report refusal or the chosen display name',
    match: (body) => CASES.some((item) => lastUserText(body).includes(item.ask)) || lastUserText(body).includes(AUTOPICK_ASK),
    reply: (body) => {
      if (lastUserText(body).includes(AUTOPICK_ASK)) {
        const id = 'genprob-autopick'
        if (hasToolResult(body, id)) {
          seen.autopick = toolText(body, id)
          finishAutopick(true)
          return { type: 'text', text: AUTOPICK_DONE }
        }
        expect(flattenRequestText(body), '实时提示已要求 Agent 点名并报显示名').toContain('无默认从可用目录里挑并在回话里用显示名告诉用户挑了谁')
        return { type: 'tool', id, name: 'add_shots', args: { media: 'image', model: 'z-image-turbo@apimart', shots: [{
          title: '雪夜木屋', prompt: '夜晚细雪，木屋窗户透出暖黄色灯光，四周是松树林。',
        }] } }
      }
      const item = CASES.find((candidate) => lastUserText(body).includes(candidate.ask))
      const id = callId(item.key)
      if (hasToolResult(body, id)) {
        seen[item.key] = toolText(body, id)
        settles[item.key](true)
        return { type: 'text', text: item.done }
      }
      return { type: 'tool', id, name: 'add_shots', args: item.args }
    },
  })

  for (const [index, item] of CASES.entries()) {
    await sendCanvas(win, item.ask)
    await recorded(settled[item.key], `${item.key}: the scripted model reads the refusal`, 120_000)
    await waitForV4TurnIdle(win, { panel: CANVAS_PANEL, settledBy: panel.locator(ASSISTANT_MESSAGE).last() })
    await expect(panel.locator(ASSISTANT_MESSAGE).last()).toContainText(item.done.split('：', 1)[0])
    const processRow = panel.locator(PROCESS).last()
    await openProcess(processRow, `${item.key}：点开没成的那一行`)
    const row = MODE === 'before'
      ? panel.locator(TOOL_GROUP).or(panel.locator(`${TOOL_RECEIPT}[data-status="output-error"]`)).last()
      : processRow.locator(FAILED_TOOL)
    await proveProbe(row, `${item.key} 的失败行`)
    const reason = MODE === 'before' ? row : row.locator(TOOL_ERROR)
    await expect(reason).toBeVisible()
    await expect(reason).toContainText(uiText('zh-CN', MODE === 'before' ? 'agentToolFailure.generation_input_invalid' : item.panelKey))
    if (MODE === 'before') await clickOrFail(row.locator(':scope > summary'), `${item.key}：展开失败详情`)
    if (MODE === 'after' && item.key === 'no_default_model') {
      await expect(row).not.toContainText('在模型菜单选一个具体模型')
    }
    await walk.snap(`${MODE}-0${index + 1}-zh-${item.key}`)
    await switchAppLocale(win, 'en')
    if (MODE === 'after') await openProcess(processRow)
    await expect(reason).toBeVisible()
    await expect(reason).toContainText(uiText('en', MODE === 'before' ? 'agentToolFailure.generation_input_invalid' : item.panelKey))
    if (MODE === 'after' && item.key === 'no_default_model') {
      await expect(row).not.toContainText('Pick a specific model in the model menu')
    }
    await walk.snap(`${MODE}-0${index + 1}-en-${item.key}`)
    await switchAppLocale(win, 'zh-CN')
  }

  const nodes = (await readProject(win, projectId)).payload.generationCanvas.nodes
  const results = readLaneTranscripts(projectRoot).flatMap(laneMessages)
    .filter((message) => message.role === 'toolResult' && String(message.toolCallId).startsWith('genprob-'))
  const rows = await panel.locator(`${TOOL_RECEIPT}, ${TOOL_GROUP}`).evaluateAll((elements) => elements.map((element) => ({
    block: element.getAttribute('data-v4-block'),
    status: element.getAttribute('data-status'),
    summary: element.querySelector(':scope > summary')?.textContent?.trim() ?? element.textContent?.trim().slice(0, 200) ?? '',
  })))
  const facts = {
    mode: MODE,
    toolCalls: results.length,
    rejected: results.filter((message) => message.isError).length,
    modelReads: Object.fromEntries(Object.entries(seen).map(([key, text]) => [key, text.slice(0, 600)])),
    nodes: nodes.length,
    providerImageRequests: walk.fixture.images.length,
    panelRows: rows,
  }
  console.log(`[generation-problem] facts ${JSON.stringify(facts)}`)
  expect(walk.fixture.images, '起草不生成：供应商一次请求都没收到').toHaveLength(0)
  expect(nodes, '三次都被拒，画布上没有任何节点').toHaveLength(0)
  expect(results.map((message) => message.isError), '三次都是真失败、写进了 lane 转录').toEqual([true, true, true])
  if (MODE === 'after') {
    for (const item of CASES) {
      expect(seen[item.key], `${item.key}：模型读到的是真原因`).toMatch(item.modelReads)
      // 2026-11-08 的真实故障：点名的模型不存在时，模型读到「没有配置可用的图片模型」，转头去劝用户配默认模型。
      if (item.key === 'unknown_model') {
        const [, modelKey, vendorKey] = seen[item.key].match(item.modelReads)
        const catalog = await win.evaluate(() => window.nomiDesktop.modelCatalog.listModels({ kind: 'image' }))
        expect(catalog.some(row => row.vendorKey === vendorKey && row.modelKey === modelKey),
          '推荐给 Agent 的型号确实在这个窗口的目录中').toBe(true)
      }
      if (item.key !== 'no_default_model') expect(seen[item.key], `${item.key}：不说没配默认模型`).not.toMatch(/没有配置可用|has no default/)
    }
  }

  if (MODE === 'after') {
    await clickOrFail(panel.locator(COMPOSER_MODEL), '核实图片默认仍是自动选')
    await clickOrFail(panel.locator(`${MODEL_POPOVER} [role="tab"][data-v4-model-row="图片默认"]`), '切到图片默认分签')
    await expect(panel.locator(`${MODEL_POPOVER} [data-v4-model-auto="true"]`)).toHaveAttribute('aria-selected', 'true')
    await expect(panel.locator(`${MODEL_POPOVER} [data-v4-model-auto="true"]`)).toContainText(uiText('zh-CN', 'agentPanelV4.modelAuto'))
    await win.keyboard.press('Escape')
    await sendCanvas(win, AUTOPICK_ASK)
    await recorded(autopicked, '脚本 Agent 点名后读到起草结果', 120_000)
    await waitForV4TurnIdle(win, { panel: CANVAS_PANEL, settledBy: panel.locator(ASSISTANT_MESSAGE).last() })
    await expect(panel.locator(ASSISTANT_MESSAGE).last()).toContainText(AUTOPICK_DONE)
    const afterNodes = (await readProject(win, projectId)).payload.generationCanvas.nodes
    expect(afterNodes, '只建一张草稿卡').toHaveLength(1)
    expect(afterNodes[0].meta).toMatchObject({ modelKey: 'z-image-turbo' })
    const node = win.locator(`.react-flow__node[data-id="${afterNodes[0].id}"]`)
    await clickOrFail(node, '查看 Agent 点名模型的原卡')
    await expect(win.locator('[data-bar-segment="model-params"]')).toContainText('Z-Image Turbo')
    await clickOrFail(panel.locator(COMPOSER_MODEL), '展示自动选仍未被修改')
    await clickOrFail(panel.locator(`${MODEL_POPOVER} [role="tab"][data-v4-model-row="图片默认"]`), '切到图片默认分签')
    await expect(panel.locator(`${MODEL_POPOVER} [data-v4-model-auto="true"]`)).toHaveAttribute('aria-selected', 'true')
    await expect(panel.locator(`${MODEL_POPOVER} [data-v4-model-auto="true"]`)).toContainText(uiText('zh-CN', 'agentPanelV4.modelAuto'))
    await walk.snap('after-05-zh-autopick-explicit-model')
    await win.keyboard.press('Escape')
    expect(walk.fixture.images, '点名成功仍没有生成请求').toHaveLength(0)
    walk.report.autopick = { scripted: true, modelId: afterNodes[0].meta.modelKey, nodes: afterNodes.length, imageRequests: 0, realModel: 'unverified' }
  }

  {
    // 夹具图（见文件头）：只改写 A 那一回合信封里的原因，读回真实面板；修前忽略新增的 problem。
    await switchAppLocale(win, 'zh-CN')
    await walk.stopApp()
    const target = callId('unknown_model')
    const sessions = readLaneTranscripts(projectRoot).filter((session) => laneMessages(session)
      .some((message) => message.role === 'toolResult' && message.toolCallId === target))
    expect(sessions, `${target} 只写在一份 lane 转录里`).toHaveLength(1)
    let rewritten = 0
    const lines = fs.readFileSync(sessions[0].path, 'utf8').split('\n').map((line) => {
      if (!line.includes(target)) return line
      const transaction = JSON.parse(line)
      const entries = Array.isArray(transaction) ? transaction : [transaction]
      const entry = entries.find(item => item.type === 'message' && item.message?.role === 'toolResult'
        && item.message.toolCallId === target && item.message.details?.failure?.code === 'generation_input_invalid')
      if (!entry) return line
      entry.message.details.failure.problem = { code: 'reference_over_capacity', field: 'references', max: 4, next: 'reduce_references', retryable: true, charged: false }
      rewritten += 1
      return JSON.stringify(transaction)
    })
    expect(rewritten, '转录里恰好一条拒收信封被改写成参考超量').toBe(1)
    fs.writeFileSync(sessions[0].path, lines.join('\n'))

    recordSecurityAgents('before cold app launch')
    ;({ win } = await walk.start())
    const card = win.locator('[data-project-card="true"]').filter({ hasText: name })
    await expect(card).toBeVisible()
    await card.hover()
    await clickOrFail(card.getByRole('button', { name: /继续创作/ }), '冷启动重开这个临时项目')
    await win.waitForFunction((id) => location.href.includes(`projectId=${encodeURIComponent(id)}`), projectId)
    await openCanvas(win)
    const reopened = win.locator(CANVAS_PANEL)
    await expect(reopened, '冷启动后画布面板回到同一段对话').toContainText(CASES[0].done.split('：', 1)[0])
    await openProcess(reopened.locator(PROCESS).first(), '夹具：点开没成的那一行')
    const fixtureRow = reopened.locator(`${TOOL_RECEIPT}, ${TOOL_GROUP}`).filter({ hasText: MODE === 'before'
      ? uiText('zh-CN', 'agentToolFailure.generation_input_invalid')
      : uiTextWith('zh-CN', 'agentToolFailure.problemReferenceOverCapacity', { max: 4 }) }).first()
    await proveProbe(fixtureRow.first(), '夹具：参考超量的失败行')
    const stamp = (text) => win.evaluate((label) => {
      document.querySelector('[data-walk-fixture-stamp]')?.remove()
      const badge = document.createElement('div')
      badge.setAttribute('data-walk-fixture-stamp', '')
      badge.textContent = label
      Object.assign(badge.style, { position: 'fixed', top: '8px', left: '50%', transform: 'translateX(-50%)', zIndex: '2147483647',
        padding: '4px 10px', background: '#b42318', color: '#fff', font: '600 12px system-ui', borderRadius: '4px' })
      document.body.appendChild(badge)
    }, text)
    await fixtureRow.scrollIntoViewIfNeeded()
    await stamp('夹具 / FIXTURE：转录注入参考上限 4 个，非真实超量')
    await walk.snap(`${MODE}-04-zh-FIXTURE-reference_over_capacity`)
    await switchAppLocale(win, 'en')
    const enFixtureRow = reopened.locator(`${TOOL_RECEIPT}, ${TOOL_GROUP}`).filter({ hasText: MODE === 'before'
      ? uiText('en', 'agentToolFailure.generation_input_invalid')
      : uiTextWith('en', 'agentToolFailure.problemReferenceOverCapacity', { max: 4 }) }).first()
    await expect(enFixtureRow, '夹具：英文界面同一句').toBeVisible()
    await enFixtureRow.scrollIntoViewIfNeeded()
    await stamp('FIXTURE: transcript injected with a 4-reference cap; not a real overflow')
    await walk.snap(`${MODE}-04-en-FIXTURE-reference_over_capacity`)
  }
} catch (error) {
  failure = error
}
await walk.finish(failure)
