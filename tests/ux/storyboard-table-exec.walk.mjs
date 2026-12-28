import { makeTempDir } from '../../scripts/_test-temp.mjs'
// 分镜表 v5 Phase B 执行面走查（R13/R16）：表 = 画布节点的表格表示版。
// 种 2 场 8 镜 + 4 张参考卡；行状态机、锚卡状态、批量排除、镜级锁定、参考已变链、
// 双击放大、⏳直达 全部真机截图 + 断言。生成走 agent-runtime loopback fixture：
// **真跑完整执行通路（materialize → spendConfirm → runner → 结果回流 derive）但零真实额度**；
// 批量那条用「确认卡 → 取消」验证不花钱路径。
// 最后一段守「说的 = 报的 = 发的」：跟助手说 Mini、480p、竖屏、六段，拿确认卡和本机假 APIMart 真收到的六份请求对。
// 注：「生成中」的进度覆盖态是瞬时的（fixture 秒回），不强拍——快照归一化会把预种的
// running 洗掉（重启后没有活任务，产品正确行为），该态的渲染分支由单测锁。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchNomiApp } from './_launchApp.mjs'
import { createAgentRuntimeFixture, FIXTURE_IMAGE_MODEL, flattenRequestText } from './agent-runtime-fixture.mjs'
import { hasToolResult, recorded, sendCreation } from './agent-runtime-walk-support.mjs'
import { assertMockupContract, clickOrFail, expect, expectAbsent, expectCount, expectText, expectVisible, proveProbe, screenshotSettled } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import storyboardIntentContract from '../../docs/design/mockups/contracts/2026-09-01-storyboard-table-image-first.intent.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
import { collapseAgentPanel, ensureAgentPanelOpen } from './_shell.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const tempRoot = makeTempDir('nomi-storyboard-exec-')
const settingsDir = path.join(tempRoot, 'settings')
const userDataDir = path.join(tempRoot, 'user-data')
const projectsDir = path.join(tempRoot, 'projects')
const projectId = 'storyboard-exec-walk'
const projectRoot = path.join(projectsDir, projectId)
const outDir = process.env.STORYBOARD_EXEC_OUT || path.join(repoRoot, 'tests/ux/shots/storyboard-table-exec')
fs.mkdirSync(path.join(projectRoot, '.nomi'), { recursive: true })
fs.mkdirSync(path.join(projectRoot, 'assets', 'generated'), { recursive: true })
fs.mkdirSync(outDir, { recursive: true })

// ── 真图素材（nomi-local:// 可显示，画面格/锚卡/放大预览都要真渲染）──
const imageSvg = (label, start, end) => `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280">
  <defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${start}"/><stop offset="1" stop-color="${end}"/></linearGradient></defs>
  <rect width="720" height="1280" fill="url(#g)"/>
  <circle cx="540" cy="300" r="130" fill="#fff" opacity=".18"/>
  <text x="48" y="120" fill="white" font-size="64" font-family="sans-serif" font-weight="700">${label}</text>
</svg>`
for (const [name, label, start, end] of [
  ['hero.svg', '林薇 · 定妆', '#b56576', '#355070'],
  ['hero-old.svg', '林薇 · 旧版', '#6d597a', '#355070'],
  ['shot6.svg', '镜 06', '#e56b6f', '#22223b'],
  ['shot7.svg', '镜 07', '#84a59d', '#22223b'],
  ['shot8.svg', '镜 08', '#f6bd60', '#22223b'],
]) fs.writeFileSync(path.join(projectRoot, 'assets', 'generated', name), imageSvg(label, start, end))
const assetUrl = (name) => `nomi-local://asset/${encodeURIComponent(projectId)}/assets/generated/${name}`
const img = (id, name) => ({ id, type: 'image', url: assetUrl(name), thumbnailUrl: assetUrl(name), createdAt: 1 })

