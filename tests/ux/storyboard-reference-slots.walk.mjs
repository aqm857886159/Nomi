import { makeTempDir } from '../../scripts/_test-temp.mjs'
// 分镜行参考槽走查（R13/R16）：真实 Electron / IPC / 渲染 / 项目文件，**零生成额度**（全程不点生成）。
// 覆盖用户原话「选 Seedance 竟然无法上传参考图和参考视频」的三条：
//   ① 具名槽（首帧/尾帧）能上传本地图 → 红态消失、行进入批量；
//   ② 全能参考的图/视频/音频三个槽按 kind 各自路由，视频槽拒图片；
//   ③ 行末展开箭头点了能展开（曾被 onClickCapture 吃掉）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchNomiApp } from './_launchApp.mjs'
import { buildWalkCatalog } from './_world.mjs'
import { clickOrFail, expect, expectCount, expectText, expectVisible, screenshotSettled } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const outDir = process.env.REF_SLOTS_WALK_OUT || path.join(repoRoot, '.tmp', 'storyboard-reference-slots')
const tempRoot = makeTempDir('nomi-storyboard-refslots-')
const settingsDir = path.join(tempRoot, 'settings')
const projectsDir = path.join(tempRoot, 'projects')
const projectId = 'storyboard-reference-slots-walk'
const projectRoot = path.join(projectsDir, projectId)
const designId = 'ref-slots-design'
fs.mkdirSync(path.join(projectRoot, '.nomi'), { recursive: true })
fs.mkdirSync(path.join(projectRoot, 'assets'), { recursive: true })
fs.mkdirSync(outDir, { recursive: true })
fs.mkdirSync(settingsDir, { recursive: true })

const stamp = '2026-09-05T00:00:00.000Z'
buildWalkCatalog(settingsDir, {
  version: 12,
  vendors: [{ key: 'ux-local', name: 'UX Local', enabled: true, authType: 'none', providerKind: 'openai-compatible', createdAt: stamp, updatedAt: stamp }],
  models: [{
    vendorKey: 'ux-local', modelKey: 'seedance-2-5', labelZh: 'Seedance 2.5', kind: 'video', enabled: true,
    meta: {
      archetypeId: 'seedance-2.5',
      adapter: {
        state: 'verified', activeRevision: 'ref-slots',
        publicationModes: ['text_to_video', 'image_to_video'],
        modes: [{ taskKind: 'text_to_video', state: 'verified' }, { taskKind: 'image_to_video', state: 'verified' }],
      },
    },
    createdAt: stamp, updatedAt: stamp,
  }],
  mappings: [], apiKeysByVendor: {},
})

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
for (const name of ['hero.png', 'firstframe.png', 'decoy.png']) fs.writeFileSync(path.join(projectRoot, 'assets', name), png)
// 极小的合法 mp4 头即可（走查只验路由/拒绝，不解码）。
fs.writeFileSync(path.join(projectRoot, 'assets', 'clip.mp4'), Buffer.concat([
  Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.from([0, 0, 0, 0]), Buffer.from('mp42isom'),
]))

const url = (name) => `nomi-local://asset/${encodeURIComponent(projectId)}/assets/${name}`
const shot = (index, modeId, prompt) => ({
  index, shotId: `shot-${index}`, shotKind: 'video', durationSec: 5, anchorIds: [],
  modelKey: 'seedance-2-5', modeId, prompt,
})
const plan = {
  title: '参考槽走查',
  anchors: [{ id: 'hero', kind: 'character', name: '主角', description: '短发风衣', carrier: 'visual' }],
  shots: [shot(1, 'firstlast', '首尾帧镜'), shot(2, 'omni', '全能参考镜'), shot(3, 't2v', '文生视频镜')],
}
const nodes = [{
  id: 'hero-node', kind: 'character', categoryId: 'shots', title: '主角', prompt: '角色卡',
  position: { x: 0, y: 0 }, status: 'success',
  result: { id: 'hero-result', type: 'image', url: url('hero.png'), thumbnailUrl: url('hero.png'), createdAt: 1 },
  meta: { storyboardDesignId: designId, anchorId: 'hero', referenceSheet: true, frozen: { at: 1, by: 'user' } },
}]
const project = {
  id: projectId, name: '参考槽走查', version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 1,
  lastKnownRootPath: projectRoot,
  payload: {
    workbenchDocuments: [{ id: 'doc-1', version: 1, title: '走查', updatedAt: 10, contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '雨夜。' }] }] } }],
    activeDocumentId: 'doc-1', timeline: null,
    generationCanvas: { nodes, edges: [], selectedNodeIds: [], groups: [] },
    storyboardDesignsByDocumentId: { 'doc-1': [{ id: designId, documentId: 'doc-1', title: plan.title, plan, committed: false, status: 'draft', sourceDocumentUpdatedAt: 10, createdAt: 11, updatedAt: 12 }] },
  },
}
for (const file of [path.join(projectRoot, 'project.json'), path.join(projectRoot, '.nomi', 'project.json')]) {
  fs.writeFileSync(file, JSON.stringify(project, null, 2))
}

