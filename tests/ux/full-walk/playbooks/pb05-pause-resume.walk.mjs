#!/usr/bin/env node
// 剧本 PB05 · 「让 Agent 把三镜做成视频（直接生成档），看聊天、画布、任务中心是不是说同一件事」
//
// 已知问题（0.22.1 → 2026-12-18 pb05-b）：
//   · 用着用着分镜表自己冒出来了（没点过）；
//   · Agent 交给画布之后，聊天里那张任务卡一直「排队 0/4 阶段」在转，三镜早都出片了；
//   · 交接还在走（供应商门口在受理）时，任务中心把那份计划列在「等你处理」；
//   · 在 Agent 里点了停止，上面的消息还一直在转。
// 真实创作者会做的事：
//   A. 在创作页写着稿子，切到「直接生成」，让 Agent 把三镜做成视频（纸上有字，Agent 起草时左边一格都不许动；
//      左边空着、该自己打开的那一半归 tests/ux/see-storyboard.walk.mjs）；
//   B. 回到生成页再说一次，看三个时刻：交接中（第 1 镜压在供应商门口）任务中心里是一批在跑的镜头、没有「等你处理」；
//      三镜在飞时聊天里那一次生成下面三行都说「生成中」；全部出片后三行是缩略图、写着已生成，聊天里没有还在转的；
//   C. Agent 在想的时候按停止。
// 计划 Run 在 D2 之后停在 draft、真正生成的是画布单镜 Run，所以「暂停 / 继续剩余」这条路已经没有（pb05-b 删）。
//
// 零花费：供应商是只认回环的制作夹具；B 的提交先压在供应商门口（夹具 holdSubmits），放开受理、再放片——
// 三个时刻都靠夹具收放来定，不靠计时。
import { DEFAULT_TIMEOUT_MS, clickOrFail, expect } from '../../_assert.mjs'
import { stationTimeout } from '../../_station-budget.mjs'
import { FIXTURE_APIMART_VENDOR } from '../../agent-runtime-fixture.mjs'
import { laneMessages, readLaneTranscripts } from '../../agent-lane-observer.mjs'
import {
  APPROVAL_CARD, CANVAS_PANEL, COMPOSER, COMPOSER_PERMISSION, CREATION_PANEL, DOCUMENT, INTERVENTION_CONFIRM, PERMISSION_POPOVER,
  expandResidentPanel, permissionTier, sendCanvas, sendCreation,
} from '../../agent-runtime-walk-support.mjs'
import { lastUserText as lastUserTextOf, operationIdOf, scriptTurn } from '../brain.mjs'
import { startPlaybook } from '../launch.mjs'

const VIDEO_MODEL = 'kling-v3'
const TASK_TRIGGER = '[data-task-center-trigger="true"]'
const TASK_PANEL = '[data-nomi-right-panel="tasks"]'

const pb = await startPlaybook({
  id: 'pb05-pause-resume',
  needs: ['loopbackProvider', 'fixtureTextModel', 'paidGenerationRoute'],
  seed: () => ({ nodes: [], groups: [], edges: [] }),
})
const { smoke, fixture, monitor } = pb
const EN = pb.locale === 'en'
const win = () => smoke.win
const SHOTS = EN
  ? ['Morning harbour, small boats rocking in the mist', 'A cat sunbathing on the pier of the same harbour', 'Seagulls gliding past the masts']
  : ['清晨的渔港，几只小船在雾里轻轻晃', '同一个渔港的码头上，一只猫在晒太阳', '海鸥掠过桅杆']
const ask = (marker) => (EN
  ? `${marker}: turn these three shots into videos — 1) ${SHOTS[0]}; 2) ${SHOTS[1]}; 3) ${SHOTS[2]}.`
  : `${marker}：把这三镜做成视频——镜1，${SHOTS[0]}；镜2，${SHOTS[1]}；镜3，${SHOTS[2]}。`)