// ── 方案：2 场 8 镜 + 4 锚（锚态：已锁 / 未生成×2 / 文本卡；rooftop 稍后真跑就地生成）──
const DESIGN = 'sb-exec-1'
const anchors = [
  { id: 'hero', kind: 'character', name: '林薇', description: '短发，风衣，眼神冷', carrier: 'visual' },
  { id: 'villain', kind: 'character', name: '陈默', description: '西装，金丝眼镜', carrier: 'visual' },
  { id: 'rooftop', kind: 'scene', name: '天台夜景', description: '雨后天台，霓虹反光', carrier: 'visual' },
  { id: 'mood', kind: 'style', name: '全片风格', description: '赛博霓虹，冷蓝洋红', carrier: 'text' },
]
const shot = (index, sceneId, over = {}) => ({
  index, shotId: `shot-${index}`, sceneId, shotKind: 'image', durationSec: 3,
  anchorIds: [], prompt: `第 ${index} 镜画面`, ...over,
})
const heroBinding = { image_ref: [{ url: assetUrl('hero.svg'), name: '林薇', anchorId: 'hero' }] }
const plan = {
  title: '夜风计划',
  profileKey: 'genre.short-drama',
  anchors,
  scenes: [{ id: 's1', title: '第一场 · 天台对峙' }, { id: 's2', title: '第二场 · 巷口追逐' }],
  shots: [
    shot(1, 's1', { anchorIds: ['hero'], referenceBindings: heroBinding, prompt: '远景，第一镜画面', promptSegments: [{ key: 'shotSize', start: 0, end: 2 }] }), // ready（visible ref）
    shot(2, 's1', { anchorIds: ['rooftop', 'villain'] }),            // 09-30：anchorIds 不再等待或出站，保持 ready
    shot(3, 's1', { modelKey: FIXTURE_IMAGE_MODEL, modeId: 'edit' }), // missing-required（改图模式真缺必填输入图）
    shot(4, 's1', { modelKey: FIXTURE_IMAGE_MODEL, anchorIds: ['villain'] }), // ready（忽略 anchorIds，无可见参考 → 实发无参考图）
    shot(5, 's2', { prompt: '远景，第 5 镜画面', promptSegments: [{ key: 'shotSize', start: 0, end: 2 }] }), // failed（预种 error 节点）
    shot(6, 's2', { anchorIds: ['hero'], referenceBindings: heroBinding, modelKey: FIXTURE_IMAGE_MODEL, modeId: 'edit' }), // done（快照=当前，无参考已变）
    shot(7, 's2'),                                                   // locked
    shot(8, 's2', { anchorIds: ['hero'], referenceBindings: heroBinding, durationSec: 4, modelKey: FIXTURE_IMAGE_MODEL, modeId: 'edit' }), // done + 参考已变
  ],
}
const meta = (shotId, extra = {}) => ({ storyboardDesignId: DESIGN, shotId, ...extra })
const nodes = [
  { id: 'n-hero', kind: 'character', categoryId: 'shots', title: '林薇', prompt: '定妆', position: { x: 0, y: 0 }, status: 'success',
    result: img('r-new', 'hero.svg'), history: [img('r-new', 'hero.svg'), img('r-old', 'hero-old.svg')],
    meta: { storyboardDesignId: DESIGN, anchorId: 'hero', referenceSheet: true, frozen: { at: 1, by: 'user' } } },
  { id: 'n-shot5', kind: 'image', categoryId: 'shots', title: '镜头 5', prompt: '第 5 镜画面', position: { x: 300, y: 260 }, status: 'error',
    error: '供应商超时（fixture）', meta: meta('shot-5') },
  { id: 'n-shot6', kind: 'image', categoryId: 'shots', title: '镜头 6', prompt: '第 6 镜画面', position: { x: 300, y: 520 }, status: 'success',
    result: img('r6', 'shot6.svg'), meta: meta('shot-6', { refSnapshot: { 'n-hero': 'r-new' }, imageDurationSec: 3 }) },
  { id: 'n-shot7', kind: 'image', categoryId: 'shots', title: '镜头 7', prompt: '第 7 镜画面', position: { x: 300, y: 780 }, status: 'success',
    result: img('r7', 'shot7.svg'), meta: meta('shot-7', { frozen: { at: 2, by: 'user' }, imageDurationSec: 3 }) },
  { id: 'n-shot8', kind: 'image', categoryId: 'shots', title: '镜头 8', prompt: '第 8 镜画面', position: { x: 300, y: 1040 }, status: 'success',
    result: img('r8', 'shot8.svg'), meta: meta('shot-8', { refSnapshot: { 'n-hero': 'r-old' }, imageDurationSec: 4 }) },
]
const project = {
  id: projectId, name: '分镜执行面走查', version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 1,
  lastKnownRootPath: projectRoot,
  payload: {
    workbenchDocuments: [{
      id: 'doc-1', version: 1, title: '夜风', updatedAt: 10,
      contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '雨夜天台的对峙与追逐。' }] }] },
    }],
    activeDocumentId: 'doc-1',
    timeline: null,
    generationCanvas: { nodes, edges: [], selectedNodeIds: [], groups: [] },
    storyboardDesignsByDocumentId: {
      'doc-1': [{ id: DESIGN, documentId: 'doc-1', title: plan.title, plan, committed: false, status: 'draft', sourceDocumentUpdatedAt: 10, createdAt: 11, updatedAt: 12 }],
    },
  },
}
for (const target of [path.join(projectRoot, 'project.json'), path.join(projectRoot, '.nomi', 'project.json')]) {
  fs.writeFileSync(target, JSON.stringify(project, null, 2))
}

// 零额度 loopback：真 SDK/IPC/renderer/存储，只有远端供应商是本地假的。
const fixture = await createAgentRuntimeFixture({ rootDir: repoRoot, settingsDir, generationProvider: 'apimart', userDataDir, appName: 'nomi' })

async function closeAppHard(instance) {
  const child = instance.process()
  await Promise.race([instance.close().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 8000))])
  if (child.exitCode === null) child.kill('SIGKILL')
}

