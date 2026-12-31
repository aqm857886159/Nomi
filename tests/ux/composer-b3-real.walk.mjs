// 生成框 B3（I-b1a）**真机闭环**：打包同构的 Electron（开发态）+ 隔离资料目录（临时目录里的项目 / 设置 / userData），
// 全程**不点生成、不花钱**（目录里是本机 ux-local 供应商，没有任何 key 和外网；主进程网络闸只放行本机）。
//
// 一条用户路径把改造的每一处都走到：
//   画布节点生成框（选中 → 参考行小图 / 悬停小提示 / 悬停大图 / 提示词里的「小图 + 名字」）
//   → 底栏方式格（2026-11-12 起方式按输入现算：放不下全部输入的方式置灰并说原因）→ 首尾帧对调 → 参数面板改比例
//   → 加参考（「+」→ 和打 @ 同一张列表 → 底下「上传参考」真上传一张图）
//   → 切模型（菜单分别显示模型名与能力说明）
//   → 四个复用宿主：节点错误报告 / 列表详情 / Agent 输入框的参考钮 / 分镜表镜头行。
// 中文 + 浅色一遍、英文 + 暗色一遍；截图写入 walkEvidenceDir 返回的目录，结束时打印路径。
//
// 用法：先 pnpm run build；node tests/ux/composer-b3-real.walk.mjs
import { stationTimeout } from './_station-budget.mjs'
import { uiText, uiTextPattern } from './full-walk/invariants.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import { buildWalkCatalog } from './_world.mjs'
import { clickOrFail, expectAbsent, expectVisible, proveProbe, screenshotSettled } from './_assert.mjs'
import { pickThroughPlus, plusFileInput } from './_composerPlus.mjs'
import { canvasFitView, collapseAgentPanel, ensureAgentPanelOpen } from './_shell.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
import { closeModeMenu, modeName, openModeMenu, pickMode as pickModeRow } from './_modeMenu.mjs'
import { MIN_WINDOW } from './_minWindow.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const evidenceDir = walkEvidenceDir({ configured: process.env.NOMI_WALK_OUT })
process.env.EVIDENCE_DIR ||= evidenceDir
const optionLabel = '[data-nomi-select-option-label]'
const optionDescription = '[data-nomi-select-option-description]'

