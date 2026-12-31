#!/usr/bin/env node
import { makeTempDir } from '../../scripts/_test-temp.mjs'
// 收官 A · R13/R16 走查：一个人要做一支 15 秒短片，全程只用剪辑面**手工**剪。
//
// 这条走查跟已有几条的分工（别互相重复）：
//  · editing-one-right-card.walk.mjs —— 四块卡多宽、谁先让、右边那张卡换来换去话不丢
//  · agent-timeline-ops.walk.mjs   —— 让 Nomi 改时间轴的 propose→apply→undo 闭环
//  · 本条                          —— 人自己动手的那一段：拼片 → 转场 → 属性 → 右键 →
//                                     字幕 → 配乐 → 快捷键 → 导出，最后用 ffprobe/ffmpeg
//                                     验成片（尺寸、时长、音轨、接缝真的混合了）。
//
// 零额度：画布节点按「已出片」预置，全程不触发生成。
// 素材是**真假混合**，两者各有各的必要性（2026-09-06 用户拍板「验收必须有真实用户 case」）：
//   · 第 3 镜与配乐是**真素材**——真实连续性片项目里模型真出的一段画面（黄雨衣 / 手电 / 推门）
//     与一段真 TTS 旁白，转码进仓在 tests/ux/fixtures/。纯色片证明不了真视频真音频走得通这条管线。
//   · 第 1、2 镜是**标定靶**，不是偷懒——第 13 步要拿导出成品接缝处的像素证明「转场真的渲染
//     进去了、而且是压暗不是闪一道绿光」，这条判据需要一个已知答案的靶，只有纯色给得出已知答案。
//   两段真素材的那一头另有判据：导出成品在第 3 镜时刻必须有真实明暗跨度（不是纯色板）。
// 隔离 profile（docs/lessons/walkthrough-default-profile-is-isolated.md）。
// Run: pnpm run build && node tests/ux/editing-real-user-pass.walk.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { isDeepStrictEqual } from 'node:util'
import { execFileSync } from 'node:child_process'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { clickOrFail, expect, expectVisible, expectHittable, expectOverlayReachable, proveProbe, expectAbsent, screenshotSettled, DEFAULT_TIMEOUT_MS } from './_assert.mjs'
import { COMPOSER, PREVIEW_PANEL } from './agent-runtime-walk-support.mjs'
import { startPreviewExport } from './_previewExport.mjs'
import { generatedClipMenu } from './_timelineOrder.mjs'
import { closeRailDrawer, openRailDrawer, railDrawerPanel } from './_shell.mjs'
import { assertOutsideRepo, defaultEvidenceDir } from './uiDriverOptions.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'

const require = createRequire(import.meta.url)
const ffmpegPath = require('ffmpeg-static')
const ffprobePath = require('@ffprobe-installer/ffprobe').path

const shotsDir = assertOutsideRepo(path.join(defaultEvidenceDir(), 'editing-real-user-pass'))
fs.mkdirSync(shotsDir, { recursive: true })
process.env.EVIDENCE_DIR = shotsDir

const root = makeTempDir('nomi-editing-real-user-')
const userDataDir = path.join(root, 'user-data')
const settingsDir = path.join(root, 'settings')
const projectsDir = path.join(root, 'projects')
const capabilityDir = path.join(root, 'capability')
for (const dir of [userDataDir, settingsDir, projectsDir, capabilityDir]) fs.mkdirSync(dir, { recursive: true })

const projectId = 'editing-real-user-pass'
const projectName = '收官 A · 十五秒短片'
const projectRoot = path.join(projectsDir, projectId)
const importedDir = path.join(projectRoot, 'assets', 'imported')
fs.mkdirSync(path.join(projectRoot, '.nomi'), { recursive: true })
fs.mkdirSync(importedDir, { recursive: true })

// ── 素材：两镜标定靶（见文件头）+ 一镜真实素材 + 一段真 TTS 旁白当配乐 ─────────────
const fixturesDir = path.join(repoRoot, 'tests/ux/fixtures')
const REAL_SHOT_FIXTURE = path.join(fixturesDir, 'real-shot-640x360.mp4')
const REAL_AUDIO_FIXTURE = path.join(fixturesDir, 'real-narration.mp3')
for (const fixture of [REAL_SHOT_FIXTURE, REAL_AUDIO_FIXTURE]) {
  if (!fs.existsSync(fixture)) throw new Error(`真实素材不在仓库里：${fixture}`)
}
const SHOTS = [
  { file: 'shot-1.mp4', label: '推门远景', color: '0xE03A2F', rgb: [224, 58, 47] },
  { file: 'shot-2.mp4', label: '推门近景', color: '0x1B6BCF', rgb: [27, 107, 207] },
  { file: 'shot-3.mp4', label: '眼神反应', real: REAL_SHOT_FIXTURE },
]
const CLIP_SECONDS = 5
for (const shot of SHOTS) {
  if (shot.real) { fs.copyFileSync(shot.real, path.join(importedDir, shot.file)); continue }
  execFileSync(ffmpegPath, [
    '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${shot.color}:s=640x360:r=30`,
    '-t', String(CLIP_SECONDS), '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    path.join(importedDir, shot.file),
  ], { timeout: 120_000 })
}
const MUSIC_FILE = 'bgm.mp3'
fs.copyFileSync(REAL_AUDIO_FIXTURE, path.join(importedDir, MUSIC_FILE))

const assetUrl = (file) => `nomi-local://asset/${encodeURIComponent(projectId)}/assets/imported/${encodeURIComponent(file)}`
const STORYBOARD_DESIGN_ID = 'design-closing-a'

const nodes = SHOTS.map((shot, index) => ({
  id: `shot-node-${index + 1}`,
  kind: 'video',
  categoryId: 'shots',
  title: shot.label,
  prompt: shot.label,
  shotIndex: index + 1,
  position: { x: 120 + index * 320, y: 120 },
  status: 'success',
  meta: { storyboardDesignId: STORYBOARD_DESIGN_ID },
  result: { id: `shot-result-${index + 1}`, type: 'video', url: assetUrl(shot.file), createdAt: 1, durationSeconds: CLIP_SECONDS },
}))