// 不再「首启种 key → 冷重启」（2026-09-18 复活时删掉的那一段，别加回来）：
//   · 夹具 vendor 声明 `authType:'none'`，产品侧对这种家**不要求钥匙**——可用性唯一判据
//     `createCatalogAvailability` 对 authType none 恒 credential ok（catalogModelAvailability.ts），
//     渲染层也早已不按 `hasApiKey` 闸模型选项（modelCatalogCache.ts 头注释）。
//   · 经渲染层 IPC 给一个 none 家存 key 是无意义操作，主进程**按设计**拒（validateCandidateCredential.ts:50），
//     旧种入段因此恒红「暂时无法验证密钥」——那是走查过期，不是产品回归。
//   镜 3 的 `missing-required` 红态就是「夹具模型经真实选项管道装进来了」的阳性信号，下面照常断言。
// APIMart 只靠出网重定向送到本机假件，不开 NOMI_E2E_PRODUCTION_FIXTURE：那个口子把供应商地址换成本机，官方价目按地址认不出来，卡上就只剩「价未知」。
const { app, win } = await launchNomiApp({
  name: 'storyboard-table-exec', tempRoot, settingsDir, userDataDir, projectsDir, settleMs: 1200,
  mainRequire: [path.join(repoRoot, 'scripts/walkthrough-network-guard.cjs')],
  env: {
    NOMI_TEST_NETWORK_GUARD: '1',
    NOMI_TEST_NETWORK_REDIRECTS: JSON.stringify([{ from: 'https://api.apimart.ai', to: fixture.baseURL }]),
    NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: fixture.baseURL,
  },
})
const failures = []
// 控制台错误留证（R16 报告用）：只记录不判红——平台/供应商噪音与真回归得由人眼分，
// 但「没记录」和「没有错误」必须可区分。
const consoleErrors = []
win.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 300)) })
win.on('pageerror', (error) => consoleErrors.push(`pageerror: ${String(error?.message || error).slice(0, 300)}`))
const snap = async (name) => { await screenshotSettled(win, { path: path.join(outDir, name) }) }
const scroller = () => win.locator('[data-storyboard-scroll="true"]')
const rowVisible = (n) => win.locator(`[data-storyboard-editor="true"] [data-storyboard-row="${n}"]`).first()
const rowAny = (n) => win.locator(`[data-storyboard-editor="true"] [data-storyboard-row="${n}"], [data-storyboard-editor="true"] [data-storyboard-row-placeholder="${n}"]`).first()
const scrollTop = async () => { await scroller().evaluate((el) => { el.scrollTop = 0 }) }
const scrollToShot = async (n) => {
  const target = rowVisible(n)
  if (await target.isVisible().catch(() => false)) {
    await target.scrollIntoViewIfNeeded()
    return target
  }
  const candidate = rowAny(n)
  const maxScroll = await scroller().evaluate((el) => el.scrollHeight)
  for (let top = 0; top <= maxScroll; top += 320) {
    await scroller().evaluate((el, y) => new Promise((resolve) => {
      el.scrollTop = y
      requestAnimationFrame(() => requestAnimationFrame(resolve))
    }), top)
    if (await candidate.isVisible().catch(() => false)) break
  }
  await expectVisible(target, `虚拟化滚入镜 ${n} 失败`)
  await target.scrollIntoViewIfNeeded()
  return target
}
const frame = (n) => win.locator(`[data-storyboard-row="${n}"] [data-storyboard-frame]`).first()
const spendDialog = () => win.locator('[data-spend-confirm-dialog]').last()