const failures = []
const passed = []
function check(name, ok, detail) {
  if (ok) { passed.push(name); console.log(`  ✓ ${name}`) } else { failures.push(`${name}${detail ? ` — ${detail}` : ''}`); console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`) }
}

const STAMP = '2026-10-19T00:00:00.000Z'
function seedProfile(root) {
  const settingsDir = path.join(root, 'settings')
  const projectsDir = path.join(root, 'projects')
  const projectId = 'composer-b3-real'
  const projectRoot = path.join(projectsDir, projectId)
  for (const dir of [path.join(projectRoot, '.nomi'), path.join(projectRoot, 'assets'), settingsDir]) fs.mkdirSync(dir, { recursive: true })
  const adapter = (state = 'verified') => ({ state, activeRevision: 'b3', publicationModes: ['text_to_video', 'image_to_video'], modes: [{ taskKind: 'text_to_video', state }, { taskKind: 'image_to_video', state }] })
  const model = (modelKey, labelZh, kind, archetypeId) => ({
    vendorKey: 'ux-local', modelKey, labelZh, kind, enabled: true, createdAt: STAMP, updatedAt: STAMP,
    meta: { archetypeId, ...(kind === 'video' ? { adapter: adapter() } : {}) },
  })
  buildWalkCatalog(settingsDir, {
    version: 12,
    vendors: [{ key: 'ux-local', name: 'UX Local', enabled: true, authType: 'none', providerKind: 'openai-compatible', createdAt: STAMP, updatedAt: STAMP }],
    models: [
      model('seedance-2-5', 'Seedance 2.5', 'video', 'seedance-2.5'),
      model('wan2.7', 'Wan 2.7', 'video', 'wan-2.7'),
      model('veo3.1', 'Veo 3.1', 'video', 'veo-3.1'),
      model('gpt-image-2', 'GPT Image 2', 'image', 'gpt-image-2'),
    ],
    mappings: [], apiKeysByVendor: {},
  })
  const demo = (name) => path.join(repoRoot, 'resources/onboarding-demo', name)
  fs.copyFileSync(demo('shot-1.jpg'), path.join(projectRoot, 'assets', 'portrait.jpg'))
  fs.copyFileSync(demo('shot-2.jpg'), path.join(projectRoot, 'assets', 'seaside.jpg'))
  fs.copyFileSync(demo('shot-3.jpg'), path.join(projectRoot, 'assets', 'forest.jpg'))
  fs.copyFileSync(demo('shot-4.jpg'), path.join(projectRoot, 'assets', 'upload-me.jpg'))
  const url = (name) => `nomi-local://asset/${encodeURIComponent(projectId)}/assets/${name}`
  const imageNode = (id, title, file, x) => ({
    id, kind: 'image', categoryId: 'shots', title, prompt: '', position: { x, y: 0 }, size: { width: 220, height: 124 }, status: 'success',
    result: { id: `${id}-r`, type: 'image', url: url(file), thumbnailUrl: url(file), createdAt: 1 },
  })
  const videoMeta = (extra = {}) => ({ modelKey: 'seedance-2-5', modelVendor: 'ux-local', vendor: 'ux-local', archetype: { id: 'seedance-2.5', modeId: 'omni' }, aspect_ratio: '16:9', duration: 5, ...extra })
  const mention = (file) => `@[asset:${encodeURIComponent(url(file))}]`
  const nodes = [
    imageNode('ref-portrait', '女主肖像', 'portrait.jpg', 0),
    imageNode('ref-seaside', '海边小镇', 'seaside.jpg', 260),
    imageNode('ref-forest', '树林', 'forest.jpg', 520),
    {
      id: 'target-video', kind: 'video', categoryId: 'shots', title: '海边清晨', position: { x: 160, y: 300 }, size: { width: 340, height: 192 }, status: 'idle',
      prompt: `${mention('portrait.jpg')} 走进 ${mention('seaside.jpg')}，镜头缓慢推近。`, meta: videoMeta({ referenceImageUrls: [url('forest.jpg')] }),
    },
    {
      id: 'error-video', kind: 'video', categoryId: 'shots', title: '失败的镜头', position: { x: 700, y: 300 }, size: { width: 340, height: 192 }, status: 'error',
      error: 'InvalidParameter: resolution "1080p" is not supported by this model', prompt: '纸船缓缓漂过水洼，镜头固定。', meta: videoMeta({ resolution: '1080p' }),
    },
  ]
  // 参考图结构重写的往返走查（2026-10-22）：一张只有 3 张上传参考的视频卡、一张放满 30 张上传参考的视频卡（Seedance 2.5 参考上限 30）。
  // 地址刻意不用画布上图片卡的产物：那些地址打开工程时会被迁移成连线（projectV51ToV60Migration），就不是「上传」了。
  const demoShots = ['shot-1.jpg', 'shot-2.jpg', 'shot-3.jpg', 'shot-4.jpg', 'shot-5.jpg', 'shot-6.jpg', 'shot-7.jpg', 'shot-8.jpg']
  const thirty = Array.from({ length: 30 }, (_, i) => {
    const file = `ref-${String(i + 1).padStart(2, '0')}.jpg`
    fs.copyFileSync(demo(demoShots[i % demoShots.length]), path.join(projectRoot, 'assets', file))
    return url(file)
  })
  nodes.push(
    { id: 'trio-video', kind: 'video', categoryId: 'shots', title: '三张参考', position: { x: 700, y: 700 }, size: { width: 340, height: 192 }, status: 'idle',
      prompt: '海边的清晨慢慢过渡到傍晚。', meta: videoMeta({ referenceImageUrls: thirty.slice(0, 3) }) },
    // Veo 的尾帧可选。独立试一次断开再补图，保留下面 Seedance 两条边的往返现场。
    { id: 'picker-video', kind: 'video', categoryId: 'shots', title: '可选尾帧', position: { x: 1240, y: 0 }, size: { width: 340, height: 192 }, status: 'idle',
      prompt: '晨光落在树梢。', meta: videoMeta({ modelKey: 'veo3.1', archetype: { id: 'veo-3.1', modeId: 'frame' }, duration: 8 }) },
    { id: 'edges-video', kind: 'video', categoryId: 'shots', title: '两条参考连线', position: { x: 1240, y: 700 }, size: { width: 340, height: 192 }, status: 'idle',
      prompt: '从清晨推到傍晚。', meta: videoMeta({ archetype: { id: 'seedance-2.5', modeId: 'firstlast' } }) },
    { id: 'thirty-video', kind: 'video', categoryId: 'shots', title: '三十张参考', position: { x: 160, y: 700 }, size: { width: 340, height: 192 }, status: 'idle',
      prompt: '镜头缓慢推近。', meta: videoMeta({ referenceImageUrls: thirty }) },
    // 旧工程（#1269 条件 4）：参考方式的节点里还存着一张早先首尾帧方式留下的 firstFrameUrl——旧界面在参考方式下根本不显示它。
    { id: 'legacy-video', kind: 'video', categoryId: 'shots', title: '旧工程残留', position: { x: 1240, y: 300 }, size: { width: 340, height: 192 }, status: 'idle',
      prompt: '海边的清晨。', meta: videoMeta({ referenceImageUrls: thirty.slice(3, 5), firstFrameUrl: thirty[5] }) },
  )
  // 画布最下面放一张远处的小文本卡：「适应视图」按全部节点的包围盒摆，有了它目标卡的生成框就落在底部时间轴胶囊和缩放条上方，点得到。
  nodes.push({ id: 'memo', kind: 'text', categoryId: 'shots', title: '备忘', prompt: '备忘', position: { x: 160, y: 1250 }, size: { width: 220, height: 120 }, status: 'success', result: { id: 'memo-r', type: 'text', text: '备忘', createdAt: 1 } })
  const edges = [
    { id: 'e1', source: 'ref-portrait', target: 'target-video', mode: 'reference', order: 0 },
    { id: 'e2', source: 'ref-seaside', target: 'target-video', mode: 'reference', order: 1 },
    // 用户 10-22 拍板 ⑪：两条参考连线进首尾帧，第一条落首帧、第二条落尾帧。
    { id: 'e3', source: 'ref-forest', target: 'edges-video', mode: 'reference', order: 0 },
    { id: 'e4', source: 'ref-portrait', target: 'edges-video', mode: 'reference', order: 1 },
    { id: 'e5', source: 'ref-forest', target: 'picker-video', mode: 'first_frame', order: 0 },
    { id: 'e6', source: 'ref-seaside', target: 'picker-video', mode: 'last_frame', order: 1 },
  ]
  const designId = 'b3-design'
  const shot = (index, prompt, bindings) => ({
    index, shotId: `shot-${index}`, shotKind: 'video', durationSec: 5, anchorIds: [], modelKey: 'seedance-2-5', modeId: 'omni', prompt,
    ...(bindings ? { referenceBindings: { image_ref: bindings } } : {}),
  })
  const plan = {
    title: '参考行走查', anchors: [],
    shots: [
      shot(1, `${mention('portrait.jpg')} 走进 ${mention('seaside.jpg')}，镜头缓慢推近。`, [{ url: url('portrait.jpg'), name: '女主肖像' }, { url: url('seaside.jpg'), name: '海边小镇' }]),
      shot(2, '她回头，车灯扫过。'),
    ],
  }
  const project = {
    id: projectId, name: '参考行走查', version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 1, lastKnownRootPath: projectRoot,
    payload: {
      workbenchDocuments: [{ id: 'doc-1', version: 1, title: '走查', updatedAt: 10, contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '雨夜。' }] }] } }],
      activeDocumentId: 'doc-1', timeline: null,
      generationCanvas: { nodes, edges, selectedNodeIds: [], groups: [] },
      storyboardDesignsByDocumentId: { 'doc-1': [{ id: designId, documentId: 'doc-1', title: plan.title, plan, committed: false, status: 'draft', sourceDocumentUpdatedAt: 10, createdAt: 11, updatedAt: 12 }] },
    },
  }
  for (const file of [path.join(projectRoot, 'project.json'), path.join(projectRoot, '.nomi', 'project.json')]) fs.writeFileSync(file, JSON.stringify(project, null, 2))
  return { settingsDir, projectsDir, projectRoot, designId }
}