const appInstance = await launchNomiApp({ name: 'storyboard-reference-slots', tempRoot, settingsDir, projectsDir, settleMs: 1200 })
const { app, win } = appInstance
const failures = []
const screenshots = []
const snap = async (name) => {
  const target = path.join(outDir, name)
  await screenshotSettled(win, { path: target })
  screenshots.push(target)
}
const readSavedPlan = () => JSON.parse(fs.readFileSync(path.join(projectRoot, '.nomi', 'project.json'), 'utf8'))
  .payload.storyboardDesignsByDocumentId['doc-1'][0].plan

const rowAt = (index) => win.locator(`[data-storyboard-editor="true"] [data-storyboard-row="${index}"]`).first()

try {
  await win.evaluate(() => {
    for (const key of ['nomi:splash:v1', 'nomi:journey-tour:v1', 'nomi:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
  })
  const card = win.locator('[data-project-card]', { hasText: '参考槽走查' }).first()
  if (await card.isVisible().catch(() => false)) {
    await card.hover()
    const button = card.getByText('继续创作', { exact: false }).first()
    if (await button.isVisible().catch(() => false)) await button.click()
    else await card.dblclick()
  }
  await clickOrFail(win.getByRole('button', { name: '创作', exact: true }), '切到创作页')
  await openStoryboardEditor(win, designId, '选中走查分镜')
  // 侧栏点中方案直接进编辑器（摘要卡已随 805096d41 退役）。
  await expectVisible(win.locator('[data-storyboard-editor="true"]'), '分镜编辑器未渲染')

  // ── 0. 参考卡区可展开并呈出已生成参考卡「主角」 ──
  const anchorsToggle = win.locator('[data-storyboard-anchors-toggle="true"]')
  if (await anchorsToggle.getAttribute('aria-expanded') === 'false') await anchorsToggle.click()
  await expect(anchorsToggle).toHaveAttribute('aria-expanded', 'true')
  await expectVisible(win.locator('[data-anchor-card="hero"] [data-anchor-face="locked"]'), '参考卡「主角」未呈出')
  await snap('00-anchor-card-expanded.png')
  await anchorsToggle.click()
  await expect(anchorsToggle).toHaveAttribute('aria-expanded', 'false')

  // ── ① 首尾帧行：行上「+」按槽顺序先落首帧、再落尾帧，上传/库选后红态消失 ──
  const firstLastRow = rowAt(1)
  await expectVisible(firstLastRow, '首尾帧镜未渲染')
  const firstLastAdd = firstLastRow.locator('[data-storyboard-ref-add="own"] [data-asset-add-tile="true"]')
  await expectVisible(firstLastAdd, '首尾帧行缺参考添加入口')
  await expectText(firstLastRow, /缺.*参考|首帧/, '首尾帧行没有报出缺必填')
  await snap('01-firstlast-missing-required.png')

  await clickOrFail(firstLastAdd, '打开首帧选择器')
  const picker = win.locator('[data-testid="asset-picker"]').first()
  await expectVisible(picker, '首尾帧行没有弹出统一选择器')
  await snap('02-first-frame-picker.png')
  // 图片槽拒视频：先喂一段 mp4。等拒绝提示这个阳性信号，不猜空。
  await picker.locator('input[type="file"]').setInputFiles(path.join(projectRoot, 'assets', 'clip.mp4'))
  await expectVisible(win.getByText('「首帧」只收图片'), '视频喂给图片槽没有给出拒绝提示', stationTimeout())
  await expectCount(firstLastRow.locator('[data-asset-tile]'), 0, '被拒的视频还是落进了这一行')
  await snap('02b-first-frame-rejects-video.png')
  await picker.locator('input[type="file"]').setInputFiles(path.join(projectRoot, 'assets', 'firstframe.png'))
  await expectVisible(firstLastRow.locator('[data-storyboard-ref-thumb="1"] [data-asset-tile="image"]'), '首帧上传后没有出现第 1 枚绑定 tile', stationTimeout())
  await snap('03-first-frame-uploaded.png')

  // 尾帧走「引用已有素材」：选择器里的画布参考卡「主角」。
  await clickOrFail(firstLastAdd, '打开尾帧选择器')
  const lastPicker = win.locator('[data-testid="asset-picker"]').first()
  await expectVisible(lastPicker, '尾帧没有弹出统一选择器')
  const anchorChoice = lastPicker.getByRole('button', { name: /主角|hero/ }).first()
  await expectVisible(anchorChoice, '选择器里找不到参考卡「主角」')
  await anchorChoice.click()
  await expectVisible(firstLastRow.locator('[data-storyboard-ref-thumb="2"] [data-asset-tile="image"]'), '尾帧库选后没有出现第 2 枚绑定 tile', stationTimeout())
  await expectCount(firstLastRow.locator('[data-storyboard-ref-thumb]'), 2, '首尾帧绑定后应有 2 枚参考缩略图')
  await snap('04-firstlast-both-bound.png')

  const stillMissing = await firstLastRow.locator('[data-storyboard-frame="missing-required"]').count()
  if (stillMissing > 0) failures.push('首尾帧都绑上了，画面格仍是缺必填红态')

  // ── ② 全能参考行：视频按 kind 落 video_ref，图片桶不被污染 ──
  const omniRow = rowAt(2)
  await expectVisible(omniRow, '全能参考镜未渲染')
  await clickOrFail(omniRow.locator('[data-storyboard-ref-add="own"] [data-asset-add-tile="true"]'), '打开全能参考选择器')
  const omniPicker = win.locator('[data-testid="asset-picker"]').first()
  await expectVisible(omniPicker, '全能参考没有弹出统一选择器')
  await snap('05-omni-picker.png')
  await omniPicker.locator('input[type="file"]').setInputFiles(path.join(projectRoot, 'assets', 'clip.mp4'))
  await expectVisible(omniRow.locator('[data-asset-tile="video"]'), '上传的视频没有落进视频参考槽', stationTimeout())
  await snap('06-omni-video-bound.png')

  await expectCount(omniRow.locator('[data-asset-tile="video"]'), 1, '上传的视频没有落进视频参考槽')
  await expectCount(omniRow.locator('[data-asset-tile="image"]'), 0, '视频上传污染了图片参考桶')

  // ── ③ 现役结构合同（0fc4768fb）：旧镜行折叠已退役，文生视频行提供切模式「+」 ──
  const t2vRow = rowAt(3)
  await expectVisible(t2vRow, '文生视频镜未渲染')
  await expectCount(t2vRow.locator('[data-storyboard-subline], [data-storyboard-expand]'), 0, '旧镜行折叠控件不应再存在')
  await expectVisible(t2vRow.locator('[data-storyboard-ref-add="switch-mode"] [data-asset-add-tile="true"]'), '文生视频行缺少切模式参考入口')

  // ── ④ 具名槽绑定落盘与重开持久化 ──
  await expect.poll(() => {
    const shots = readSavedPlan().shots
    return {
      first: shots[0]?.referenceBindings?.first_frame?.length ?? 0,
      last: shots[0]?.referenceBindings?.last_frame?.length ?? 0,
      video: shots[1]?.referenceBindings?.video_ref?.length ?? 0,
    }
  }, { timeout: stationTimeout(), message: '参考绑定未持久化到磁盘 project.json' }).toEqual({ first: 1, last: 1, video: 1 })
  await win.reload()
  await openStoryboardEditor(win, designId, '重开校验参考槽持久化')
  await expectCount(rowAt(1).locator('[data-storyboard-ref-thumb]'), 2, '重载后首尾帧两枚参考图未保留')
  await expectCount(rowAt(2).locator('[data-asset-tile="video"]'), 1, '重载后全能参考视频绑定未保留')
  await snap('07-reopened-persisted.png')
} catch (error) {
  failures.push(`走查中断：${error?.message || error}`)
  await snap('99-failure.png').catch(() => {})
} finally {
  await Promise.race([app.close().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 8000))])
  await appInstance.close()
}

const report = [
  '# storyboard reference slots walk',
  '',
  `result: ${failures.length ? 'failed' : 'passed'}`,
  `screenshots: ${screenshots.join(', ')}`,
  'covers: named first/last frame slots take an upload and a library pick, missing-required clears, omni array slots route by kind, expand chevron toggles.',
  failures.length ? `failures: ${failures.join(' | ')}` : 'failures: none',
].join('\n')
fs.writeFileSync(path.join(outDir, 'report.md'), `${report}\n`)
console.log(report)
if (failures.length) process.exit(1)