try {
  await win.evaluate(() => {
    for (const key of ['nomi:splash:v1', 'nomi:journey-tour:v1', 'nomi:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
  })
  // 进项目 → 创作页 → 选中分镜设计 → 打开分镜页
  const projectCard = win.locator('[data-project-card]', { hasText: '分镜执行面走查' }).first()
  if (await projectCard.isVisible().catch(() => false)) {
    await projectCard.hover()
    const cont = projectCard.getByText('继续创作', { exact: false }).first()
    if (await cont.isVisible().catch(() => false)) await cont.click()
    else await projectCard.dblclick()
  }
  await clickOrFail(win.getByRole('button', { name: '创作', exact: true }), '切到创作页')
  await openStoryboardEditor(win, DESIGN, '侧栏选中分镜设计')
  // 侧栏点中方案就直接进分镜页——摘要卡（「再次编辑 / 打开分镜」那一跳）已随 805096d41 删除。
  await expectVisible(win.locator('[data-storyboard-editor="true"]'), '分镜编辑器没有渲染')

  // ── 1. 行状态一屏对账（09-30 已删 waiting-refs；虚拟化下逐镜滚入视图校验）──
  await scrollToShot(3)
  await expect(frame(3)).toHaveAttribute('data-storyboard-frame', 'missing-required', { timeout: stationTimeout() })
  await expectText(frame(3), /缺输入图参考/, '镜 3 缺必填槽提示不对')
  const states = ['ready', 'ready', 'missing-required', 'ready', 'failed', 'done', 'locked', 'done']
  for (const [i, state] of states.entries()) {
    await scrollToShot(i + 1)
    const got = await frame(i + 1).getAttribute('data-storyboard-frame')
    if (got !== state) failures.push(`镜 ${i + 1} 状态应为 ${state}，实为 ${got}`)
  }
  await scrollToShot(8)
  await expectVisible(rowVisible(8).locator('[data-storyboard-ref-changed="true"]'), '镜 8 缺「参考已变」红徽')
  const warnline = win.locator('[data-storyboard-ref-warnline="8"]')
  const warnProof = await proveProbe(warnline, '镜 8 参考已变警示行')
  await expectText(warnline, /林薇.*旧图/, '警示行没点名是哪张参考卡')
  await expectVisible(win.getByRole('button', { name: '新图重跑' }), '缺「新图重跑」按钮')
  await snap('01-table-all-states.png')

  // ── 2. 完成数含已定稿，失败可重试。左侧只显示不进批量的原因。──
  const footer = win.locator('[data-storyboard-plan-footer="true"]')
  const counts = footer.locator('[data-batch-counts]')
  const exclusions = footer.locator('[data-storyboard-progress="true"]')
  await expectVisible(counts, '批量结果应在生成剩余旁可见')
  await expectText(counts, '已完成 3 · 失败 1', '已完成应包含镜 7 的定稿')
  await expectVisible(exclusions, '缺参考与已定稿应有排除说明')
  await expectText(exclusions, '1 缺参考，1 已定稿（不进批量）', '排除说明只列不进批量的原因')
  await expectText(win.locator('[data-storyboard-batch="true"]'), /生成剩余/, '批量按钮文案不是「生成剩余」')
  await expect(win.locator('[data-storyboard-batch="true"]'), '有 4 镜可跑（ready×3+failed）时批量钮应可点').toBeEnabled()

  // ── 3. 组头小结与折叠 ──
  await scrollTop()
  const s1Head = win.getByRole('button', { name: /^第一场 · 天台对峙/ })
  await expectVisible(s1Head, '第一场组头没渲染')
  const firstRowProof = await proveProbe(win.locator('[data-storyboard-row="1"]'), '第一场展开时显示镜 1')
  await clickOrFail(s1Head, '折叠第一场')
  await expect(s1Head).toHaveAttribute('aria-expanded', 'false')
  await expectAbsent(win.locator('[data-storyboard-row="1"]'), {
    provenBy: firstRowProof, message: '折叠第一场后隐藏镜 1',
  })
  await snap('02-scene-fold.png')
  await clickOrFail(s1Head, '展开第一场')
  await expect(s1Head).toHaveAttribute('aria-expanded', 'true')
  await expect(win.locator('[data-storyboard-row="1"]')).toHaveCount(1)

  // ── 4. 参考卡状态 + 被引用计数 derive ──
  const anchorChip = (id) => win.locator(`[data-storyboard-anchor-chip="${id}"]`)
  await expectText(anchorChip('hero'), /已生成/, '已生成锚 chip 状态不对')
  await expectText(anchorChip('villain'), /未生成/, '未生成锚 chip 状态不对')
  await expectText(anchorChip('mood'), /不会发送/, '文本锚 chip 应显不会发送')
  await snap('03a-anchor-strip.png')
  await clickOrFail(win.getByRole('button', { name: '全部展开', exact: true }), '展开参考卡区')
  const anchorStat = (id) => win.locator(`[data-anchor-stat="${id}"]`)
  await expectText(anchorStat('hero'), /被 3 镜引用/, '展开行上已锁定锚应显被引用计数（也是反查入口）')
  await expectVisible(win.locator('[data-anchor-face="locked"]'), '林薇卡缺锁定面')
  await expectCount(win.locator('[data-anchor-face="empty"]'), 2, '陈默/天台应为两张未生成空卡')
  await expectVisible(win.locator('[data-storyboard-frame="anchor-text"]'), '全片风格缺文字卡（不出图的锚在画面列标 anchor-text）')
  await snap('03-anchor-cards.png')

  // ── 5. 虚拟化滚入镜 6 → 行菜单定稿 → 计数实时变（F2）→ 解锁复原 ──
  await scrollToShot(6)
  await clickOrFail(rowVisible(6).locator('[data-storyboard-row-menu-trigger="6"]'), '打开镜 6 行菜单')
  const rowMenu6 = win.locator('[data-storyboard-row-menu="6"]')
  await expectVisible(rowMenu6, '镜 6 行菜单未出现')
  await snap('05-hover-actbar.png')
  await clickOrFail(rowMenu6.getByRole('button', { name: /定稿/ }), '点行菜单定稿镜 6')
  await expect(frame(6)).toHaveAttribute('data-storyboard-frame', 'locked', { timeout: stationTimeout() })
  await expectText(exclusions, '1 缺参考，2 已定稿（不进批量）', '定稿镜 6 后应有两镜已定稿')
  await expectText(counts, '已完成 3 · 失败 1', '定稿不应重复统计已完成的镜头')
  await snap('06-locked-shot6.png')
  await clickOrFail(rowVisible(6).locator('[data-storyboard-row-menu-trigger="6"]'), '再次打开镜 6 行菜单解锁')
  await clickOrFail(rowMenu6.getByRole('button', { name: /定稿/ }), '解锁镜 6 复原')
  await expect(frame(6)).toHaveAttribute('data-storyboard-frame', 'done', { timeout: stationTimeout() })

  // ── 6. 双击放大 = AssetPreviewDialog（body-portal 全屏）──
  await scrollToShot(7)
  await frame(7).locator('[data-storyboard-frame-media]').click()
  const preview = win.locator('[role="dialog"][aria-modal="true"]').last()
  await expectVisible(preview, '双击画面格没有打开全屏预览')
  await snap('07-preview-dialog.png')
  await win.keyboard.press('Escape')
  await expect(preview).toBeHidden({ timeout: stationTimeout() })

  // ── 7. 行内生成真跑（fixture 零额度）：镜 4 ready → runner → done；验只按行上实际可见参考出站（忽略 anchorIds）──
  await scrollToShot(4)
  const imagesBeforeRow = fixture.images.length
  await clickOrFail(win.locator('[data-storyboard-row="4"]').getByRole('button', { name: '生成镜 4' }), '点镜 4 画面格生成')
  await expect(frame(4)).toHaveAttribute('data-storyboard-frame', 'done', { timeout: stationTimeout({ operations: 2 }) })
  if (fixture.images.length !== imagesBeforeRow + 1) failures.push(`镜 4 行内生成应恰好发 1 次图片请求，实为 ${fixture.images.length - imagesBeforeRow}`)
  const shot4Post = fixture.images.at(-1)?.body ?? {}
  if (shot4Post.image || (Array.isArray(shot4Post.image_urls) && shot4Post.image_urls.length > 0) || (Array.isArray(shot4Post.extra_body?.image) && shot4Post.extra_body.image.length > 0)) {
    failures.push(`镜 4 无可见参考（仅遗留 anchorIds），出站请求体不应带参考图：${JSON.stringify(shot4Post)}`)
  }
  await expectText(counts, '已完成 4 · 失败 1', '镜 4 生成后应有四镜完成')
  await expectText(exclusions, '1 缺参考，1 已定稿（不进批量）', '镜 4 生成不改变其他镜头的排除原因')
  await snap('09-row-generated.png')

  // ── 8. 真缺必填槽（镜 3 edit 无输入图）：按钮置灰 + 快捷键试触不得出站 ──
  await scrollToShot(3)
  const imagesBeforeMissing = fixture.images.length
  const shot3GenButton = win.locator('[data-storyboard-row="3"]').getByRole('button', { name: '生成镜 3' })
  await expect(shot3GenButton, '真缺必填槽镜 3 的生成钮应置灰').toBeDisabled()
  await win.locator('[data-storyboard-row="3"]').focus()
  await win.keyboard.press('Meta+Enter')
  await expect(frame(3)).toHaveAttribute('data-storyboard-frame', 'missing-required', { timeout: stationTimeout() })
  if (fixture.images.length !== imagesBeforeMissing) failures.push(`真缺必填槽镜 3 试触生成不应发出图片请求，实发 ${fixture.images.length - imagesBeforeMissing}`)

  // ── 9. 锚卡就地生成真跑：天台夜景 空卡 → 生成 → done；镜 2 仍保持 ready ──
  await scrollTop()
  const imagesBeforeAnchor = fixture.images.length
  await clickOrFail(win.locator('[data-anchor-card="rooftop"]').getByRole('button', { name: /^生成参考卡/ }), '点天台夜景就地生成')
  await expect(win.locator('[data-anchor-card="rooftop"] [data-anchor-face="done"]'), '天台生成后应进入 done 面').toBeVisible({ timeout: stationTimeout({ operations: 2 }) })
  await expectCount(win.locator('[data-anchor-face="empty"]'), 1, '天台生成后应只剩陈默一张空卡')
  if (fixture.images.length !== imagesBeforeAnchor + 1) failures.push(`天台锚卡生成应恰好发 1 次图片请求，实为 ${fixture.images.length - imagesBeforeAnchor}`)
  await scrollToShot(2)
  const shot2State = await frame(2).getAttribute('data-storyboard-frame')
  if (shot2State !== 'ready') failures.push(`镜 2 应保持 ready（不因未生成锚卡等待），实为 ${shot2State}`)
  await snap('10-anchor-generated.png')

  // ── 10. 参考已变一键补跑真跑：镜 8「新图重跑」→ 直接重跑 → 红标消，且真实请求体带行上可见参考图 ──
  await scrollToShot(8)
  const imagesBeforeRerun = fixture.images.length
  await clickOrFail(win.getByRole('button', { name: '新图重跑' }), '点新图重跑')
  await expect.poll(() => fixture.images.length, { timeout: stationTimeout({ operations: 2 }), message: '新图重跑后 loopback 没收到图片请求' }).toBe(imagesBeforeRerun + 1)
  const shot8Post = fixture.images.at(-1)?.body ?? {}
  const shot8HasRef = Boolean(shot8Post.image || (Array.isArray(shot8Post.image_urls) && shot8Post.image_urls.length > 0) || (Array.isArray(shot8Post.extra_body?.image) && shot8Post.extra_body.image.length > 0))
  if (!shot8HasRef) {
    failures.push(`镜 8 edit 携带可见参考图重跑，请求体应包含参考图：${JSON.stringify(shot8Post)}`)
  }
  await expect(frame(8)).toHaveAttribute('data-storyboard-frame', 'done', { timeout: stationTimeout({ operations: 2 }) })
  await expectAbsent(warnline, { provenBy: warnProof, message: '重跑后参考已变警示行应消失（快照已更新）' })
  await snap('12-ref-changed-cleared.png')

  // ── 11. 批量 → 花钱确认（确认前零出站）→ 取消（剩 ready 镜 1/2 + failed 镜 5 = 3，镜 3 真缺必填被排除）──
  const imagesBeforeBatch = fixture.images.length
  await clickOrFail(win.locator('[data-storyboard-batch="true"]'), '点批量生成')
  await expectVisible(spendDialog(), '批量后没有弹花钱确认卡')
  if (fixture.images.length !== imagesBeforeBatch) failures.push('批量确认卡确认前不得有任何出站请求')
  // 陈默那张空卡没有哪一镜会真的带上（镜 2 只有遗留 anchorIds，不出站）：不出图、不扣钱，也就不在卡上。
  await expectText(spendDialog(), /(约|至少|最多)\s*[\d.]+|价未知/, '批量确认卡没有读回价格')
  const batchCard = (await spendDialog().innerText()).replace(/\s+/g, ' ')
  // 保留无模型的失败镜 5。条目有三行，能勾选、计入价格和确认的只有镜 1、2。
  const batch = spendDialog()
  const batchRows = batch.locator('[data-v4-block="plan-rows"]')
  await expect(batchRows.getByRole('checkbox')).toHaveCount(3)
  for (const index of [1, 2, 5]) {
    const name = uiTextWith('zh-CN', 'storyboardEditor.batch.shotLabel', { index, text: plan.shots[index - 1].prompt })
    const checkbox = batchRows.getByRole('checkbox', { name, exact: true })
    if (index === 5) {
      await expect(checkbox).toBeDisabled()
      await expect(checkbox).not.toBeChecked()
      await expect(batchRows.getByText(uiText('zh-CN', 'generationCommon.runner.vendorRequired'), { exact: true })).toBeVisible()
    } else {
      await expect(checkbox).toBeEnabled()
      await expect(checkbox).toBeChecked()
    }
  }
  const title = uiTextWith('zh-CN', 'storyboardEditor.batch.title', { count: 2 })
  const group = uiTextWith('zh-CN', 'storyboardEditor.batch.groupShots', { count: 3 })
  if (!batchCard.includes(title) || !batchCard.includes(group) || batchCard.includes('陈默')) failures.push(`确认卡应有三镜，仅镜 1、2 可发送，不含陈默，实为「${batchCard}」`)
  await expect(batch.locator('[data-spend-confirm-action="confirm"]')).toContainText(uiTextWith('zh-CN', 'storyboardEditor.batch.confirm', { count: 2 }))
  await snap('13-batch-spend-confirm.png')
  await clickOrFail(spendDialog().getByRole('button', { name: /取消|先不/ }).first(), '取消批量（不花钱路径）')
  await expect(spendDialog()).toBeHidden({ timeout: stationTimeout() })
  if (fixture.images.length !== imagesBeforeBatch) failures.push('取消批量确认后不得有任何出站请求')
  await scrollToShot(1)
  const shot1After = await frame(1).getAttribute('data-storyboard-frame')
  if (shot1After !== 'ready') failures.push(`取消花钱后镜 1 应回 ready（materialize 免费副作用），实为 ${shot1After}`)
  await snap('14-batch-cancelled-final.png')

  // ── D1. 反查过滤：引用卡是入口，表行与场组小结都按过滤后重算 ──
  await scrollTop()
  await clickOrFail(anchorStat('hero'), '点「被 3 镜引用」反查主角')
  const filterBar = win.locator('[data-storyboard-filter="true"]')
  await expectVisible(filterBar, '反查后顶部过滤条未出现')
  await expectText(filterBar, /正在看引用「林薇」的 3 镜/, '过滤条没有显示过滤后的镜数')
  await expect(win.locator('[data-storyboard-rows="true"]')).toHaveAttribute('data-storyboard-row-count', '3')
  await expectText(s1Head, /1\/4 镜/, '过滤态第一场小结没有按过滤后重算')
  await snap('15-filtered-reference.png')
  await clickOrFail(filterBar.getByRole('button', { name: '退出过滤' }), '退出反查过滤')
  await expect(win.locator('[data-storyboard-rows="true"]')).toHaveAttribute('data-storyboard-row-count', '8')

  // ── D1. 顺播：未生成镜自动跳过并提示，结果进入同一个 body-portal AssetPreviewDialog。 ──
  await expect(win.locator('[data-storyboard-rows="true"]')).toHaveAttribute('data-storyboard-row-count', '8')
  await clickOrFail(win.getByRole('button', { name: '按镜序顺播已生成结果' }), '开始按镜序顺播')
  const playbackDialog = win.locator('[role="dialog"][aria-modal="true"]').last()
  await expectVisible(playbackDialog, '顺播没有打开全屏预览')
  await expectText(playbackDialog, /镜 1：未生成，已跳过/, '顺播没有提示被跳过的未生成镜头')
  await snap('16-sequence-playback-skipped.png')
  await win.keyboard.press('Escape')
  await expect(playbackDialog).toBeHidden({ timeout: stationTimeout() })

  // ── D2. 参考卡 / @ 胶囊预览：双击走同一 body-portal 全屏。 ──
  await scrollTop()
  const heroFace = win.locator('[data-anchor-card="hero"] [data-anchor-face="locked"]').first()
  await heroFace.click()
  await expectVisible(win.locator('[role="dialog"][aria-modal="true"]').last(), '参考 tile 双击没有打开全屏预览')
  await snap('19-anchor-double-click-preview.png')
  await win.keyboard.press('Escape')

  await scrollToShot(6)
  const row6 = win.locator('[data-storyboard-row="6"]')
  const row6Editor = row6.locator('[data-prompt-box="true"] [contenteditable="true"]').first()
  await row6Editor.click()
  await win.keyboard.press('End')
  await win.keyboard.type(' @', { delay: 30 })
  const mentionList = win.locator('[data-mention-list="true"]')
  await expectVisible(mentionList, '镜 6 @ 建议列表未弹出')
  await clickOrFail(mentionList.locator('[data-mention-item^="shot-result:"]').first(), '插入镜头结果 @ 胶囊')
  const mentionChip = row6.locator('[data-storyboard-mention-chip="true"]')
  await expectVisible(mentionChip, '@ 胶囊没有落在提示词里')
  await mentionChip.hover()
  await expectVisible(win.locator('[data-storyboard-mention-preview="true"]'), '@ 胶囊悬停预览没有出现')
  await snap('20-mention-hover-preview.png')
  await mentionChip.dblclick()
  await expectVisible(win.locator('[role="dialog"][aria-modal="true"]').last(), '@ 胶囊双击没有打开全屏预览')
  await snap('21-mention-double-click-preview.png')
  await win.keyboard.press('Escape')

  // ── D3. 行操作：插入线、grip 菜单、键盘进入提示词/焦点移动，及画布同款多选浮条。 ──
  await scrollToShot(2)
  const insertLine = win.locator('[data-storyboard-insert-line="2"]')
  await insertLine.hover()
  await expectVisible(insertLine.getByRole('button', { name: '在这里插入镜头' }), '两行交界悬停没有插入线')
  await snap('22-insert-line.png')
  await clickOrFail(insertLine.getByRole('button', { name: '在这里插入镜头' }), '就地插入镜头')
  await expect(win.locator('[data-storyboard-rows="true"]')).toHaveAttribute('data-storyboard-row-count', '9')

  await scrollToShot(3)
  const gripMenu = win.locator('[data-storyboard-row="3"]')
  await clickOrFail(gripMenu.getByRole('button', { name: '镜头操作' }).last(), '打开镜头 grip 菜单')
  const rowMenu = win.locator('[data-storyboard-row-menu="3"]')
  await expectVisible(rowMenu.getByRole('button', { name: '复制镜头' }), 'grip 菜单缺复制镜头')
  await expectVisible(rowMenu.getByRole('button', { name: '第二场 · 巷口追逐' }), 'grip 菜单缺移到场选项')
  await expectVisible(rowMenu.getByRole('button', { name: '删除', exact: true }), 'grip 菜单缺删除项')
  await snap('23-grip-menu.png')
  await win.keyboard.press('Escape')

  await scrollToShot(1)
  const existingClear = win.locator('[data-storyboard-selection-toolbar="true"]').getByRole('button', { name: '取消选择' })
  if (await existingClear.isVisible().catch(() => false)) await existingClear.click()
  const select1 = win.locator('[data-storyboard-row="1"] [aria-label="选中镜 1"]')
  const select2 = win.locator('[data-storyboard-row="2"] [aria-label="选中镜 2"]')
  await clickOrFail(select1, '选择镜 1')
  await select2.click({ modifiers: ['Shift'] })
  const selectionBar = win.locator('[data-storyboard-selection-toolbar="true"]')
  await expectVisible(selectionBar, 'Shift 连选后没有出现画布同款多选浮条')
  await expectText(selectionBar, /已选 2 镜/, '多选浮条作用域计数不对')
  await snap('24-multi-selection-toolbar.png')
  await scrollToShot(3)
  await gripMenu.focus()
  await win.keyboard.press('Enter')
  await expect(win.locator('[data-storyboard-row="3"] [data-prompt-box="true"] [contenteditable="true"]')).toBeFocused()
  await snap('25-keyboard-prompt-focus.png')

  await collapseAgentPanel(win, '收起常驻 Agent 面板（让分镜面拿回整列宽）')
  await scrollToShot(6)
  await scrollToShot(7)
  await expectVisible(rowVisible(7).locator('[data-storyboard-mention-chip="true"]'), '镜 7 @ 胶囊应在视口内')
  await assertMockupContract(win, storyboardIntentContract)

  // ── 说的 = 报的 = 发的（2026-12-26 创作者真遇到：助手说存好了 Mini、480p、竖屏，卡上按 720p 横屏报价，真要发的是 Fast）──
  const ASK = 'SAID_IS_SENT：雨夜书店拆成六段，每段 5 秒，用 Seedance 2.0 Mini，480p，竖屏。先别生成。'
  const CALL = 'said-is-sent'
  const drafted = fixture.expectText({
    label: '助手按说的写六段', match: (body) => flattenRequestText(body).includes('SAID_IS_SENT') && !hasToolResult(body, CALL),
    reply: { type: 'tool', id: CALL, name: 'add_shots', args: {
      media: 'video', model: 'doubao-seedance-2.0@apimart', variantId: 'mini', aspectRatio: '9:16', durationSec: 5,
      options: [{ name: 'resolution', value: '480p' }], shots: [1, 2, 3, 4, 5, 6].map((n) => ({ prompt: `雨夜书店，第 ${n} 段` })),
    } },
  })
  const saved = fixture.expectText({ label: '写好后收尾', match: (body) => hasToolResult(body, CALL), reply: { type: 'text', text: '六段写好了。' } })
  await clickOrFail(win.getByRole('button', { name: uiText('zh-CN', 'storyboardEditor.backToCreation'), exact: true }), '回文稿跟助手说')
  await ensureAgentPanelOpen(win)
  await sendCreation(win, ASK)
  await recorded(drafted.received, '助手写六段的请求')
  const receipt = flattenRequestText((await recorded(saved.received, '写好六段的回执')).body)
  await openStoryboardEditor(win, /operationId=(op-[\w-]+)/.exec(receipt)[1], '打开助手写的六段')
  await snap('26-said-table.png')
  await clickOrFail(win.locator('[data-storyboard-editor="true"]:visible [data-storyboard-batch="true"]'), '六段一起生成')
  await expectText(spendDialog(), /(约|至少|最多)\s*[\d.]+|价未知/, '确认卡上没有读回价格')
  const card = await spendDialog().innerText()
  await snap('27-said-quoted.png')
  if (fixture.videos.length !== 0) failures.push('六段的确认卡点确认前不得有任何出站请求')
  await clickOrFail(spendDialog().locator('[data-spend-confirm-action="confirm"]'), '确认生成六段')
  await expect.poll(() => fixture.videos.length, { timeout: stationTimeout({ operations: 6 }), message: '确认后假 APIMart 没收到六份请求' }).toBe(6)
  const sent = fixture.videos.map(({ body }) => ({ model: body.model, resolution: body.resolution, size: body.size, duration: body.duration }))
  const said = { model: 'seedance-2.0-mini', resolution: '480p', size: '9:16', duration: 5 }
  const apimartPrices = JSON.parse(fs.readFileSync(path.join(repoRoot, 'electron/catalog/priceSnapshot.json'), 'utf8')).vendors.apimart
  // 该报多少按真收到的那六份算，不写死：哪天发出去的变了、卡上没跟着变，这里就红。
  const sentPrice = Math.round(100 * apimartPrices.creditsPerUsd.rate
    * sent.reduce((sum, one) => sum + apimartPrices.models[one.model].unitRates[one.resolution] * one.duration, 0)) / 100
  const cardModels = card.match(/Seedance 2\.0[^\n]*/g) ?? []
  const cardPrice = Number(/约\s*([\d.]+)/.exec(card)?.[1])
  if (sent.some((one) => JSON.stringify(one) !== JSON.stringify(said))) failures.push(`说的是 ${JSON.stringify(said)}，真发出去的是 ${JSON.stringify(sent)}`)
  const expectedModelLine = `Seedance 2.0 Mini · ${said.size} · ${said.resolution} · ${uiTextWith('zh-CN', 'generationCommon.composerBarV1.seconds', { value: said.duration })}`
  if (cardModels.length !== 6 || cardModels.some((line) => line !== expectedModelLine)) failures.push(`确认卡上应是六行「${expectedModelLine}」，实为 ${JSON.stringify(cardModels)}`)
  if (cardPrice !== sentPrice) failures.push(`确认卡报 ${cardPrice} 点，按真发出去的六份算是 ${sentPrice} 点`)
  console.log(`  · 说的 = 报的 = 发的：卡上 ${cardModels[0]} × ${cardModels.length}、${cardPrice} 点；真发 ${JSON.stringify(sent[0])} × ${sent.length}、${sentPrice} 点`)

  fixture.assertClean()
} catch (error) {
  failures.push(`走查中断：${error?.message || error}`)
  await snap('99-failure.png').catch(() => {})
} finally {
  await closeAppHard(app)
  await fixture.close().catch(() => {})
  console.log(consoleErrors.length === 0
    ? '  · 渲染层控制台错误：0 条'
    : `  · 渲染层控制台错误 ${consoleErrors.length} 条：\n${consoleErrors.map((line) => `    - ${line}`).join('\n')}`)
}

if (failures.length > 0) {
  console.error(`✖ storyboard-table-exec 走查失败 ${failures.length} 项：`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log(`✅ storyboard-table-exec 走查通过（截图在 ${outDir}）`)