const timeline = {
  version: 1,
  fps: 30,
  scale: 1.5,
  playheadFrame: 0,
  tracks: [
    { id: 'imageTrack', type: 'image', label: '图片轨', clips: [] },
    { id: 'videoTrack', type: 'video', label: '视频轨', clips: [] },
    { id: 'audioTrack', type: 'audio', label: '音频轨', clips: [] },
  ],
  textClips: [],
  transitions: [],
}
const workbenchDocument = { version: 1, title: projectName, updatedAt: 1, contentJson: { type: 'doc', content: [] } }
const generationCanvas = { nodes, edges: [], selectedNodeIds: [], groups: [] }
const payload = { workbenchDocument, timeline, generationCanvas, storyboardPlan: null, storyboardPlanCommitted: false }
const project = {
  id: projectId, name: projectName, version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 1,
  lastKnownRootPath: projectRoot, workbenchDocument, timeline, generationCanvas, payload,
}
fs.writeFileSync(path.join(projectRoot, 'project.json'), JSON.stringify(project, null, 2))
fs.writeFileSync(path.join(projectRoot, '.nomi', 'project.json'), JSON.stringify(project, null, 2))

// ── 判据与情绪摩擦日志 ────────────────────────────────────────────────────────────
const verdicts = []
const friction = []
const check = (name, ok, detail = '') => {
  verdicts.push([name, ok, detail])
  console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`)
}
/** 情绪摩擦：不是断言，是「这一步舒不舒服」的人话记录，最后连同截图一起交付。 */
const note = (step, feeling) => { friction.push([step, feeling]); console.log(`  · 「${step}」${feeling}`) }

const launched = await launchNomiApp({
  name: 'editing-real-user-pass', userDataDir, settingsDir, projectsDir, capabilityDir, timeout: 300_000,
  env: { NOMI_RENDERER_URL: '', VITE_DEV_SERVER_URL: '', NOMI_DESKTOP_DEV: '', NOMI_E2E_PRODUCTION_FIXTURE: '0', NOMI_DISABLE_AUTO_UPDATE: '1' },
  args: ['--no-proxy-server'],
})
const { app } = launched
let win = launched.win
win.setDefaultTimeout(30_000)
win.on('pageerror', (error) => console.log(`[renderer:pageerror] ${error.message}`))

async function snap(name) {
  await screenshotSettled(win, { path: path.join(shotsDir, `${name}.png`) })
}
async function resize(width, height) {
  const browserWindow = await app.browserWindow(win)
  await browserWindow.evaluate((windowRef, bounds) => { windowRef.setBounds({ x: 0, y: 0, ...bounds }); windowRef.center() }, { width, height })
  await win.waitForTimeout(400)
}
/** 盘上那份时间轴（不是内存投影）。所有「真的改了吗」都问它。 */
async function persisted() {
  const record = await win.evaluate((id) => window.nomiDesktop.projects.readAsync(id), projectId)
  return record?.payload?.timeline ?? record?.timeline ?? { tracks: [], textClips: [], transitions: [] }
}
const videoClips = (state) => state.tracks.find((track) => track.id === 'videoTrack')?.clips ?? []

/**
 * 点「轨道区空白处」：不去右边点「×」，也能回到和 Nomi 的对话。
 *
 * 位置必须**算**出来，不能写死一个坐标：时间轴工具条是浮在轨道区右上角的（absolute），
 * 窗口一窄它就盖到写死的那个点上，于是点击被 intercept、干等 30 秒超时
 * （2026-09-06 撞上：导出中途外接屏休眠，窗口被压到 1512 宽，(600,6) 正好落进工具条）。
 * 这和转场选择器是同一族毛病——**几何靠猜**。所以这里也改成问渲染结果：
 * 逐点 elementFromPoint，找到第一个真正落在轨道区自己身上、又不是标尺/片段/按钮的点。
 */
async function clickTimelineBlank(page) {
  // 轨道区必须先真的有尺寸再谈"哪里是空白"。切左栏 / 收放 Nomi 之后布局会重排，
  // 量到一个 0×0 的框就会把"布局还没落定"报成"轨道被占满了"——两种红长得一模一样。
  const tracksLocator = page.locator('.workbench-preview .workbench-timeline__tracks').first()
  await tracksLocator.waitFor({ state: 'visible', timeout: DEFAULT_TIMEOUT_MS }).catch(() => {})
  const laidOut = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll('.workbench-preview .workbench-timeline__tracks')]
    return nodes.map((node) => {
      const box = node.getBoundingClientRect()
      const style = getComputedStyle(node)
      return { w: Math.round(box.width), h: Math.round(box.height), display: style.display, visibility: style.visibility }
    })
  })
  const found = await page.evaluate(() => {
    // 限定在剪辑面那棵树里：去过的工作区都留在 DOM 里（WorkspaceSlot 只是 hidden），
    // 生成画布那条时间轴排在前面且是 0×0，裸 querySelector 拿到的是它。
    const tracks = document.querySelector('.workbench-preview .workbench-timeline__tracks')
    if (!tracks) return { point: null, box: null, blockers: ['剪辑面的轨道区不在页面上'] }
    const box = tracks.getBoundingClientRect()
    const occupied = '[data-clip-id], [data-text-clip-id], [data-timeline-transition], button, [role="menuitem"], [role="dialog"], .workbench-timeline__ruler-content'
    // 挡路的东西各记一次，报红时直接说是谁占满的——「无从做起」这种话查不出任何东西。
    const blockers = new Map()
    const note = (what) => blockers.set(what, (blockers.get(what) ?? 0) + 1)
    for (let y = box.top + 6; y < box.bottom - 4; y += 6) {
      for (let x = box.left + 140; x < box.right - 8; x += 12) {
        const at = document.elementFromPoint(x, y)
        if (!at) { note('(什么都没命中)'); continue }
        // 工具条不是轨道区的后代，contains 这一关就把它挡掉了。
        if (!tracks.contains(at)) {
          const outside = at.closest('[data-testid], [class*="timeline"], [role]') ?? at
          note(`轨道区外的浮层/工具条：${outside.tagName.toLowerCase()}${outside.className ? '.' + String(outside.className).split(/\s+/)[0] : ''}`)
          continue
        }
        const blocker = at.closest(occupied)
        if (blocker) {
          note(`${blocker.tagName.toLowerCase()}${blocker.className ? '.' + String(blocker.className).split(/\s+/)[0] : ''}`)
          continue
        }
        return { point: { x, y }, box: null, blockers: [] }
      }
    }
    return {
      point: null,
      box: { top: box.top, right: box.right, bottom: box.bottom, left: box.left },
      blockers: [...blockers.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([what, n]) => `${what} ×${n}`),
    }
  })
  if (!found.point) {
    throw new Error(
      `轨道区里找不到一处真空白，这一步的手势无从做起。轨道区 ${JSON.stringify(found.box)}；`
      + `页面上的 .workbench-timeline__tracks：${JSON.stringify(laidOut)}；`
      + `挡路的（按命中次数）：${found.blockers.join(' · ') || '(一个都没扫到)'}`,
    )
  }
  await page.mouse.click(found.point.x, found.point.y)
  return found.point
}

let failure
try {
  await win.evaluate(() => {
    localStorage.setItem('nomi:locale:v1', 'zh-CN')
    localStorage.setItem('nomi-color-scheme', 'light')
    for (const key of ['nomi:splash:v1', 'nomi:journey-tour:v1', 'nomi:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
  })
  await win.reload({ waitUntil: 'domcontentloaded' })
  await resize(1680, 1000)

  // ══ 第 1 步：打开项目，进剪辑面 ════════════════════════════════════════════════
  const projectCard = win.locator('[data-project-card="true"]').filter({ hasText: projectName }).first()
  await expectVisible(projectCard, '项目卡没出现')
  await projectCard.hover()
  await clickOrFail(projectCard.getByRole('button', { name: /继续创作/ }).first(), `打开${projectName}`)
  await expect.poll(() => app.windows().some((candidate) => /[?&]projectId=/.test(candidate.url())),
    { message: '项目窗口没打开', timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
  win = app.windows().find((candidate) => /[?&]projectId=/.test(candidate.url())) ?? win
  win.setDefaultTimeout(30_000)
  await win.waitForLoadState('domcontentloaded')
  await resize(1680, 1000)
  await clickOrFail(win.locator('nav.nomi-stepper [data-mode="preview"]').first(), '进入预览')
  const timelinePanel = win.locator('.workbench-preview .workbench-timeline').first()
  await expectVisible(timelinePanel, '剪辑面时间轴没出现')
  await win.waitForTimeout(600)
  await snap('01-opened-empty-timeline')
  note('第一眼', '时间轴是空的，中间一句话说还没有生成好的镜头、一颗按钮带去画布。')

  // ══ 第 2 步：还没有配乐时，喇叭里直说，不摆一条拖不动的滑杆 ══════════════════════════
  const rightCard = win.locator('#editing-surface-assistant')
  const fields = rightCard.locator('[data-inspector-fields]')
  const expectSide = (side, message) => expect(rightCard, message).toHaveAttribute('data-editing-side', side)
  await expectSide('chat', '什么都没选时右边应该是和 Nomi 的对话')
  const speaker = win.locator('[data-preview-volume]')
  const musicSlider = win.locator('[data-inspector-music-volume="true"]')
  await clickOrFail(speaker, '点喇叭')
  await expectVisible(win.getByText(uiText('zh-CN', 'timelinePreview.noMusic')), '没有配乐时喇叭里没说')
  const sliders = await win.getByRole('dialog', { name: uiText('zh-CN', 'timelinePreview.volume') }).getByRole('slider').evaluateAll((all) => all.map((slider) => slider.getAttribute('aria-label')))
  check('没有配乐时喇叭里写着「还没有配乐」，能拖的只有「我听的声音」', sliders.join('、') === uiText('zh-CN', 'timelinePreview.myVolume'), sliders.join('、'))
  await clickOrFail(speaker, '收起喇叭')

  // ══ 第 3 步：从空时间轴按镜序排入三镜 ═════════════════════════════════════════
  const arrange = uiText('zh-CN', 'timelineEditor.empty.arrangeInOrder')
  await clickOrFail(timelinePanel.getByRole('button', { name: arrange, exact: true }), '按顺序排好 3 个镜头')
  await expect.poll(async () => videoClips(await persisted()).length,
    { message: '没把镜头排进时间轴', timeout: DEFAULT_TIMEOUT_MS }).toBe(3)
  const arranged = videoClips(await persisted()).slice().sort((a, b) => a.startFrame - b.startFrame)
  check('按镜序排进三镜（推门远景 → 推门近景 → 眼神反应）',
    arranged.map((clip) => clip.label).join(' / ') === SHOTS.map((shot) => shot.label).join(' / '),
    arranged.map((clip) => clip.label).join(' / '))
  check('三镜首尾相接、总长 15 秒（3 × 5s）', arranged[0].startFrame === 0 && arranged[2].endFrame === 450,
    `${arranged.map((clip) => `${clip.startFrame}-${clip.endFrame}`).join(' ')}`)
  await snap('02-arranged')
  note('按顺序排好镜头', `点「${arrange}」，三镜按镜序排入时间轴，总长 15 秒。`)

  // ══ 第 4 步：接缝加转场 → 改成淡入淡出 → 改时长 ══════════════════════════════════
  const clipA = arranged[0].id
  const clipB = arranged[1].id
  const picker = win.getByRole('dialog', { name: uiText('zh-CN', 'timelineEditor.transition.pickerTitle'), exact: true })
  const closePicker = async () => {
    const proof = await proveProbe(picker, '已打开的转场选择器')
    await clickOrFail(picker.getByRole('button', { name: uiText('zh-CN', 'timelineEditor.transition.close'), exact: true }), '关闭转场选择器')
    await expectAbsent(picker, { provenBy: proof, message: '转场选择器没有收起' })
  }
  // 接缝和属性栏共用选择器。第一下只展开，明确选择类型才写入。
  const chooseDissolve = async (trigger, label, beforeCount) => {
    await clickOrFail(trigger, label)
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await expectVisible(picker, '空接缝没有打开转场选择器')
    await expectOverlayReachable(picker, '空接缝的转场选择器')
    const dissolve = picker.getByRole('button', { name: uiText('zh-CN', 'timelineEditor.transition.types.dissolve'), exact: true })
    await expect(dissolve).toHaveAttribute('aria-pressed', 'false')
    await expectHittable(dissolve, '空接缝的叠化选项')
    expect((await persisted()).transitions ?? [], '选类型前不应写入转场').toHaveLength(beforeCount)
    await clickOrFail(dissolve, '选叠化')
    await expect(dissolve).toHaveAttribute('aria-pressed', 'true')
  }
  const seam = timelinePanel.locator('[data-timeline-seam="add"]').first()
  await seam.scrollIntoViewIfNeeded()
  await chooseDissolve(seam, '在第 1、2 镜之间点「+」打开转场选择器', 0)
  await expect.poll(async () => (await persisted()).transitions?.length ?? 0,
    { message: '选了叠化后没落下一条转场', timeout: DEFAULT_TIMEOUT_MS }).toBe(1)
  const firstTransition = (await persisted()).transitions[0]
  check('第 1、2 镜之间选叠化，默认时长 15 帧',
    firstTransition.fromClipId === clipA && firstTransition.toClipId === clipB
      && firstTransition.type === 'dissolve' && firstTransition.durationFrames === 15, JSON.stringify(firstTransition))
  await closePicker()

  const marker = timelinePanel.locator(`[data-timeline-transition][data-transition-from="${clipA}"][data-transition-to="${clipB}"]`).first()
  await clickOrFail(marker, '点开转场选择器')
  await expectVisible(picker, '转场选择器没打开')

  // ── 「打开了」≠「用得了」 ────────────────────────────────────────────────────────
  // 2026-09-06 用户真机撞上：选择器被轨道格 `.workbench-timeline-track__clips` 的
  // overflow-hidden 裁成只剩「时长 − 12f +」一条边，几种转场和「删除转场」全部露不出来。
  // 而**上一轮走查在这里判了绿**——因为它只断言 toBeVisible 然后 click，
  // 这三样证据在这一族上全都失明（rect 不受裁切影响；Playwright 点击前会把容器滚一下再点）。
  // 所以判据换成渲染结果：elementFromPoint 采样必须命中浮层自己。详见 _assert.mjs。
  const pickerReach = await expectOverlayReachable(picker, '转场选择器')
  check('转场选择器整块露出来、没被轨道格的 overflow 裁掉（不再只露「时长」一条边）',
    true, `采样命中 ${pickerReach.hits}/${pickerReach.samples}，rect=${JSON.stringify(pickerReach.rect)}`)
  for (const name of ['硬切', '叠化', '淡入淡出']) {
    await expectHittable(picker.getByRole('button', { name, exact: true }), `转场类型「${name}」`)
  }
  await expectHittable(picker.getByRole('button', { name: '删除转场' }), '「删除转场」')
  check('三种转场和「删除转场」都真的点得到（中心点 elementFromPoint 命中它们自己）', true)

  await clickOrFail(picker.getByRole('button', { name: '淡入淡出', exact: true }), '改成淡入淡出')
  await expect.poll(async () => (await persisted()).transitions[0].type,
    { message: '转场类型没改成 fade', timeout: DEFAULT_TIMEOUT_MS }).toBe('fade')
  // 改完要在**接缝标记上**看得出来（用户的眼睛只看得到这个小标记，看不到盘上的 JSON）。
  await expect(marker, '换了转场类型，接缝标记没跟着变').toHaveAttribute('data-transition-type', 'fade')
  await expectHittable(picker.getByRole('button', { name: '转场调短一帧' }), '「转场调短一帧」')
  for (let i = 0; i < 3; i += 1) await clickOrFail(picker.getByRole('button', { name: '转场调短一帧' }), '把转场调短一帧')
  await expect.poll(async () => (await persisted()).transitions[0].durationFrames,
    { message: '转场时长没改到 12 帧', timeout: DEFAULT_TIMEOUT_MS }).toBe(12)
  await expect(marker, '改了时长，接缝标记说的长度没跟着变').toHaveAttribute('aria-label', /0:00\.40/)
  check('转场选择器能改类型与时长，改动同时落盘、并在接缝标记上看得出来',
    true, JSON.stringify((await persisted()).transitions[0]))
  // 改完时长再量一次：翻转/夹视口的逻辑不能因为面板变高就把它推出去。
  await expectOverlayReachable(picker, '改完时长后的转场选择器')
  await snap('03-transition-picker')
  await closePicker()
  note('加转场', '指针靠近接缝才冒出「+」，第一次容易找不到；落下之后那道斜线有多宽就是多长，停上去写着「0:00.40」。')

  // ══ 第 5 步：选中第 2 镜 → 右边改音量 / 淡出 / 大小 ═══════════════════════════════
  const clipTwo = timelinePanel.locator(`[data-clip-id="${clipB}"]`).first()
  await clickOrFail(clipTwo, '选中第 2 镜')
  await expectSide('clip', '选中一镜，右边应该换成它的属性')
  await expect(rightCard.locator('[data-testid="preview-inspector-object"]')).toHaveAttribute('data-object-type', 'video')
  const typeInto = async (key, value) => {
    const input = fields.locator(`input[aria-label="${uiText('zh-CN', `timelinePreview.previewInspector.${key}`)}"]`)
    await input.fill(value)
    await input.press('Enter')
  }
  await typeInto('volume', '50')
  await typeInto('fadeOut', '0.50')
  await typeInto('scale', '120')
  await expect.poll(async () => {
    const clip = videoClips(await persisted()).find((item) => item.id === clipB)
    return JSON.stringify({ gainDb: Number((clip?.audio?.gainDb ?? 0).toFixed(1)), fadeOutFrames: clip?.audio?.fadeOutFrames ?? null, scale: clip?.framing?.scale ?? null })
  }, { message: '音量 / 淡出 / 大小没有落盘', timeout: DEFAULT_TIMEOUT_MS })
    .toBe(JSON.stringify({ gainDb: -6, fadeOutFrames: 15, scale: 1.2 }))
  check('音量 50% / 淡出 0.5 秒 / 大小 120%，三项都落盘', true)
  const rows = await fields.innerText()
  check('画面和片子一样是横的，有「大小」、不出「黑边」那一行', rows.includes(uiText('zh-CN', 'timelinePreview.previewInspector.scale')) && !rows.includes(uiText('zh-CN', 'timelinePreview.previewInspector.bars')), rows.replace(/\s+/g, ' '))
  await snap('04-inspector-clip')
  note('改属性', '点哪一镜右边就是哪一镜，不用去别处找；音量是百分比，淡入淡出是秒，读得懂。')

  // ══ 第 6 步：属性面板的「转场 · 入 / 出」是真入口（原来是死按钮）═══════════════════
  const transitionIn = fields.locator('[data-inspector-transition="in"]')
  const transitionOut = fields.locator('[data-inspector-transition="out"]')
  check('属性面板「入场」显示这条接缝**现在**是什么转场，不再是死的「选择」',
    (await transitionIn.getAttribute('data-inspector-transition-state')) === 'connected'
      && /淡入淡出/.test((await transitionIn.innerText()).trim()), (await transitionIn.innerText()).trim())
  check('属性面板「出场」在还没有转场时是「加转场」而不是死按钮',
    (await transitionOut.getAttribute('data-inspector-transition-state')) === 'empty', await transitionOut.innerText())
  await chooseDissolve(transitionOut, '从属性面板打开第 2、3 镜之间的转场选择器', 1)
  await expect.poll(async () => (await persisted()).transitions?.length ?? 0,
    { message: '属性面板的「出场」按钮没有真的加上转场', timeout: DEFAULT_TIMEOUT_MS }).toBe(2)
  const savedTransitions = (await persisted()).transitions
  expect(savedTransitions).toEqual(expect.arrayContaining([
    expect.objectContaining({ fromClipId: clipA, toClipId: clipB, type: 'fade', durationFrames: 12 }),
    expect.objectContaining({ fromClipId: clipB, toClipId: arranged[2].id, type: 'dissolve', durationFrames: 15 }),
  ]))
  await expect(transitionOut).toHaveAttribute('data-inspector-transition-state', 'connected')
  await closePicker()
  check('属性面板「出场」在第 2、3 镜之间落了叠化，前一处淡入淡出仍在', true)
  note('属性面板转场', '两颗按钮上直接写着现在是什么转场，不用再回时间轴上找那个小标记。')

  // ══ 第 7 步：对着这一镜说话，输入框里写的是它的名字 ═══════════════════════════════
  const askInput = win.locator(`${PREVIEW_PANEL} ${COMPOSER} [data-v4-control="input"]`).first()
  await expectVisible(askInput, '选中一镜后没有输入框')
  const askText = await askInput.locator('[data-placeholder]').first().getAttribute('data-placeholder') ?? ''
  check('输入框写着「告诉 Nomi 怎么改」这一镜，不是 clipId / 轨道 id 一串',
    askText.startsWith('告诉 Nomi 怎么改') && askText.length > '告诉 Nomi 怎么改'.length && !askText.includes(clipB) && !askText.includes('videoTrack'),
    askText)
  await snap('05-selection-ask')
  note('跟 Nomi 说话', '选着哪一镜，输入框就写着改哪一镜，不用再说「第二个镜头」。')

  // ══ 第 8 步：快捷键面板说的键位，按下去要真的是那件事 ═════════════════════════════
  await clickOrFail(timelinePanel.locator('[data-toolbar-item="more"]'), '打开「更多」')
  await clickOrFail(win.getByRole('menuitem', { name: /^快捷键/ }), '打开快捷键面板')
  const shortcuts = win.getByRole('dialog', { name: '快捷键' })
  await expectVisible(shortcuts, '快捷键面板没打开')
  const shortcutsProof = await proveProbe(shortcuts, '快捷键面板')
  const shortcutText = (await shortcuts.innerText()).replace(/\s+/g, ' ')
  check('快捷键面板列出吸附 N / 缩放与适配 / 收起 Nomi ⌘\\',
    /切换吸附 N/.test(shortcutText) && /缩小 \/ 放大 \S*− \/ − \/ \S*＋ \/ ＋/.test(shortcutText) && /看全片 ⇧?\S*Z \/ 0/.test(shortcutText) && /收起 \/ 展开 Nomi (⌘|Ctrl\+)\\/.test(shortcutText), shortcutText)
  await snap('06-shortcuts')
  await win.keyboard.press('Escape')

  // 外部 PR #710-719 合并列车（tianlinzx #719a）根因：预览/生成两个 TimelinePanel 因
  // keep-alive 同时挂载（本走查第 237 行已从默认的「生成」切到「预览」，此刻两个都在
  // DOM 里），各自注册一个 window keydown 处理 '?'。没有 defaultPrevented 去重时按一次
  // '?' 两个面板各处理一次，看起来像按了没反应。用键盘（不是按钮）按一次 '?'，
  // 面板必须真的打开。
  await expectAbsent(shortcuts, { provenBy: shortcutsProof, message: '按 Escape 后快捷键面板应已关闭（本断言的前提）' })
  await win.keyboard.press('?')
  await expectVisible(shortcuts, "按键盘 '?' 应该打开快捷键面板（两个 keep-alive 面板都注册了这个键，PR #719 之前会互相抵消）")
  await win.keyboard.press('Escape')
  await expectAbsent(shortcuts, { provenBy: shortcutsProof, message: '再次关闭快捷键面板失败' })

  const snapButton = timelinePanel.getByRole('button', { name: '吸附', exact: true }).first()
  const snapBefore = await snapButton.getAttribute('aria-pressed')
  await win.keyboard.press('n')
  await win.waitForTimeout(200)
  const snapAfter = await snapButton.getAttribute('aria-pressed')
  check('按 N 真的翻了吸附（面板上写的就是 N）', snapBefore !== snapAfter, `${snapBefore} → ${snapAfter}`)
  await win.keyboard.press('n')

  const scaleBefore = (await persisted()).scale
  const contentWidth = () => win.evaluate(() =>
    document.querySelector('.workbench-timeline')?.style.getPropertyValue('--workbench-timeline-content-width') ?? '')
  const widthBeforeZoom = await contentWidth()
  await win.keyboard.press('=')
  await win.waitForTimeout(250)
  const zoomed = await contentWidth()
  // 外部 PR #710-719 合并列车（tianlinzx #708）根因：自动 fit 的 effect 把 timeline.scale
  // 放进依赖数组——手动缩放（这里的 ⌘=）改了 scale 就立刻重跑 effect、算出同一个 fittedScale、
  // 弹回原值，手动缩放形同虚设（按了跟没按一样）。仓库没有组件测试基建能盖这条 effect；
  // timeline.scale 本身不进 persistRevision（缩放是视口态、不落盘，`persisted()` 问不出这件事），
  // 所以直接问渲染出来的内容宽度这个活信号——它是 scale 的单调函数，弹没弹回去看它就知道：
  // 修复前 = 内容宽度按下 ⌘= 后一小段时间又弹回按键前的值；修复后 = 稳稳停在放大后的宽度。
  await win.waitForTimeout(500)
  const widthSettled = await contentWidth()
  check('手动缩放（⌘=）改了内容宽度就真的留住，不被自动 fit 弹回原值（PR #708 根因）',
    zoomed !== widthBeforeZoom && widthSettled === zoomed,
    `before=${widthBeforeZoom} afterPlus=${zoomed} settled=${widthSettled}`)
  await win.keyboard.press('0')
  await win.waitForTimeout(250)
  check('缩放键 ＋ / 0 真的绑上了（tooltip 上写了十几天的键位不再是假的）', zoomed.length > 0, `scaleBefore=${scaleBefore} width=${zoomed}`)

  // ⌘\ 收展右边那张卡（收着时片子右下角站着纸人头），而吸附**不该**跟着一起翻
  const snapBeforeMeta = await snapButton.getAttribute('aria-pressed')
  await win.keyboard.press('Meta+\\')
  await win.waitForTimeout(500)
  const topbarEntry = win.locator('[data-shell-topbar] [data-shell-nomi-entry][aria-pressed="false"]')
  await expectVisible(topbarEntry, '⌘\\ 没有把 Nomi 收起（顶栏入口没回到收着）')
  check('⌘\\ 收起 Nomi 时不再顺手把吸附也翻掉（两个功能不再抢同一个键）',
    (await snapButton.getAttribute('aria-pressed')) === snapBeforeMeta)
  check('收起后叫回 Nomi 的入口只有顶栏那一颗，且带运行状态',
    await expect(topbarEntry).toHaveCount(1).then(() => true, () => false) && Boolean(await topbarEntry.getAttribute('data-status')))
  const recallEntries = await win.evaluate(() => [...document.querySelectorAll('[data-shell-nomi-entry]')]
    .filter((node) => node.getBoundingClientRect().width > 0).length)
  check('全屏上只有一个「叫回 Nomi」入口（顶栏 Nomi 入口；内容区小球、浮动胶囊与右侧竖条都已删）', recallEntries === 1, `count=${recallEntries}`)
  await snap('07-collapsed-single-entry')
  await win.keyboard.press('Meta+\\')
  await win.waitForTimeout(500)
  note('快捷键', '面板上写的键位现在按下去都真的是那件事了；之前 ⌘\\ 会同时翻吸附和收面板，完全不知道自己干了什么。')

  // ══ 第 9 步：右键菜单四件事（分割 / 裁剪 / 删除 / 删除留空当）+ ⌘Z 还原 ═══════════════
  await clickOrFail(clipTwo, '重新选中第 2 镜')
  await clipTwo.click({ button: 'right' })
  const menu = win.locator('[role="menu"]').last()
  await expectVisible(menu, '片段右键菜单没打开')
  const mac = process.platform === 'darwin'
  const keepGapKey = mac ? '⇧⌫' : 'Shift+⌫'
  const undoKey = mac ? '⌘Z' : 'Ctrl+Z'
  const menuItems = (await menu.getByRole('menuitem').allInnerTexts()).map((text) => text.trim().replace(/\s+/g, ' '))
  const expected = generatedClipMenu(uiText).map(({ label, shortcut }) => shortcut ? `${label} ${shortcut}` : label)
  check(`片段右键 ${expected.length} 项顺序与快捷键，删除写 ⌫、留空当写 ${keepGapKey}`,
    isDeepStrictEqual(menuItems, expected), menuItems.join(' · '))
  await clickOrFail(menu.getByRole('menuitem', { name: /^删除 ?⌫/ }), '删除第 2 镜')
  await expect.poll(async () => videoClips(await persisted()).length,
    { message: '删除没生效', timeout: DEFAULT_TIMEOUT_MS }).toBe(2)
  const rippled = videoClips(await persisted()).slice().sort((a, b) => a.startFrame - b.startFrame)
  check('删除把后面的镜头前移补空（不是留个洞）', rippled[1].startFrame === rippled[0].endFrame,
    rippled.map((clip) => `${clip.startFrame}-${clip.endFrame}`).join(' '))
  await win.keyboard.press('ControlOrMeta+z')
  await expect.poll(async () => videoClips(await persisted()).length,
    { message: `一次 ${undoKey} 没把删除还原`, timeout: DEFAULT_TIMEOUT_MS }).toBe(3)
  check(`一次 ${undoKey} 就把删除整个还原`, true)

  // ⇧⌫ 只删这一段、空当留着（和菜单上写的一样）
  await clickOrFail(timelinePanel.locator(`[data-clip-id="${clipB}"]`).first(), '再选中第 2 镜')
  await win.keyboard.press('Shift+Backspace')
  await expect.poll(async () => videoClips(await persisted()).length,
    { message: `${keepGapKey} 没删掉片段`, timeout: DEFAULT_TIMEOUT_MS }).toBe(2)
  const afterShiftDelete = videoClips(await persisted()).slice().sort((a, b) => a.startFrame - b.startFrame)
  check(`${keepGapKey} 删掉这一段、后面的镜头原地不动（留空当）`,
    afterShiftDelete[1].startFrame > afterShiftDelete[0].endFrame,
    afterShiftDelete.map((clip) => `${clip.startFrame}-${clip.endFrame}`).join(' '))
  await win.keyboard.press('ControlOrMeta+z')
  await expect.poll(async () => videoClips(await persisted()).length, { timeout: DEFAULT_TIMEOUT_MS }).toBe(3)
  await snap('08-context-menu-and-delete')
  note('右键', `⌫ 靠拢、${keepGapKey} 留空当，按一次 ${undoKey} 还原。`)

  // ══ 第 10 步：轨道空白处右键「从素材库添加…」要真的打开最左边的「素材」 ═══════════════
  // 空着的行不出现，所以在画面那一行的片尾后面右键。
  // 片段在页面里按编号排，不按先后，所以比谁最靠右，不取「最后一个」。
  const filmEnd = await timelinePanel.locator('[data-testid="timeline-clip"]').evaluateAll((clips) => clips
    .map((clip) => clip.getBoundingClientRect())
    .reduce((last, box) => (box.right > last.right ? box : last)))
  await win.mouse.click(filmEnd.right + 40, filmEnd.top + filmEnd.height / 2, { button: 'right' })
  const trackMenu = win.locator('[role="menu"]').last()
  await expectVisible(trackMenu, '轨道空白处右键菜单没打开')
  await clickOrFail(trackMenu.getByRole('menuitem', { name: /从素材库添加/ }), '从素材库添加…')
  const assets = railDrawerPanel(win, 'assets')
  await expectVisible(assets, '「从素材库添加…」没有打开最左边的「素材」')
  check('轨道空白处右键「从素材库添加…」真的打开最左边的「素材」（原来点了没反应）', true)
  await snap('09-assets')
  await closeRailDrawer(win, 'assets')

  // ══ 第 11 步：配乐进音频轨 → 轨道头静音 → 整体音量滑杆解禁并写盘 ══════════════════
  await openRailDrawer(win, 'assets', '剪辑页直接打开素材，试听配乐')
  const musicName = uiTextWith('zh-CN', 'assetLibrary.previewAria', { name: MUSIC_FILE })
  const musicCell = assets.getByRole('button', { name: musicName, exact: true })
  await clickOrFail(musicCell, '先试听，不改片子')
  const audition = win.getByRole('dialog', { name: musicName, exact: true })
  const auditionProof = await proveProbe(audition, '试听窗显示正在试听的这首配乐')
  await expectVisible(audition.locator('audio[controls]'), '试听窗缺少音频控件')
  await expect(audition.locator('audio[controls]')).toHaveAttribute('aria-label', MUSIC_FILE)
  await clickOrFail(audition.getByRole('button', { name: uiText('zh-CN', 'assetLibrary.previewClose'), exact: true }), '收起试听')
  await expectAbsent(audition, { provenBy: auditionProof, message: '试听窗没有收起' })
  expect((await persisted()).tracks.find((track) => track.id === 'audioTrack')?.clips ?? [], '试听后不应写入音频轨').toHaveLength(0)
  await clickOrFail(assets.getByRole('button', { name: uiTextWith('zh-CN', 'timelineEditor.addNamed', { name: MUSIC_FILE }), exact: true }), '明确加入这首配乐')
  await expect.poll(async () => ((await persisted()).tracks.find((track) => track.id === 'audioTrack')?.clips ?? []).length,
    { message: '配乐没有落到音频轨', timeout: DEFAULT_TIMEOUT_MS }).toBe(1)
  check('点配乐试听不落盘，明确加入后音频轨只多一段', true)
  // 第一段配乐必须铺在片头：落在播放头上会让 15 秒的片子导出成 22 秒，多出来的那一截是黑场。
  check('第一段配乐铺在片头（不是随手停在哪就从哪开始）',
    ((await persisted()).tracks.find((track) => track.id === 'audioTrack')?.clips ?? [])[0]?.startFrame === 0,
    `startFrame=${((await persisted()).tracks.find((track) => track.id === 'audioTrack')?.clips ?? [])[0]?.startFrame}`)

  await closeRailDrawer(win, 'assets')
  const musicTrack = timelinePanel.locator('[data-track-type="audio"]').first()
  await clickOrFail(musicTrack.getByRole('button', { name: '静音轨道' }).first(), '把配乐轨静音')
  await expect.poll(async () => ((await persisted()).tracks.find((track) => track.id === 'audioTrack')?.clips ?? [])[0]?.audio?.muted ?? false,
    { message: '轨道头静音没写进 clip.audio', timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
  check('轨道头静音写进 clip.audio（导出据此走）', true)
  await clickOrFail(musicTrack.getByRole('button', { name: '取消轨道静音' }).first(), '取消配乐轨静音')

  await clickTimelineBlank(win)
  await expectSide('chat', '点轨道空白处应当取消选中、回到对话')
  check('点轨道空白处能取消选中、回到对话', true)
  await clickOrFail(speaker, '点喇叭')
  await musicSlider.getByRole('slider').focus()
  for (let step = 0; step < 50; step++) await win.keyboard.press('ArrowLeft')
  await expect.poll(async () => ((await persisted()).tracks.find((track) => track.id === 'audioTrack')?.clips ?? [])[0]?.audio?.gainDb ?? null,
    { message: '喇叭里的「配乐音量」没有写进 clip.audio', timeout: DEFAULT_TIMEOUT_MS }).toBeCloseTo(-6.02, 1)
  check('喇叭里的「配乐音量」真的改配乐：拖到 50% 存下的是 -6 分贝', true)
  await snap('10-music-track')
  await clickOrFail(speaker, '收起喇叭')
  note('配乐', '拖进去就成了一条轨，静音钮在轨道头一眼看得到；空轨时那颗静音钮是灰的并写明原因，不用怀疑自己点错了。')

  // ══ 第 12 步：字幕 → 改字体 → 右键「对齐到所在镜头」 ═══════════════════════════════
  const controls = win.locator('[data-preview-controls]')
  await clickOrFail(controls.getByRole('button', { name: uiText('zh-CN', 'timelinePreview.addText'), exact: true }), '片子下面那排的「文字」')
  await clickOrFail(win.getByRole('menuitem', { name: '字幕', exact: true }), '加一条字幕')
  // 加完直接进打字，写一句回车，字就留下。
  const caption = win.locator('.workbench-preview-player textarea').first()
  await expectVisible(caption, '加字幕后直接能打字')
  await caption.fill('雨停了')
  await caption.press('Enter')
  await expect.poll(async () => (await persisted()).textClips.length,
    { message: '字幕没加上', timeout: DEFAULT_TIMEOUT_MS }).toBe(1)
  await expectSide('text', '加完字幕，右边应该就是这一句')
  await clickOrFail(fields.locator('[data-text-font="songti"]'), '把字幕字体改成宋体')
  await expect.poll(async () => (await persisted()).textClips[0]?.fontFamily ?? '',
    { message: '字体没写进字幕', timeout: DEFAULT_TIMEOUT_MS }).toBe('songti')
  check('字幕能改字体，改动落盘', true, (await persisted()).textClips[0]?.fontFamily)

  // 把字幕挪到第 2 镜身上，再用右键「对齐到所在镜头」把它对齐
  const textClipId = (await persisted()).textClips[0].id
  const textClipNode = timelinePanel.locator(`[data-text-clip-id="${textClipId}"]`).first()
  await textClipNode.click({ button: 'right' })
  const textMenu = win.locator('[role="menu"]').last()
  await expectVisible(textMenu, '字幕右键菜单没打开')
  await clickOrFail(textMenu.getByRole('menuitem', { name: '对齐到所在镜头' }), '对齐到所在镜头')
  await expect.poll(async () => {
    const state = await persisted()
    const caption = state.textClips[0]
    const shot = videoClips(state).find((clip) => clip.startFrame <= (caption.startFrame + caption.endFrame) / 2 && (caption.startFrame + caption.endFrame) / 2 < clip.endFrame)
      ?? videoClips(state)[0]
    return `${caption.startFrame}-${caption.endFrame} vs ${shot.startFrame}-${shot.endFrame}`
  }, { message: '「对齐到所在镜头」没有把字幕对到镜头上', timeout: DEFAULT_TIMEOUT_MS })
    .toMatch(/^(\d+)-(\d+) vs \1-\2$/)
  check('字幕右键「对齐到所在镜头」真的把起止对到那一镜（原来点了只是把菜单关掉）', true,
    JSON.stringify((await persisted()).textClips[0]))
  await snap('11-caption')
  note('字幕', '加完直接选中，右边就是这一句，五种字体摆着看着挑；「对齐到所在镜头」省掉了手动拖两条边。')

  // ══ 第 13 步：导出 720p → ffprobe 验尺寸 / 时长 / 音轨 / 接缝混合帧 ══════════════════
  // `.partial.mp4` 是导出**进行中**的半成品，ffprobe 读它必然报 moov atom not found。
  // 只认最终产物，否则走查会把「还没写完」误判成「导出坏了」。
  // 导出要等多久是**机器**说了算（1080p 比 720p 慢，本机同时还跑着别的 worktree 的套件），
  // 所以别拿墙钟去猜「应该导完了」——那种等法单跑绿、机器一忙就红（R18 拦的正是这一族）。
  // 判据换成产品自己的信号：顶栏导出按钮忙就接着等，恢复空闲还没出文件才算失败。
  const exportBusy = async () => win.locator('[data-shell-topbar] [data-shell-export][data-export-busy="true"]').isVisible()
  const findExport = async (since) => {
    // 进入忙态之前先给几轮宽限，别把「还没开始」当成「已经结束」。
    let idleRounds = 0
    for (let attempt = 0; attempt < 400; attempt += 1) {
      await win.waitForTimeout(1500)
      const found = []
      const scan = (dir, depth = 0) => {
        if (depth > 5) return
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name)
          if (entry.isDirectory()) scan(full, depth + 1)
          else if (entry.name.endsWith('.mp4') && !entry.name.includes('.partial.')
            && full.includes(`${path.sep}exports${path.sep}`) && fs.statSync(full).mtimeMs > since) found.push(full)
        }
      }
      scan(projectsDir)
      if (found.length) return found.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]
      // 文件是导完之后才落盘的，按钮恢复空闲与文件出现之间有一小段空窗——
      // 所以「不忙」要连着数轮成立才算数，一帧的空窗不作数。
      idleRounds = (await exportBusy()) ? 0 : idleRounds + 1
      if (attempt >= 8 && idleRounds >= 6) return null
    }
    return null
  }
  const resolution = (value) => (card) => clickOrFail(card.getByRole('radio', { name: value, exact: true }), `导出小卡里选 ${value}`)
  const exportedBefore = Date.now()
  await startPreviewExport(win, '导出 MP4（720p）', resolution('720p'))
  const exported720 = await findExport(exportedBefore)
  check('导出真的产出了 MP4 文件', Boolean(exported720), exported720 ?? '未找到导出产物')
  if (exported720) {
    const probe = JSON.parse(execFileSync(ffprobePath, ['-v', 'error', '-show_streams', '-show_entries', 'format=duration', '-of', 'json', exported720], { encoding: 'utf8' }))
    const video = probe.streams.find((stream) => stream.codec_type === 'video')
    const audio = probe.streams.find((stream) => stream.codec_type === 'audio')
    check('小卡里选 720p，导出的片子就是 1280×720', video?.width === 1280 && video?.height === 720, `${video?.width}x${video?.height}`)
    check('导出时长 ≈ 15 秒（转场吃掉的那一点在容差内）', Math.abs(Number(probe.format.duration) - 15) < 1.2, `${probe.format.duration}s`)
    check('导出带音轨（配乐真的混进去了）', Boolean(audio), audio?.codec_name ?? 'none')

    // 接缝混合帧：第 1、2 镜的接缝在 5s，转场 12 帧（0.4 秒）。转场落在接缝哪一侧属于
    // 渲染细节，所以扫接缝前后半秒的若干帧，只要求**存在**一帧既不是纯第 1 镜色也不是纯
    // 第 2 镜色——那就证明导出真的把转场渲染进去了，而不是悄悄退回硬切。
    // 只钉死一个时刻的话，钉在过渡带外面就会得到「纯色 = 没渲染」的假红。
    const sampled = []
    for (const at of ['4.80', '4.90', '5.00', '5.10', '5.20', '5.30']) {
      const framePath = path.join(root, `seam-${at}.png`)
      execFileSync(ffmpegPath, ['-v', 'error', '-y', '-ss', at, '-i', exported720, '-frames:v', '1', framePath], { timeout: 60_000 })
      const raw = execFileSync(ffmpegPath, ['-v', 'error', '-i', framePath, '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { timeout: 60_000 })
      sampled.push({ at, rgb: [raw[0], raw[1], raw[2]] })
    }
    const distance = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])
    const blended = sampled.filter(({ rgb }) => distance(rgb, SHOTS[0].rgb) > 40 && distance(rgb, SHOTS[1].rgb) > 40)
    const sampleText = sampled.map(({ at, rgb }) => `${at}s=rgb(${rgb.join(',')})`).join(' ')
    check('接缝附近存在混合帧，不是硬切（导出真的渲染了转场）', blended.length > 0, sampleText)
    // 这条转场是「淡入淡出」——中间必须**压暗**。它曾经在 YUV 里做 blend，把 U/V 拉向 0
    // 而不是 128 的中性值，于是接缝上闪出一帧亮绿（实测 rgb(0,138,0)）：一样满足「不是硬切」，
    // 但用户看到的是一道绿光。所以这里要额外钉死「暗」，不能只钉「变了」。
    const luma = (rgb) => 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]
    check('「淡入淡出」在接缝中间真的压到暗，不是闪一道绿光',
      sampled.some(({ rgb }) => luma(rgb) < 60), sampleText)

    // 真实素材那一头的判据：第 3 镜（10–15 秒）在成品里必须是**真画面**。
    // 纯色板做成的走查永远回答不了「真视频走不走得通这条管线」——8×8 缩略图的通道跨度
    // 在纯色上恒为 0，在真实画面上是几十到上百。
    const realGridPath = path.join(root, 'real-shot-frame.png')
    execFileSync(ffmpegPath, ['-v', 'error', '-y', '-ss', '12.5', '-i', exported720, '-frames:v', '1', realGridPath], { timeout: 60_000 })
    const realGrid = execFileSync(ffmpegPath, ['-v', 'error', '-i', realGridPath, '-vf', 'scale=8:8', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { timeout: 60_000 })
    const spread = Math.max(...realGrid) - Math.min(...realGrid)
    check('第 3 镜用的是真实素材，且真的渲进了成品（12.5s 处 8×8 采样有真实明暗跨度，不是纯色板）',
      spread > 60, `spread=${spread}`)
  }
  await snap('12-exported-720p')

  // 1080p 再导一次，验分辨率真的跟着小卡走
  const exported1080Before = Date.now()
  await startPreviewExport(win, '导出 MP4（1080p）', resolution('1080p'))
  const exported1080 = await findExport(exported1080Before)
  if (exported1080) {
    const probe = JSON.parse(execFileSync(ffprobePath, ['-v', 'error', '-show_streams', '-of', 'json', exported1080], { encoding: 'utf8' }))
    const video = probe.streams.find((stream) => stream.codec_type === 'video')
    check('把导出分辨率改成 1080p，导出的片子真的变成 1080 高', video?.height === 1080, `${video?.width}x${video?.height}`)
  } else {
    check('把导出分辨率改成 1080p，导出的片子真的变成 1080 高', false, '未找到 1080p 导出产物')
  }
  await snap('13-exported-1080p')
  note('导出', '导出按钮固定在顶栏右上，点开就是清晰度和质量，选完下面那颗黑钮就导。')

  console.log('\n=== 判据 ===')
  for (const [name, ok, detail] of verdicts) console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`)
  console.log('\n=== 情绪摩擦日志 ===')
  for (const [step, feeling] of friction) console.log(`  · 「${step}」${feeling}`)
  console.log(`\n截图目录：${shotsDir}`)
  const failed = verdicts.filter(([, ok]) => !ok)
  if (failed.length) throw new Error(`剪辑面真实用户走查有 ${failed.length} 条不达合同：${failed.map(([name]) => name).join(' / ')}`)
  console.log('剪辑面真实用户走查通过')
} catch (error) {
  failure = error
  try { await win.screenshot({ path: path.join(shotsDir, 'FAIL.png') }) } catch { /* window already gone */ }
} finally {
  await app.close().catch(() => undefined)
}
if (failure) { console.error(failure); process.exit(1) }