// 英文界面里用户和 Agent 写的也是英文：标记与镜头标题跟着界面语言走（中文标记 / 标题会被铁律 7 当成漏译）。
const MARK = EN
  ? { creation: 'PB05-CREATE', canvas: 'PB05-GENERATE', stop: 'PB05-STOP' }
  : { creation: 'PB05-创作', canvas: 'PB05-生成', stop: 'PB05-停' }
const draftSteps = (closing = EN ? 'All three shots are generating.' : '三镜都开始生成了。') => [
  { name: 'add_shots', args: {
    media: 'video', model: `${VIDEO_MODEL}@${FIXTURE_APIMART_VENDOR}`,
    shots: SHOTS.map((prompt, index) => ({ title: EN ? `Shot ${index + 1}` : `镜头 ${index + 1}`, prompt })),
  } },
  { name: 'generate', args: ({ previous }) => ({ operationId: operationIdOf(previous) }) },
  { text: closing },
]

let harnessError = null
let runId = null
const run = () => monitor.readRuns().find((candidate) => candidate.runId === runId) ?? null
try {
  await monitor.step('打开项目（从项目库）', () => smoke.openProject(), { surfaces: ['*'], critical: true })

  // ── A：创作页里起草 ───────────────────────────────────────────────────────────────
  await monitor.step('切到创作页', async () => {
    await clickOrFail(win().locator('.nomi-stepper__step[data-mode="creation"]').first(), '顶栏「创作」')
    await expandResidentPanel(win())
    await expect(win().locator(`${CREATION_PANEL} ${COMPOSER}`)).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  }, { surfaces: ['workspaceMode', 'agentPanel', 'rightPanel', 'canvasViewport', 'creationSelection'] })

  // 纸上有字 = 左边有他的东西：下面 Agent 起草时，分镜表、左栏选中的那一行都不许自己变。
  const note = EN ? 'Notes for the harbour piece.' : '渔港这条先记一笔。'
  const paragraph = win().locator(DOCUMENT).locator('p').first()
  await monitor.step('用户：在纸上写一句', async () => {
    await clickOrFail(paragraph, '点进文稿正文首行')
    await win().keyboard.insertText(note)
    await expect(paragraph, '正文已写入，起草时不能自动打开分镜表').toHaveText(note, { timeout: DEFAULT_TIMEOUT_MS })
  }, { surfaces: [], critical: true })

  await monitor.step('把权限档切到「直接生成」（二次确认上点头）', async () => {
    await clickOrFail(win().locator(`${CREATION_PANEL} ${COMPOSER_PERMISSION}`), '权限档选择器')
    await expect(win().locator(`${CREATION_PANEL} ${PERMISSION_POPOVER}`)).toBeVisible()
    await clickOrFail(win().locator(`${CREATION_PANEL} ${permissionTier('direct')}`), '「全自动」')
    const switchCard = win().locator(`${CREATION_PANEL} ${APPROVAL_CARD}[data-kind="approval-reversible"]`)
    await expect(switchCard, '切档要问一次').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    monitor.consentFullAuto({ label: '切到全自动（之后 Agent 的生成不再逐次问）' })
    await clickOrFail(switchCard.locator(INTERVENTION_CONFIRM), '确认切到直接生成')
    await expect(win().locator(`${CREATION_PANEL} [data-v4-block="auto-mode"]`), '全自动档的常驻提醒').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  }, { surfaces: [] })

  const creationTurn = scriptTurn(fixture, { label: 'pb05-creation', marker: MARK.creation, steps: draftSteps(EN ? 'I checked the storyboard.' : '我检查了分镜方案。') })
  await monitor.screenshot('creation-before-generate')
  await monitor.step('用户（创作页）：把这三镜做成视频', () => sendCreation(win(), ask(MARK.creation)), { surfaces: [] })
  await monitor.step('等 Agent 这一轮说完（创作页）', async () => {
    const { previous } = await creationTurn.done
    await expect(win().locator(`${CREATION_PANEL} ${COMPOSER}[data-mode="running"]`)).toHaveCount(0, { timeout: DEFAULT_TIMEOUT_MS })
    await monitor.screenshot('creation-generate-result')
    const result = () => readLaneTranscripts(smoke.project.projectRoot).flatMap(laneMessages)
      .find(m => m.role === 'toolResult' && m.toolName === 'generate' && m.toolCallId === creationTurn.callIds[1])
    await expect.poll(result, { timeout: DEFAULT_TIMEOUT_MS }).toBeDefined()
    const { isError, details } = result()
    monitor.note({ kind: 'creation-generate', failure: details?.failure, outcome: details?.nextAction?.kind })
    expect(previous).toMatch(/\S/)
    expect(previous).not.toMatch(/generation_not_started|generation_execution_failed|stopped before anything was submitted/i)
    if (isError) {
      expect(details?.failure).toMatchObject({ code: 'generation_input_invalid', problem: {
        code: expect.stringMatching(/^(duration_not_in_mode|unknown_model|no_default_model|mode_not_in_model|parameter_not_allowed)$/),
        field: expect.stringMatching(/^shots\./), charged: false,
      } })
      expect(previous).toMatch(/\S.+\nNext: \S/)
    } else {
      expect(['job_running', 'user_sees_confirm_card']).toContain(details?.nextAction?.kind)
    }
    await expect(win().locator(CREATION_PANEL)).not.toContainText(/这一步没成，Nomi 没有开始生成|Nomi (?:did not start generating|has not started generating)/i)
    await expect(paragraph, '起草后原稿仍在').toHaveText(note, { timeout: DEFAULT_TIMEOUT_MS })
  }, { user: false, surfaces: [] })
  await monitor.settle('创作页那一轮之后')

  // ── B：生成页里直接生成三镜，交接前对照 + 三个时刻（交接中 / 三镜在飞 / 全部完成）聊天、画布、任务中心说同一件事 ──────────────
  await monitor.step('切到生成页', async () => {
    await clickOrFail(win().locator('.nomi-stepper__step[data-mode="generation"]').first(), '顶栏「生成」')
    await expandResidentPanel(win())
    await expect(win().locator(`${CANVAS_PANEL} ${COMPOSER}`)).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    // 时刻 0 · 交接前：聊天里还没有这一次生成，作为后面三个时刻的对照。
    await monitor.screenshot('moment-0-before-handover')
  }, { surfaces: ['workspaceMode', 'agentPanel', 'rightPanel', 'canvasViewport', 'creationSelection'] })

  const videosBefore = fixture.videos.length
  // 这一次的提交先压在供应商门口：第 1 镜到了门口还没受理，交接还没走完——这就是「交接中」那一刻。
  fixture.holdSubmits(true)
  const canvasTurn = scriptTurn(fixture, { label: 'pb05-canvas', marker: MARK.canvas, steps: draftSteps() })
  await monitor.step('用户（生成页）：把这三镜做成视频', () => sendCanvas(win(), ask(MARK.canvas)), { surfaces: [] })
  await monitor.step('等 Agent 起草、第 1 镜到了供应商门口', async () => {
    await expect.poll(() => fixture.videos.length, { message: '第 1 镜的提交到了供应商门口', timeout: stationTimeout({ turns: 1 }) }).toBeGreaterThan(videosBefore)
    runId = monitor.readRuns().filter((candidate) => candidate.generationPlan?.shots?.length === 3).at(-1)?.runId ?? null
  }, { user: false, surfaces: [] })

  // 时刻 1 · 交接中：全自动档已经把这三镜交出去了，任务中心里它们是一批在跑的镜头；那份计划不是「等你处理」。
  await monitor.step('打开任务中心：这三镜是一批在跑的，没有一份「等你处理」的制作', async () => {
    await clickOrFail(win().locator(TASK_TRIGGER), '顶栏任务中心')
    await expect(win().locator(`${TASK_PANEL} [data-task-batch-group]`).first(), '在飞的镜头进了批次组').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    // 「等你处理」那一组（行或展开成整卡的制作都在这一组里）：这一场里没有任何一件事在等用户，出现就是说错了。
    // 制作列表比批次组晚一拍到，给它一小会儿再判。
    const attention = win().locator(`${TASK_PANEL} section[data-task-group="attention"]`)
    const waiting = await expect.poll(() => attention.count(), { timeout: 3_000 }).toBeGreaterThan(0).then(() => true, () => false)
    await monitor.screenshot('moment-1-handing-over')
    if (waiting) {
      await monitor.violate({
        invariant: 4, rule: 'handed-over-plan-awaits-user', key: `attention|${runId}`,
        module: 'electron/productionRun/productionRunRepository.ts（列表投影的 cardHidden 与「此刻真摆在用户面前」不是同一判据）',
        message: '全自动档已经把三镜交给画布、供应商门口正在受理，任务中心却有一组「等你处理」',
        snapshot: { runId, rows: await attention.allInnerTexts(), presentation: run()?.generationPlan?.presentations?.at(-1) ?? null },
      })
    }
    await win().keyboard.press('Escape')
  }, { surfaces: ['rightPanel'] })

  await monitor.step('供应商受理了门口那几笔（夹具放开受理，片还压着），Agent 这一轮说完', async () => {
    fixture.holdSubmits(false)
    await canvasTurn.done
    await expect(win().locator(`${CANVAS_PANEL} ${COMPOSER}[data-mode="running"]`)).toHaveCount(0, { timeout: DEFAULT_TIMEOUT_MS })
  }, { user: false, surfaces: [] })

  // 那一次生成的收据下面挂的那一组镜头（每行指向画布上的一个节点）；它们的脸是节点自己此刻的样子。
  const operationId = () => run()?.generationPlan?.operationId ?? null
  const receiptGroup = () => win().locator(`${CANVAS_PANEL} [data-v4-block="generation-receipt-pointers"][data-operation-id="${operationId()}"]`)
  const receiptRows = () => receiptGroup().locator('[data-node-pointer="row"]')
  const faces = async () => receiptRows().evaluateAll((rows) => rows.map((row) => row.getAttribute('data-node-pointer-face')))
  const chatSpinners = () => win().evaluate((selector) => {
    const panel = document.querySelector(selector)
    if (!panel) return []
    return (document.getAnimations?.() ?? []).flatMap((animation) => {
      const target = animation.effect?.target
      const infinite = animation.effect?.getComputedTiming?.().iterations === Infinity
      if (animation.playState !== 'running' || !infinite || !(target instanceof Element) || !panel.contains(target) || target.getClientRects().length === 0) return []
      return [target.closest('[data-v4-block]')?.getAttribute('data-v4-block') ?? target.tagName.toLowerCase()]
    })
  }, CANVAS_PANEL)

  // 时刻 2 · 三镜在飞：聊天里那一次生成下面一行一镜，每一行都说「生成中」（和画布节点同一张脸）。
  await monitor.step('看聊天：那一次生成下面三镜各一行、都在生成中', async () => {
    let seen = []
    const settled = await expect.poll(async () => (seen = await faces()).length === 3 && seen.every((face) => face === 'generating' || face === 'processing'),
      { message: '三镜都在生成中', timeout: DEFAULT_TIMEOUT_MS }).toBe(true).then(() => true, () => false)
    await monitor.screenshot('moment-2-three-in-flight')
    if (!settled) {
      await monitor.violate({
        invariant: 4, rule: 'chat-pointers-miss-generating', key: `generating|${runId}`,
        module: 'electron/agentLane/laneExtendedTools.ts（generate 回执没带 operationId，聊天挂不上这一批镜头）/ src/workbench/ai/pointer/GenerationReceiptPointers.tsx',
        message: `三镜已经交给供应商在生成，聊天里那一次生成下面应当三行都是「生成中」，实际：${seen.length ? seen.join(' / ') : '一行都没有'}`,
        snapshot: { runId, operationId: operationId(), faces: seen, chatSpinners: await chatSpinners() },
      })
    }
  }, { user: false, surfaces: [] })

  await monitor.step('供应商出片（夹具放片），等三镜在画布上都出结果', async () => {
    fixture.releaseVideos()
    const shotNodeIds = (run()?.generationPlan?.shots ?? []).map((shot) => shot.nodeId).filter(Boolean)
    await expect.poll(async () => {
      const nodes = (await monitor.readProject())?.payload?.generationCanvas?.nodes ?? []
      return shotNodeIds.length === 3 && shotNodeIds.every((id) => nodes.find((node) => node.id === id)?.status === 'success')
    }, { message: '三镜的节点都出了结果', timeout: stationTimeout({ operations: 8 }) }).toBe(true)
  }, { user: false, surfaces: [] })

  await monitor.settle('三镜都出了结果')

  // 时刻 3 · 全部完成：那一组三行都是缩略图，那一句说「已生成」，聊天里没有一个还在转的。
  await monitor.step('看聊天：三镜都是缩略图、写着已生成，没有还在转的', async () => {
    let seen = []
    const settled = await expect.poll(async () => (seen = await faces()).length === 3 && seen.every((face) => face === 'result')
      && (await receiptRows().locator('img').count()) === 3
      && (await receiptGroup().locator('[data-v4-block="generation-receipt-line"][data-receipt-phase="generated"]').count()) === 1,
    { message: '三镜都出结果、那一句是已生成', timeout: DEFAULT_TIMEOUT_MS }).toBe(true).then(() => true, () => false)
    const spinners = await chatSpinners()
    await monitor.screenshot('moment-3-all-done')
    if (!settled) {
      await monitor.violate({
        invariant: 4, rule: 'chat-pointers-miss-result', key: `result|${runId}`,
        module: 'electron/agentLane/laneExtendedTools.ts / src/workbench/ai/pointer/GenerationReceiptPointers.tsx',
        message: `三镜在画布上都出了结果，聊天里那一次生成下面应当三行缩略图、写着已生成，实际：${seen.length ? seen.join(' / ') : '一行都没有'}`,
        snapshot: { runId, operationId: operationId(), faces: seen },
      })
    }
    if (spinners.length > 0) {
      await monitor.violate({
        invariant: 5, rule: 'chat-spinner-after-shots-done', key: `chat-spinner|${runId}`,
        module: 'src/workbench/ai/v4/（聊天里那一块的转圈不读画布 Run 的真结局）',
        message: `三镜都出了结果，聊天里还有 ${spinners.length} 处在转：${spinners.join(' / ')}`,
        snapshot: { runId, spinners },
      })
    }
  }, { user: false, surfaces: [] })

  // ── C：Agent 在忙的时候按停止（用户口中的「在 Agent 里点了暂停」）──────────────────────────
  const held = fixture.expectText({ label: 'pb05-stop: the model is still thinking', match: (body) => lastUserTextOf(body).includes(MARK.stop), reply: { type: 'hold' } })
  await monitor.step('用户：再问一句，Agent 想了很久', async () => {
    await sendCanvas(win(), EN ? `${MARK.stop}: which of the three shots is the strongest?` : `${MARK.stop}：这三镜里哪一镜最好？`)
    await held.received
    await expect(win().locator(`${CANVAS_PANEL} ${COMPOSER}[data-mode="running"]`)).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  }, { surfaces: [] })
  await monitor.step('用户在 Agent 面板里按停止', async () => {
    await clickOrFail(win().locator(`${CANVAS_PANEL} ${COMPOSER}[data-mode="running"] [data-v4-control="send"]`), '输入框上的停止钮')
    await expect(win().locator(`${CANVAS_PANEL} ${COMPOSER}[data-mode="running"]`), '按了停止，输入框退出运行态').toHaveCount(0, { timeout: DEFAULT_TIMEOUT_MS })
  }, { surfaces: [] })

  await monitor.settle('收尾')
  monitor.note({ kind: 'run-final', runId, status: run()?.status, jobs: (run()?.jobs ?? []).map((job) => ({ shotId: job.metadata?.shotId, status: job.status, providerTaskId: job.providerTaskId ?? null })) })
} catch (error) {
  harnessError = error
  console.error('[full-walk] pb05 故障：', error?.stack ?? error)
}
process.exit(await pb.finish(harnessError))