async function runPass({ locale, scheme }) {
  const en = locale === 'en'
  const tag = `${locale === 'en' ? 'en' : 'zh'}-${scheme}`
  const ml = en ? 'en' : 'zh'
  const root = makeTempDir(`nomi-b3-real-${tag}-`)
  const profile = seedProfile(root)
  const launched = await launchNomiApp({
    name: `composer-b3-real-${tag}`, tempRoot: root, settingsDir: profile.settingsDir, projectsDir: profile.projectsDir, settleMs: 1500,
    mainRequire: [path.join(repoRoot, 'scripts', 'walkthrough-network-guard.cjs'), ...(process.platform === 'linux' ? [] : [path.join(repoRoot, 'tests', 'ux', '_quietWalk.cjs')])],
    initialLocalStorage: { 'nomi:locale:v1': locale, 'nomi-color-scheme': scheme, 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen', __nomiE2E: '1' },
    env: { NOMI_TEST_NETWORK_GUARD: '1', NOMI_DISABLE_AUTO_UPDATE: '1' },
  })
  const { app, win } = launched
  win.setDefaultTimeout(stationTimeout())
  const errors = []
  win.on('pageerror', (error) => errors.push(String(error).slice(0, 200)))
  const snap = async (name) => { await screenshotSettled(win, { path: path.join(evidenceDir, `${name}-${tag}.png`) }) }
  const T = (zh, enText) => (en ? enText : zh)
  const section = async (name, fn) => {
    try { await fn() } catch (error) {
      failures.push(`[${tag}] ${name} 中断：${String(error?.message || error).split('\n')[0]}`)
      console.error(`  ✗ [${tag}] ${name} 中断：${String(error?.message || error).split('\n')[0]}`)
      await snap(`99-failure-${name.replace(/\W+/g, '-')}`).catch(() => {})
    }
  }
  const composer = () => win.locator('.generation-canvas-v2-node__composer').last()
  const selectNode = async (id) => {
    await win.locator('.generation-canvas-v2__stage .react-flow__pane').first().click({ position: { x: 24, y: 24 } }).catch(() => {})
    await win.locator(`.react-flow__node[data-id="${id}"]`).click({ position: { x: 8, y: 8 } })
    await expectVisible(composer(), `选中 ${id} 后生成框出现`)
  }

  try {
    const card = win.locator('[data-project-card]', { hasText: '参考行走查' }).first()
    await expectVisible(card, '项目库里有走查项目')
    await card.hover()
    const open = card.getByText(new RegExp(`${uiText('zh-CN', 'library.continueCreating')}|${uiText('en', 'library.continueCreating')}`), { exact: false }).first()
    if (await open.isVisible().catch(() => false)) await open.click(); else await card.dblclick()
    await clickOrFail(win.getByRole('button', { name: T('生成', 'Generate'), exact: true }), '生成工作区')
    await expectVisible(win.locator('.generation-canvas-v2__stage'), 'canvas stage')
    await collapseAgentPanel(win).catch(() => {})
    await canvasFitView(win, 'show nodes')

    await section('canvas-composer', async () => {
      await selectNode('target-video')
      const c = composer()
      const tiles = await c.locator('[data-reference-row] [data-asset-tile]').count()
      check(`[${tag}] 参考行有 3 张小图（2 条连线 + 1 张上传）`, tiles === 3, String(tiles))
      const entry = await c.locator('[data-reference-entry]').boundingBox()
      check(`[${tag}]「+」40px（缩放前后同比例，宽高相等）`, Boolean(entry) && Math.abs(entry.width - entry.height) <= 1)
      const chipNames = await c.locator('[data-storyboard-mention-chip]').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))
      check(`[${tag}] 提示词里写「小图 + 名字」`, chipNames.join() === '女主肖像,海边小镇', chipNames.join())
      await snap('01-canvas-composer')
      // 悬停：小提示 → 大图
      const first = c.locator('[data-reference-row] [data-asset-tile]').first()
      await first.hover()
      await expectVisible(win.locator('[data-asset-tile-tip]'), '悬停小提示')
      check(`[${tag}] 连线来的图悬停提示带「断开连线」`, /断开连线|disconnect/i.test((await win.locator('[data-asset-tile-tip]').textContent()) ?? ''))
      await snap('02-hover-tip')
      await expectVisible(win.locator('[data-asset-tile-zoom]'), '悬停大图', stationTimeout())
      await snap('03-hover-zoom')
      await win.mouse.move(5, 5)
    })

    await section('params-and-modes', async () => {
      // target-video：2 条参考连线 + 1 张上传 = 3 张图。方式按输入现算：首尾帧只收 2 张，放不下全部 → 菜单里置灰并说原因。
      await selectNode('target-video')
      const c = composer()
      const rows = await openModeMenu(win, c, ml)
      await snap('04-mode-menu')
      await closeModeMenu(win)
      const firstLastRow = rows.find((row) => row.name === modeName(ml, 'firstLast'))
      check(`[${tag}] 方式菜单：3 张图时首尾帧置灰并说原因，带勾的是全能参考`, Boolean(firstLastRow?.disabled) && firstLastRow.description.length > 2 && rows.find((row) => row.checked)?.name === modeName(ml, 'reference'), JSON.stringify(rows))
      // 首尾帧两格 + 对调：edges-video（两条参考连线、手选过首尾帧）。
      await selectNode('edges-video')
      const e = composer()
      await expectVisible(e.locator('[data-asset-slot-label]').first(), '首尾帧格出现')
      check(`[${tag}] 首尾帧：首帧 / 尾帧两格 + 对调钮`, (await e.locator('[data-asset-slot-label]').count()) === 2 && (await e.locator('[data-reference-swap]').first().waitFor({ state: 'visible' }).then(() => true, () => false)))
      await snap('05-first-last')
      const before = await e.locator('[data-asset-slot]').evaluateAll((els) => els.map((el) => el.querySelector('img')?.getAttribute('src') ?? 'empty').join('|'))
      await e.locator('[data-reference-swap]').click()
      await win.waitForFunction((was) => [...document.querySelectorAll('.generation-canvas-v2-node__composer [data-asset-slot]')].map((el) => el.querySelector('img')?.getAttribute('src') ?? 'empty').join('|') !== was, before, { timeout: stationTimeout() })
      check(`[${tag}] 对调钮真的把首帧 / 尾帧换了位置`, true)
      // 改比例（参数面板还在，只是没有「生成方式」那一段了）
      await selectNode('target-video')
      await composer().locator('[data-parameter-summary]').click()
      const panel = win.locator('[data-agent-parameter-panel]')
      await expectVisible(panel, '参数面板')
      const ratio = panel.getByRole('radio', { name: '9:16' }).first()
      const ratioProof = await proveProbe(ratio, '参数面板已渲染 9:16 比例选项')
      await expectAbsent(panel.locator('[data-agent-generation-mode]'), { provenBy: ratioProof, message: `[${tag}] 参数面板里没有「生成方式」那一段` })
      await ratio.click()
      // 面板打开期间摘要钮是冻结的（宽度稳定）：收起以后再读。
      await win.keyboard.press('Escape')
      // 底栏窄时药丸上会少写一个值（英文界面就少写了比例），完整那句在 title 里：读完整那句。
      await win.waitForFunction(() => /9:16/.test(document.querySelector('.generation-canvas-v2-node__composer [data-parameter-summary]')?.getAttribute('title') ?? ''), null, { timeout: stationTimeout() })
      check(`[${tag}] 改比例：摘要钮跟着变成 9:16`, true)
    })

    await section('add-reference', async () => {
      await selectNode('target-video')
      const c = composer()
      const before = await c.locator('[data-reference-row] [data-asset-tile]').count()
      const file = await plusFileInput(c)
      await snap('06-add-reference-list')
      await file.setInputFiles(path.join(repoRoot, 'resources/onboarding-demo/shot-5.jpg'))
      await win.waitForFunction((n) => document.querySelectorAll('.generation-canvas-v2-node__composer [data-reference-row] [data-asset-tile]').length > n, before, { timeout: stationTimeout() })
      check(`[${tag}] 加参考：真上传一张图后小图 +1`, true)
      await snap('07-after-upload')
    })

    // ── 功能普查里「保留」的几项，在真 App 里各摸一遍（断言名 = 清单元素 id）──
    await section('keep-canvas-pick', async () => {
      await selectNode('target-video')
      await pickThroughPlus(composer())
      check(`[${tag}] board:ComposerB3/keep.canvas-pick.mode：「+」→「从画布点选」进入点选态`, true)
      await win.keyboard.press('Escape')
      await win.waitForFunction(() => !document.querySelector('[data-canvas-pick-bar]'), null, { timeout: stationTimeout() })
      check(`[${tag}] board:ComposerB3/keep.canvas-pick.mode.esc：Esc 退出点选态`, true)
    })
    await section('keep-picker', async () => {
      // 首尾帧空格上的 + 还是开选择器（那一格要的是「首帧」，不是字里提到谁）。
      await selectNode('picker-video')
      const slots = composer().locator('[data-asset-slot]')
      const tail = slots.nth(1)
      await tail.locator('[data-asset-tile]').hover()
      await clickOrFail(tail.locator('[data-asset-tile-remove]'), '断开可选尾帧')
      await expectVisible(slots.first().locator('[data-asset-tile]'), '断开尾帧后首帧仍在')
      await clickOrFail(tail.locator('[data-asset-add-tile]'), '点空尾帧的加号')
      const picker = win.locator('[data-testid="asset-picker"]').first()
      await expectVisible(picker, '选择器')
      const surface = await picker.evaluate((el) => ({ search: Boolean(el.querySelector('input:not([type="file"])')), file: Boolean(el.querySelector('input[type="file"]')) }))
      check(`[${tag}] board:ComposerB3/keep.picker.surface：选择器带搜索框和上传入口`, surface.search && surface.file, JSON.stringify(surface))
      await win.keyboard.press('Escape')
      await win.waitForFunction(() => !document.querySelector('[data-testid="asset-picker"]'), null, { timeout: stationTimeout() })
    })
    await section('keep-prompt', async () => {
      await selectNode('target-video')
      const c = composer()
      const before = await c.locator('[data-storyboard-mention-chip]').count()
      await c.locator('[data-reference-row] [data-asset-tile]').nth(2).click()
      await win.waitForFunction((n) => document.querySelectorAll('.generation-canvas-v2-node__composer [data-storyboard-mention-chip]').length > n, before, { timeout: stationTimeout() })
      check(`[${tag}] board:ComposerB3/keep.prompt.tile-insert：点参考小图在光标处插入引用`, true)
      await c.locator('[data-prompt-box] .ProseMirror').click()
      await win.keyboard.press('End')
      await win.keyboard.type(' @')
      await expectVisible(win.locator('[data-mention-list]'), '@ 候选')
      check(`[${tag}] board:ComposerB3/keep.prompt.at-mention：打 @ 弹出候选`, true)
      await win.keyboard.press('Escape')
    })
    await section('keep-tools', async () => {
      await selectNode('target-video')
      const c = composer()
      await c.locator('[data-prompt-tool="translate"]').hover()
      await expectVisible(win.getByRole('tooltip').first(), '工具名称提示')
      check(`[${tag}] board:ComposerB3/keep.bar.tool-tooltips：悬停工具钮出名字`, true)
      await c.locator('[data-prompt-tool="effects"]').click()
      await snap('14-presets-library')
      check(`[${tag}] board:ComposerB3/keep.presets.library：点提示词预设钮不报错（弹层见截图 14）`, true)
      await win.keyboard.press('Escape')
      // 点 N 直接就写，不再开小输入框。这份资料里没有文本模型：框下面一行话说清，提示词一个字没动。
      const written = await c.locator('.generation-canvas-v2-node__prompt-input').innerText()
      await c.locator('[data-prompt-tool="optimize"]').click()
      const notice = c.locator('[data-board="write.notice"][data-notice="no-text-model"]')
      await expectVisible(notice, '没有文本模型时的一行话')
      check(`[${tag}] board:PromptWriteTab/write.notice：没有文本模型时说清，提示词不动`, await c.locator('.generation-canvas-v2-node__prompt-input').innerText() === written)
      await snap('15-write-no-text-model')
      await clickOrFail(notice.getByRole('button').last(), '收起这行话')
    })
    await section('keep-params-behavior', async () => {
      await selectNode('target-video')
      const c = composer()
      await c.locator('[data-parameter-summary]').click()
      const panel = win.locator('[data-agent-parameter-panel]')
      await expectVisible(panel, '参数面板')
      const kinds = {
        slider: await panel.locator('[role="slider"], input[type="range"], .mantine-Slider-root').first().waitFor({ state: 'visible' }).then(() => true, () => false),
        toggle: await panel.locator('[role="switch"], input[type="checkbox"]').first().waitFor({ state: 'attached' }).then(() => true, () => false),
      }
      check(`[${tag}] board:ComposerB3/keep.params.control-kinds：面板里有滑杆和开关`, kinds.slider && kinds.toggle, JSON.stringify(kinds))
      await panel.getByRole('radio', { name: '4:3' }).first().click()
      await panel.getByRole('radio', { name: '3:4' }).first().click()
      check(`[${tag}] board:ComposerB3/keep.params.interaction：连改两项面板不关`, await panel.isVisible())
      await win.keyboard.press('Escape')
      await win.waitForFunction(() => !document.querySelector('[data-agent-parameter-panel]'), null, { timeout: stationTimeout() })
      check(`[${tag}] board:ComposerB3/keep.params.popover-behavior：Esc 收起面板`, true)
    })
    await section('keep-run-and-host', async () => {
      await selectNode('error-video')
      const c = composer()
      // 空节点：方式按输入现算是文生视频；要首帧的方式在菜单里置灰并说「先放图」（以前是切过去再让 ↑ 禁用写原因）。
      const rows = await openModeMenu(win, c, ml)
      await closeModeMenu(win)
      const needsImage = rows.filter((row) => row.name !== modeName(ml, 'text'))
      check(`[${tag}] board:ComposerB3/keep.run.disabled-reason：空节点上带图的方式置灰并写原因`, needsImage.length >= 1 && needsImage.every((row) => row.disabled && row.description.length > 2), JSON.stringify(rows))
      // 多选不挂生成框（先证探针：单选时它在）
      const proof = await proveProbe(win.locator('.generation-canvas-v2-node__composer'), '单选节点时生成框挂在节点下')
      await win.locator('.react-flow__node[data-id="target-video"]').click({ position: { x: 8, y: 8 }, modifiers: ['Shift'] })
      await expectAbsent(win.locator('.generation-canvas-v2-node__composer'), { provenBy: proof })
      check(`[${tag}] board:ComposerB3/keep.host.canvas-mount：多选时不挂生成框`, true)
    })

    await section('switch-model', async () => {
      await selectNode('target-video')
      const c = composer()
      await c.locator('[data-bar-segment="model-params"] button').first().click()
      const menu = win.locator('[data-nomi-select-dropdown]:visible')
      const options = menu.getByRole('option')
      await expectVisible(options.first(), '模型菜单')
      const rows = await options.locator(optionLabel).allTextContents()
      const wan = options.filter({ has: win.locator(optionLabel, { hasText: 'Wan 2.7' }) }).first()
      const subtitle = await wan.locator(optionDescription).textContent()
      const visibility = menu.getByRole('button', { name: uiText(locale, 'generationCommon.parameters.manageModels'), exact: true })
      const hasModelLabels = rows.length >= 3 && rows.every((name) => name.trim().length > 0)
      check(`[${tag}] 模型菜单分开显示模型名与能力说明，底部有管理入口`,
        hasModelLabels && Boolean(subtitle?.trim()) && await visibility.isVisible(), JSON.stringify({ rows, subtitle }))
      await snap('08-model-menu')
      await wan.click()
      await win.waitForFunction(() => /Wan 2\.7/.test(document.querySelector('.generation-canvas-v2-node__composer [data-bar-segment="model-params"]')?.textContent ?? ''), null, { timeout: stationTimeout() })
      check(`[${tag}] 换到 Wan 2.7：底栏换了模型，生成框仍在`, await c.locator('[data-reference-row], [data-reference-entry]').first().waitFor({ state: 'visible' }).then(() => true, () => false))
      await snap('09-after-model-switch')
    })

    // ── 往返（参考图结构重写的验收线）：节点上只存一份有序参考列表，换方式 / 换模型都不改它 ──
    const pickMode = (kind) => pickModeRow(win, composer(), ml, kind)
    const pickModel = async (name) => {
      await composer().locator('[data-bar-segment="model-params"] button').first().click()
      await win.locator('[role="option"]').filter({ hasText: name }).first().click()
      await win.waitForFunction((label) => (document.querySelector('.generation-canvas-v2-node__composer [data-bar-segment="model-params"]')?.textContent ?? '').includes(label), name, { timeout: stationTimeout() })
      await win.keyboard.press('Escape')
    }
    const unused = composer().locator('[data-reference-unused]')
    const slotTile = composer().locator('[data-asset-slot] [data-asset-tile]')
    const tileCounts = () => composer().evaluate((el) => ({
      tiles: el.querySelectorAll('[data-reference-row] [data-asset-tile]').length,
      unused: el.querySelectorAll('[data-reference-row] [data-reference-unused]').length,
      slots: el.querySelectorAll('[data-asset-slot] [data-asset-tile]').length,
    }))
    await section('roundtrip-three-refs', async () => {
      // 3 张上传参考：首尾帧收不下全部 → 菜单里置灰（以前能切过去、第 3 张淡显「未用到」；2026-11-12 起方式按输入现算）。
      await selectNode('trio-video')
      const before = await tileCounts()
      const rows = await openModeMenu(win, composer(), ml)
      await closeModeMenu(win)
      const firstLastRow = rows.find((row) => row.name === modeName(ml, 'firstLast'))
      await snap('20-roundtrip-three-firstlast')
      const after = await tileCounts()
      const tilesProof = await proveProbe(composer().locator('[data-reference-row] [data-asset-tile]'), '关闭方式菜单后参考图仍在')
      await expectAbsent(unused, { provenBy: tilesProof, message: '三张上传参考都在用' })
      check(`[${tag}] 3 张上传参考：首尾帧置灰并说原因，3 张一张不少、没有「未用到」`, Boolean(firstLastRow?.disabled) && before.tiles === 3 && after.tiles === 3, JSON.stringify({ before, after, rows }))
    })
    await section('remove-then-first-last', async () => {
      // 删掉 1 张（悬停出 ×）→ 剩 2 张，首尾帧可点 → 切过去 2 格、没有未用到 → 切回全能参考还是 2 张（列表一张不少）。
      await selectNode('trio-video')
      await composer().locator('[data-reference-row] [data-asset-tile]').last().hover()
      await composer().locator('[data-reference-row] [data-asset-tile-remove]').last().click()
      await win.waitForFunction(() => document.querySelectorAll('.generation-canvas-v2-node__composer [data-reference-row] [data-asset-tile]').length === 2, null, { timeout: stationTimeout() })
      await pickMode('firstLast')
      const labels = composer().locator('[data-asset-slot-label]')
      await expectVisible(labels.first(), '首尾帧格出现')
      const labelsProof = await proveProbe(labels, '首尾帧模式显示格子标签')
      await expectAbsent(unused, { provenBy: await proveProbe(slotTile, '首尾帧格已放入参考图'), message: '两张参考都在用' })
      const mid = await tileCounts()
      await pickMode('reference')
      await expectAbsent(labels, { provenBy: labelsProof, message: '切回全能参考后收起首尾帧格' }, stationTimeout())
      const back = await tileCounts()
      await win.mouse.move(5, 5)
      await snap('25-remove-unused-back')
      check(`[${tag}] 删到 2 张：首尾帧 2 格、没有未用到；切回全能参考 2 张一张不少`, mid.slots === 2 && back.tiles === 2, JSON.stringify({ mid, back }))
    })
    await section('legacy-parked', async () => {
      // 旧工程以前藏着的首帧：淡显「未用到」、悬停写「名字 · 点一下用上」；点一下放回在用，一张不少（#1269 条件 4）。
      await selectNode('legacy-video')
      const parked = composer().locator('[data-reference-parked] [data-asset-tile]').first()
      await expectVisible(parked, '旧工程残留的首帧淡显「未用到」')
      const before = await composer().locator('[data-reference-row] [data-asset-tile]').count()
      await parked.hover()
      await expectVisible(win.locator('[data-asset-tile-tip]'), '悬停小提示')
      const tip = (await win.locator('[data-asset-tile-tip]').textContent()) ?? ''
      check(`[${tag}] board:ComposerB3/ref.slot.unused · 旧工程残留先放一边，悬停写「点一下用上」（真机）`, new RegExp(uiTextPattern(uiText(en ? 'en' : 'zh-CN', 'assetLibrary.refRow.useParked'))).test(tip), tip)
      await snap('26-legacy-parked-hover')
      const parkedProof = await proveProbe(unused, '旧工程先放一边的参考标为未用到')
      await parked.click()
      await expectAbsent(unused, { provenBy: parkedProof, message: '点一下用上后不再有未用到的参考' }, stationTimeout())
      const after = await tileCounts()
      check(`[${tag}] board:ComposerB3/ref.slot.unused · 点一下用上：放回在用，一张不少（真机）`, after.tiles === before, JSON.stringify({ before, after }))
      await snap('27-legacy-restored')
    })

    await section('two-ref-edges-into-first-last', async () => {
      await selectNode('edges-video')
      await expectVisible(slotTile.first(), '首帧格里有连线来的图')
      await expectAbsent(unused, { provenBy: await proveProbe(slotTile, '连线参考图落入首尾帧格'), message: '两条参考连线都在用' })
      const counts = await tileCounts()
      await win.mouse.move(5, 5)
      await snap('24-two-ref-edges-first-last')
      check(`[${tag}] 两条参考连线进首尾帧：首帧、尾帧各一条，没有未用到（用户 10-22 拍板 ⑪）`, counts.slots === 2, JSON.stringify(counts))
    })
    await section('roundtrip-thirty-refs', async () => {
      await selectNode('thirty-video')
      const before = await tileCounts()
      await pickModel('Veo 3.1')
      await expectVisible(unused.first(), 'Veo 3.1 下放不下的图淡显「未用到」')
      const veoProof = await proveProbe(unused, 'Veo 3.1 下参考图超限')
      const there = await tileCounts()
      await snap('22-roundtrip-thirty-veo')
      const metaOf = () => win.evaluate(() => { const n = window.__nomiCanvasStore?.getState().nodes.find((node) => node.id === 'thirty-video'); return n ? { archetype: n.meta?.archetype, modelKey: n.meta?.modelKey, refs: (n.meta?.referenceImageUrls ?? []).length } : null })
      const atVeo = await metaOf()
      await pickModel('Seedance 2.5')
      await expectAbsent(unused, { provenBy: veoProof, message: '切回 Seedance 2.5 后所有参考图恢复在用' }, stationTimeout())
      const back = { ...(await tileCounts()), atVeo, meta: await metaOf() }
      await snap('23-roundtrip-thirty-back')
      check(`[${tag}] 往返：30 张 → Veo 3.1（在用 + 未用到 = 30）→ 切回 Seedance 2.5，30 张一张不少`, before.tiles === 30 && there.tiles === 30 && there.unused > 0 && back.tiles === 30, JSON.stringify({ before, there, back }))
    })

    await section('host-error-report', async () => {
      await selectNode('error-video')
      check(`[${tag}] 失败卡盖住节点正文，下面生成框在`, (await win.locator('.react-flow__node[data-id="error-video"] [role="alert"]').first().waitFor({ state: 'visible' }).then(() => true, () => false)) && (await composer().locator('[data-prompt-box]').first().waitFor({ state: 'visible' }).then(() => true, () => false)))
      await snap('10-error-report')
    })

    await section('host-list-detail', async () => {
      await win.locator('[data-generation-view-switcher]').first().click()
      await expectVisible(win.locator('[data-generation-list]'), '列表视图')
      await win.locator('[data-list-card]', { hasText: T('海边清晨', '海边清晨') }).first().click()
      await expectVisible(win.locator('[data-composer-host="inline"]'), '列表详情里的生成框（inline 宿主）')
      check(`[${tag}] 列表详情用同一个生成框`, await win.locator('[data-composer-host="inline"] [data-bar-segment="generate"]').first().waitFor({ state: 'visible' }).then(() => true, () => false))
      await snap('11-list-detail')
      await win.locator('[data-generation-view-switcher]').first().click()
      await expectVisible(win.locator('.generation-canvas-v2__stage'), '回到画布')
    })

    // 参数面板（2026-11-14 ComposerParams 板 advanced.section）：最小窗的列表详情里，「高级设置」贴着可视区下沿时点开，
    // 展开段要滚回可视区里（最近对齐）。实验室那一格没种模型目录量不到，所以在真窗这里量。
    await section('host-list-detail-min-window-advanced', async () => {
      const bw = await app.browserWindow(win)
      const before = await win.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))
      await bw.evaluate((w, size) => w.setContentSize(size.width, size.height), MIN_WINDOW)
      await win.setViewportSize(MIN_WINDOW)
      try {
        await clickOrFail(win.locator('[data-generation-view-switcher]'), '最小窗里的画布 / 列表切换')
        await expectVisible(win.locator('[data-generation-list]'), '列表视图（最小窗）')
        // 上一段已进过「海边清晨」的详情，切回列表时直接回到那张详情（左边是缩略条，不是卡片网格）；只有落在网格时才点卡。
        await win.waitForTimeout(300)
        if (!(await win.locator('[data-composer-host="inline"]').first().isVisible())) {
          await clickOrFail(win.locator('[data-list-card]', { hasText: T('海边清晨', '海边清晨') }), '最小窗列表里「海边清晨」那张卡')
        }
        await expectVisible(win.locator('[data-composer-host="inline"]'), '最小窗列表详情里的生成框')
        const toggle = win.locator('[data-composer-host="inline"] [data-advanced-settings-toggle]').first()
        await proveProbe(toggle, '最小窗列表详情里有「高级设置」图标')
        const parked = await toggle.evaluate((el) => {
          let node = el.parentElement
          while (node && !(/(auto|scroll)/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1)) node = node.parentElement
          if (!node) return null
          const r = el.getBoundingClientRect(); const c = node.getBoundingClientRect()
          // 停在可视区下沿往上 92：最小窗右下角有 Nomi 收起小方（36px 高 + 20px 底边距 = 56px），贴着下沿会点到它。展开段比 92 高，照样落在可视区外。
          node.scrollTop += r.bottom - c.bottom + 92
          const after = el.getBoundingClientRect()
          const hit = document.elementFromPoint(after.left + after.width / 2, after.top + after.height / 2)
          return { scrollerTop: node.scrollTop, toggleBottom: Math.round(after.bottom), viewBottom: Math.round(c.bottom), hitIsToggle: Boolean(hit && el.contains(hit)) }
        })
        // parked 为 null = 这一尺寸下详情页没有可滚容器（预览区自己缩，整页放得下），这时断言量的是「展开后仍整段在窗口里」；
        // 「滚进来」那条路径由实验室分镜行 1280×800 那格（composer-params 走查 ②b）量。
        console.log(`  · [${tag}] 高级设置图标停的位置：${parked ? JSON.stringify(parked) : '详情页不滚（整页放得下）'}`)
        await win.waitForTimeout(100)
        await clickOrFail(toggle, '最小窗列表详情里的「高级设置」图标')
        await win.waitForFunction(() => Boolean(document.querySelector('[data-composer-host="inline"] [data-advanced-settings]')), null, { timeout: stationTimeout({ operations: 1 }) })
        await win.waitForTimeout(600)
        const facts = await win.evaluate(() => {
          const sectionEl = document.querySelector('[data-composer-host="inline"] [data-advanced-settings]')
          let node = sectionEl.parentElement
          while (node && !(/(auto|scroll)/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1)) node = node.parentElement
          const s = sectionEl.getBoundingClientRect(); const c = node ? node.getBoundingClientRect() : { top: 0, bottom: window.innerHeight }
          return { sectionTop: Math.round(s.top), sectionBottom: Math.round(s.bottom), visibleTop: Math.round(Math.max(0, c.top)), visibleBottom: Math.round(Math.min(window.innerHeight, c.bottom)), hasScroller: Boolean(node) }
        })
        check(`[${tag}] board:ComposerParams/advanced.section · 最小窗 ${MIN_WINDOW.width}×${MIN_WINDOW.height} 列表详情：高级设置展开后滚回可视区`, facts.sectionBottom <= facts.visibleBottom + 1 && facts.sectionTop >= facts.visibleTop - 1, JSON.stringify({ ...facts, parked }))
        await screenshotSettled(win, { path: path.join(evidenceDir, `advanced-reveal-real-list-detail-${MIN_WINDOW.width}x${MIN_WINDOW.height}-${tag}.png`) })
        // 只记事实、不判（不是这次带来的）：鼠标停在提示词框上滚轮，外层详情滚不滚。
        const prompt = win.locator('[data-composer-host="inline"] [data-prompt-box]').first()
        const promptBox = await prompt.boundingBox()
        if (promptBox) {
          const outerTop = () => win.evaluate(() => {
            let node = document.querySelector('[data-composer-host="inline"] [data-prompt-box]')?.parentElement
            while (node && !(/(auto|scroll)/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1)) node = node.parentElement
            return node ? Math.round(node.scrollTop) : null
          })
          const beforeWheel = await outerTop()
          await win.mouse.move(promptBox.x + promptBox.width / 2, promptBox.y + Math.min(promptBox.height / 2, 20))
          await win.mouse.wheel(0, -400)
          await win.waitForTimeout(300)
          console.log(`  · [${tag}] 提示词框上滚轮（向上 400）：外层 scrollTop ${beforeWheel} → ${await outerTop()}`)
        }
        await clickOrFail(win.locator('[data-generation-view-switcher]'), '最小窗里切回画布')
        await expectVisible(win.locator('.generation-canvas-v2__stage'), '回到画布')
      } finally {
        if (before) {
          await bw.evaluate((w, size) => w.setContentSize(size.width, size.height), before)
          await win.setViewportSize(before)
        }
      }
    })

    await section('host-agent-input', async () => {
      await ensureAgentPanelOpen(win)
      const pointer = win.locator('[data-agent-surface="generation"] [data-v4-control="point"]').first()
      await expectVisible(pointer, 'Agent 输入框的「指一处」')
      const box = await pointer.boundingBox()
      check(`[${tag}] Agent 输入框「指一处」28px`, Boolean(box) && Math.round(box.width) === 28, JSON.stringify(box))
      await snap('12-agent-input')
    })

    await section('host-storyboard-row', async () => {
      await clickOrFail(win.getByRole('button', { name: T('创作', 'Create'), exact: true }), '切到创作页')
      await openStoryboardEditor(win, profile.designId, '打开分镜')
      const row = win.locator('[data-storyboard-editor="true"] [data-storyboard-row="1"]').first()
      await expectVisible(row, '分镜表第 1 行')
      const chips = await row.locator('[data-storyboard-mention-chip]').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))
      check(`[${tag}] 分镜行提示词里写名字`, chips.join() === '女主肖像,海边小镇', chips.join())
      check(`[${tag}] 分镜行参考小图`, (await row.locator('[data-storyboard-ref-thumb] [data-asset-tile]').count()) === 2)
      await snap('13-storyboard-row')
      await clickOrFail(row.getByRole('button', { name: uiText(locale, 'generationCommon.parameters.model'), exact: true }), '打开分镜行模型菜单')
      const options = win.locator('[data-nomi-select-dropdown]:visible').getByRole('option')
      const labels = win.locator(optionLabel)
      const inherited = options.filter({ has: labels.and(win.getByText(uiText(locale, 'storyboardEditor.defaultModel'), { exact: true })) })
      const seedance = options.filter({ has: labels.and(win.getByText('Seedance 2.5', { exact: true })) })
      await expectVisible(inherited.locator(optionDescription), '分镜可跟随默认模型，并显示继承说明')
      await expectVisible(seedance.locator(optionDescription), '分镜目录模型有独立能力说明')
      await expectVisible(seedance.locator('[data-identity-icon]'), '分镜目录模型有品牌图标')
      await snap('13-storyboard-model-menu')
    })
  } finally {
    if (errors.length) failures.push(`[${tag}] 页面抛错 ${errors.length} 条：${errors.slice(0, 2).join(' | ')}`)
    await Promise.race([app.close().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 8000))])
    await launched.close()
  }
}

await runPass({ locale: 'zh-CN', scheme: 'light' })
await runPass({ locale: 'en', scheme: 'dark' })

console.log(`\n真机走查：通过 ${passed.length} 条${failures.length ? `，失败 ${failures.length} 条` : ''}；截图 ${evidenceDir}`)
if (failures.length) {
  console.error(failures.map((f) => `  ✗ ${f}`).join('\n'))
  process.exit(1)
}
