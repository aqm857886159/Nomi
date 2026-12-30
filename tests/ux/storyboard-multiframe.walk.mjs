#!/usr/bin/env node
// 真窗口多画面分镜走查（零花钱，本机 APIMart 夹具；支持 NOMI_WALK_LOCALE=zh-CN|en）：
//   ① 起一镜（flux-3-video）→ 点「+ 画面」加到 5 张，给 #1 / #3 写画面提示词；
//   ② 换成只收 2 张的模型（Kling 4）→ 恰好 3 张标「这次不发 / Not sent」且 5 张全在存盘里；
//   ③ 点 #1 画面「生成图片」→ 只发 1 笔图片请求、0 笔视频请求，左侧视频框保持 ready；
//   ④ 切回多帧模型加第 6 张再按撤销（Cmd/Ctrl+Z）→ 退回 5 张；
//   ⑤ 关掉应用重开 → 5 张画面、提示词与已生成的第 1 张都在。
//
// Run: pnpm run build && NOMI_WALK_LOCALE=zh-CN node tests/ux/storyboard-multiframe.walk.mjs
import { clickOrFail, DEFAULT_TIMEOUT_MS, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { FIXTURE_APIMART_VENDOR, FIXTURE_TEXT_MODEL_LABEL } from './agent-runtime-fixture.mjs'
import {
  CREATION_PANEL, STORYBOARD_PANEL,
  chooseAssistantModel, createRuntimeWalk, hasToolResult, readProject, recorded, sendCreation, waitForV4TurnIdle,
} from './agent-runtime-walk-support.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'

const LOCALE = process.env.NOMI_WALK_LOCALE ?? 'zh-CN'
const IS_EN = LOCALE === 'en'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

const EDITOR = '[data-storyboard-editor]:visible'
const ROW1 = `${EDITOR} [data-storyboard-row="1"]`
const MULTI_MODEL = `flux-3-video@${FIXTURE_APIMART_VENDOR}`

const walk = await createRuntimeWalk(IS_EN ? 'storyboard-multiframe-en' : 'storyboard-multiframe', {
  generationProvider: 'apimart',
  trustFixtureOrigin: true,
  officialAddress: true,
})

let win
let projectId
let designId
let failure

// 一行放不下时只露出几张，别的要先点箭头才看得见——照真人的手法：看不全就点那一侧的箭头，看全了再点它。
async function pickFrame(id, label) {
  const item = win.locator(`${ROW1} [data-shot-frame-item="${id}"]`)
  for (let i = 0; i < 6; i += 1) {
    const side = await item.evaluate((el) => {
      const box = el.closest('[data-shot-frame-viewport="true"]').getBoundingClientRect()
      const r = el.getBoundingClientRect()
      return r.left < box.left - 6 ? 'left' : r.right > box.right + 6 ? 'right' : null
    })
    if (!side) break
    await clickOrFail(win.locator(`${ROW1} [data-shot-frame-scroll="${side}"]`), `${label}：先往${side === 'left' ? '左' : '右'}翻`)
    await win.waitForTimeout(350)
  }
  await clickOrFail(item, label)
}

const designs = async () => Object.values((await readProject(win, projectId)).payload.storyboardDesignsByDocumentId ?? {}).flat()
const savedShot1 = async () => (await designs()).find((d) => d.id === designId)?.plan?.shots?.[0]

try {
  ;({ win } = await walk.start({ locale: LOCALE }))
  if (IS_EN) {
    await win.evaluate((locale) => localStorage.setItem('nomi:locale:v1', locale), LOCALE)
    await win.reload()
  }
  ;({ projectId } = await walk.newProject())
  await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL, CREATION_PANEL)

  // ① 让助手写 1 镜视频（flux-3-video，最多 10 张画面），打开分镜表
  const callId = 'mf-walk-1'
  const doneText = IS_EN ? 'Created one storyboard shot.' : '已建好一镜分镜方案。'
  const draftCall = {
    type: 'tool',
    id: callId,
    name: 'add_shots',
    args: {
      media: 'video',
      model: MULTI_MODEL,
      aspectRatio: '16:9',
      shots: [{ title: IS_EN ? 'Rainy Platform' : '雨夜站台', prompt: IS_EN ? 'Slow push toward the wet glass door.' : '镜头缓缓推向湿漉漉的玻璃门。', durationSec: 5 }],
    },
  }
  const first = walk.fixture.expectText({ label: '建 1 镜分镜', reply: draftCall })
  const second = walk.fixture.expectText({ label: '收尾回复', match: (body) => hasToolResult(body, callId), reply: { type: 'text', text: doneText } })
  await sendCreation(win, IS_EN ? 'Create one rainy platform shot with flux-3-video.' : '用 flux-3-video 建一镜雨夜站台分镜。')
  await recorded(first.received, '收到建分镜请求')
  await recorded(second.received, '收到工具回执')
  await waitForV4TurnIdle(win, { panel: STORYBOARD_PANEL, settledBy: win.locator(STORYBOARD_PANEL).getByText(doneText) })
  await expect(win.locator(ROW1), '分镜行 1 出现').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  designId = await win.locator(EDITOR).getAttribute('data-storyboard-design')

  // 加到 5 张画面，给 #1 和 #3 写画面提示词
  const addFrameBtn = win.locator(`${ROW1} [data-shot-frame-add="true"]`)
  for (let i = 1; i <= 5; i += 1) {
    await clickOrFail(addFrameBtn, `添加第 ${i} 张画面`)
  }
  await expect(win.locator(`${ROW1} [data-shot-frame-item]`), '已有 5 张画面').toHaveCount(5)

  const frame1Prompt = IS_EN ? 'Red coat stepping onto the wet platform' : '红色风衣迈上湿漉漉的站台'
  const frame3Prompt = IS_EN ? 'Close-up of brass pocket watch in the rain' : '雨夜里的黄铜怀表特写'

  await pickFrame('frame-1', '点中第 1 张画面')
  await win.locator(`${ROW1} [data-storyboard-single-editor="frame:frame-1"] [contenteditable="true"]`).fill(frame1Prompt)
  await pickFrame('frame-3', '点中第 3 张画面')
  await win.locator(`${ROW1} [data-storyboard-single-editor="frame:frame-3"] [contenteditable="true"]`).fill(frame3Prompt)
  await walk.snap('1-five-frames-flux')

  // ② 切回「视频」，换成只收 2 张的模型（Kling 4 / 可灵 4.0）→ 3 张标「这次不发」且 5 张都在
  await clickOrFail(win.locator(`${ROW1} [data-shot-frame-video="true"]`), '切回视频态')
  const modelButton = win.locator(`${ROW1} [data-storyboard-composer-bar="true"]`).getByRole('button', { name: IS_EN ? 'Model' : '模型', exact: true })
  await clickOrFail(modelButton, '打开视频模型下拉')
  await clickOrFail(win.getByRole('option', { name: /(Kling\s*4\.0|可灵\s*4\.0)(?!.*Flash)/i }).first(), '切换到可灵 4.0（2 帧端点模型）')
  await expect(win.locator(`${ROW1} [data-shot-frame-badge="excluded"]`), '中间 3 张标为这次不发').toHaveCount(3)
  const excludedProof = await proveProbe(win.locator(`${ROW1} [data-shot-frame-badge="excluded"]`), '只发首尾时，中间几张标着这次不发')
  await expect(win.locator(`${ROW1} [data-shot-frame-item]`), '5 张缩略图全部保留').toHaveCount(5)
  await walk.snap('2-downgraded-5-to-2')

  // ③ 点第 1 张画面「生成图片」→ 只出这一张（1 笔图片请求、0 笔视频请求），左侧视频框保持 ready
  await pickFrame('frame-1', '点中第 1 张画面准备出图')
  await clickOrFail(win.locator(`${ROW1} [data-shot-frame-generate="frame-1"]`), '点第 1 张画面的「生成图片」')
  await expect.poll(() => walk.fixture.images.length, { message: '只发了 1 笔图片请求', timeout: stationTimeout({ operations: 4 }) }).toBe(1)
  expect(walk.fixture.videos, '单帧出图不发视频请求').toHaveLength(0)
  await expect(win.locator(`${ROW1} [data-shot-frame-item="frame-1"] img`), '第 1 张缩略图已出图').toBeVisible({ timeout: stationTimeout({ operations: 4 }) })
  await expect(win.locator(`${ROW1} [data-storyboard-frame]`), '左侧视频框保持 ready，不被单帧影响').toHaveAttribute('data-storyboard-frame', 'ready')
  await walk.snap('3-single-frame-generated')

  // ④ 换回 FLUX 3 Video，加第 6 张画面，按 Cmd/Ctrl+Z 撤销 → 退回 5 张
  await clickOrFail(win.locator(`${ROW1} [data-shot-frame-video="true"]`), '切回视频态换回多帧模型')
  await clickOrFail(modelButton, '打开视频模型下拉')
  // 没整理过模型列表的人，FLUX 3 Video 默认收在最底下的「更多」里。
  const flux = win.getByRole('option', { name: /FLUX\s*3\s*Video/i }).first()
  if (!(await flux.isVisible())) await clickOrFail(win.locator('[data-nomi-select-dropdown]:visible [data-nomi-select-expand]'), '点模型列表底下的「更多」')
  await clickOrFail(flux, '切回 FLUX 3 Video')
  await expectAbsent(win.locator(`${ROW1} [data-shot-frame-badge="excluded"]`), { provenBy: excludedProof, message: '切回后 5 张全活' })
  await clickOrFail(addFrameBtn, '加第 6 张画面')
  await expect(win.locator(`${ROW1} [data-shot-frame-item]`), '变成 6 张画面').toHaveCount(6)
  // 焦点移回编辑器根元素（离开输入框），按撤销键退一步
  await win.locator(EDITOR).focus()
  await win.keyboard.press(`${MOD}+z`)
  await expect(win.locator(`${ROW1} [data-shot-frame-item]`), '撤销后退回 5 张画面').toHaveCount(5)
  await walk.snap('4-after-undo-back-to-5')

  // ⑤ 关掉应用重开 → 5 张画面、提示词与第 1 张出图全都在
  await expect.poll(async () => (await savedShot1())?.frames?.length ?? 0, { message: '存盘里是 5 张画面' }).toBe(5)
  await walk.stopApp()
  ;({ win } = await walk.start({ locale: LOCALE }))
  await clickOrFail(win.locator('[data-project-card]').first(), '重开原项目')
  await openStoryboardEditor(win, designId)
  await expect(win.locator(ROW1), '重开后分镜行 1 可见').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await expect(win.locator(`${ROW1} [data-shot-frame-item]`), '重开后 5 张画面都在').toHaveCount(5)
  await expect(win.locator(`${ROW1} [data-shot-frame-item="frame-1"] img`), '重开后第 1 张已出图还在').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  const reopened = await savedShot1()
  expect(reopened?.frames?.[0]?.source?.prompt).toBe(frame1Prompt)
  expect(reopened?.frames?.[2]?.source?.prompt).toBe(frame3Prompt)
  await walk.snap('5-reopened-all-persisted')

  walk.report.verified = [
    'five-frames-authored',
    'downgrade-5-to-2-marks-3-excluded-keeps-all-5',
    'single-frame-generate-only-1-image-0-video-left-ready',
    'undo-reverts-added-frame-to-5',
    'cold-reopen-preserves-5-frames-prompts-and-result',
  ]
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await walk.finish(failure)
}
