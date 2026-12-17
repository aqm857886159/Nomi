// 旧模型下架（RetiredModels 板，用户 2026-12-06 拍板「下架老模型样张的 a–d 四项； 没问题 可以的」）的真机走查：
// 老用户打开老项目，三处照稿子显示、照稿子工作——节点模型格、节点失败卡、设置「默认生成模型」，外加分镜镜头行。
//
// 老数据：画布节点原样取自 tests/fixtures/old-user-data/canvas/v0.24.1-retired-model-nodes（0.24.1 的真 store 写出），
// 另加两张同模型的失败节点（0.24.1 跑下架模型时供应商回的「Model is retired」落成的样子），分镜方案里一镜记着 Nano Banana 第一代。
// 设置里的默认图片模型经产品自己的写口（settings.generationModelDefaults.set）记成下架模型，等于老用户在旧版设过它。
//
// 断言（创作者看得见的事实）：
//   ① 模型格写原名 +「已下线」，下拉顶上一行置灰带勾（board:RetiredModels/retired.node-model-chip / retired.node-model-row）；
//   ② 失败卡主按钮「换成 / Use 〈后继〉」，点了只换模型、不生成、不发请求；无后继的 Imagen 4 不在本项目里（单测覆盖）
//      （board:RetiredModels/retired.fail-switch-successor / retired.fail-footer-overflow）；
//   ③ 设置行写「已下线 · 用自动（X）」，「换成 〈后继〉」点了才改偏好（board:RetiredModels/retired.settings-trigger-label / retired.settings-switch）；
//   ④ 分镜镜头行与画布同一个说法：原名 +「已下线」。
// 零花费：本机网络闸只放行本机，全程不点生成。截图进 docs/design/boards/2026-12-05/implemented/。
// 用法：pnpm run build && node tests/ux/retired-models-app.walk.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import { buildWorld } from './_world.mjs'
import { encryptFixtureKey } from './_mcpL2Fixture.mjs'
import { expect, expectAbsent, proveProbe, screenshotSettled, waitForVisualQuiescence } from './_assert.mjs'
import { canvasFitView, collapseAgentPanel, closeSettings, openSettings, switchWorkspace } from './_shell.mjs'
import { waitForCanvasViewportSettled } from './_canvasHit.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const outDir = process.env.NOMI_WALK_OUT || path.join(repoRoot, 'docs/design/boards/2026-12-05/implemented')
fs.mkdirSync(outDir, { recursive: true })
process.env.EVIDENCE_DIR = walkEvidenceDir({ configured: process.env.EVIDENCE_DIR })
const oldCanvas = JSON.parse(fs.readFileSync(path.join(repoRoot, 'tests/fixtures/old-user-data/canvas/v0.24.1-retired-model-nodes/canvas.json'), 'utf8'))

const IMAGE_ID = 'gen-v2-image-loyw3v29-01xz'
const SFX_ID = 'gen-v2-audio-loyw3v2d-04ja'
const failedCopy = (node, id, position) => ({ ...node, id, title: `${node.title}（失败）`, position, status: 'error', error: `Model is retired: ${node.meta.modelKey}` })
const imageNode = oldCanvas.nodes.find((node) => node.id === IMAGE_ID)
const sfxNode = oldCanvas.nodes.find((node) => node.id === SFX_ID)
const FAILED_IMAGE = 'retired-image-failed'
const FAILED_SFX = 'retired-sfx-failed'

function seedProject(world) {
  const projectId = 'retired-models-old-user'
  const projectRoot = path.join(world.projectsDir, projectId)
  fs.mkdirSync(path.join(projectRoot, '.nomi'), { recursive: true })
  const nodes = [...oldCanvas.nodes, failedCopy(imageNode, FAILED_IMAGE, { x: 1180, y: 360 }), failedCopy(sfxNode, FAILED_SFX, { x: 652, y: 744 })]
  const plan = { title: '雨夜', anchors: [], shots: [{ index: 1, shotId: 'shot-1', shotKind: 'image', durationSec: 3, anchorIds: [], prompt: '雨夜霓虹街角', modelKey: 'gemini-2.5-flash-image-preview', modelVendor: 'apimart' }] }
  const project = {
    id: projectId, name: '下架模型老项目', version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 1, lastKnownRootPath: projectRoot,
    payload: {
      workbenchDocuments: [{ id: 'doc-1', version: 1, title: '雨夜', updatedAt: 10, contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '雨夜。' }] }] } }],
      activeDocumentId: 'doc-1', timeline: null,
      generationCanvas: { ...oldCanvas, selectedNodeIds: [], nodes },
      storyboardDesignsByDocumentId: { 'doc-1': [{ id: 'retired-design', documentId: 'doc-1', title: plan.title, plan, committed: false, status: 'draft', sourceDocumentUpdatedAt: 10, createdAt: 11, updatedAt: 12 }] },
    },
  }
  for (const file of ['project.json', '.nomi/project.json']) fs.writeFileSync(path.join(projectRoot, file), JSON.stringify(project, null, 2))
  return project
}

const failures = []
async function runPass(locale) {
  const tag = locale === 'en' ? 'en' : 'zh'
  const t = (key, params) => (params ? uiTextWith(locale, key, params) : uiText(locale, key))
  // 老用户接过 APIMart（下架模型都是 APIMart 的）：一把加密好的假 key，网络闸只放行本机，不会真发出去。
  const rootDir = makeTempDir(`nomi-retired-models-app-${tag}-`), userDataDir = path.join(rootDir, 'user-data')
  fs.mkdirSync(userDataDir, { recursive: true })
  const now = new Date().toISOString()
  const world = buildWorld({ rootDir, encryptedApiKeys: { apimart: { vendorKey: 'apimart', apiKey: encryptFixtureKey(userDataDir), enc: 'safeStorage', enabled: true, createdAt: now, updatedAt: now } } })
  const project = seedProject(world)
  const { app, win: library } = await launchNomiApp({
    name: `retired-models-app-${tag}`, world, syntheticCredentialStorage: true, settleMs: 0, viewportSize: { width: 1600, height: 1000 },
    mainRequire: [path.join(repoRoot, 'scripts', 'walkthrough-network-guard.cjs')],
    env: { NOMI_TEST_NETWORK_GUARD: '1', NOMI_DISABLE_AUTO_UPDATE: '1' },
    initialLocalStorage: { 'nomi:locale:v1': locale, 'nomi-color-scheme': 'light', 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen', __nomiE2E: '1' },
  })
  let win = library
  const shot = async (name, target = win, options = {}) => { await win.mouse.move(2, 2); await waitForVisualQuiescence(win); await screenshotSettled(target, { path: path.join(outDir, `${name}-${tag}.png`), ...options }) }
  // 节点和它的生成框是两块（生成框挂在节点下方），一起裁。
  const clipAround = async (...locators) => {
    const boxes = await Promise.all(locators.map((locator) => locator.boundingBox()))
    const x = Math.min(...boxes.map((b) => b.x)) - 12, y = Math.min(...boxes.map((b) => b.y)) - 12
    return { clip: { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) + 12 - x, height: Math.max(...boxes.map((b) => b.y + b.height)) + 12 - y } }
  }
  const step = async (name, body) => {
    try { await body(); console.log(`  ✓ [${tag}] ${name}`) } catch (error) {
      failures.push(`[${tag}] ${name}: ${String(error?.message ?? error).split('\n').slice(0, 4).join(' | ')}`)
      console.error(`  ✗ [${tag}] ${name}`, error)
      await win.screenshot({ path: path.join(outDir, `FAIL-${name}-${tag}.png`) }).catch(() => {})
    }
  }
  const nodeMeta = (id) => win.evaluate((nodeId) => window.__nomiCanvasStore.getState().nodes.find((node) => node.id === nodeId)?.meta, id)
  const selectNode = async (id) => {
    await win.locator('.generation-canvas-v2__stage .react-flow__pane').first().click({ position: { x: 24, y: 24 } }).catch(() => {})
    await win.locator(`.generation-canvas-v2-node[data-node-id="${id}"]`).click({ position: { x: 24, y: 24 } })
  }
  try {
    await win.locator('[data-project-card]', { hasText: project.name }).first().click()
    await expect.poll(() => app.windows().some((page) => /projectId=/.test(page.url())), { timeout: stationTimeout({ operations: 4 }) }).toBe(true)
    win = app.windows().find((page) => /projectId=/.test(page.url()))
    win.setDefaultTimeout(stationTimeout({ operations: 2 }))
    await switchWorkspace(win, 'generation')
    await win.waitForFunction(() => Boolean(window.__nomiCanvasStore))
    await win.locator('.generation-canvas-v2__stage').waitFor()
    await collapseAgentPanel(win).catch(() => {})
    await waitForCanvasViewportSettled(win)
    await canvasFitView(win, 'fit the old project')
    await waitForCanvasViewportSettled(win)

    await step('node-model-chip', async () => {
      // board:RetiredModels/retired.node-model-chip
      await selectNode(IMAGE_ID)
      const chip = win.locator(`.react-flow__node[data-id="${IMAGE_ID}"] [data-board="retired.node-model-chip"]`)
      await expect(chip).toBeVisible()
      await expect(chip).toContainText('Nano Banana')
      await expect(chip).toContainText(t('generationCommon.parameters.retired'))
      await shot('01-node-model-chip', win, await clipAround(win.locator(`.react-flow__node[data-id="${IMAGE_ID}"]`), win.locator('.generation-canvas-v2-node__composer').last()))
      // board:RetiredModels/retired.node-model-row
      await chip.click()
      const row = win.locator('[data-board="retired.node-model-row"]:visible').first()
      await expect(row).toBeVisible(); await expect(row).toHaveAttribute('data-combobox-disabled', 'true')
      await shot('02-node-model-menu')
      await win.keyboard.press('Escape')
      assert.equal((await nodeMeta(IMAGE_ID)).modelKey, 'gemini-2.5-flash-image-preview', 'opening the menu does not change the model')
    })

    await step('failure-card', async () => {
      // board:RetiredModels/retired.fail-switch-successor / retired.fail-footer-overflow
      await win.locator('.generation-canvas-v2__stage .react-flow__pane').first().click({ position: { x: 24, y: 24 } })
      const card = win.locator(`.react-flow__node[data-id="${FAILED_IMAGE}"] [role="alert"]`)
      await expect(card).toBeVisible()
      const primary = card.locator('[data-board="retired.fail-switch-successor"]')
      const successorText = t('generationCommon.observability.action.switchSameCapability.main', { model: 'Nano Banana 2' })
      await expect(primary).toHaveText(successorText)
      // c 项：有后继时不给「换个模型」次按钮。探针同形（卡里按名字找按钮），先证明它找得到主按钮。
      const proof = await proveProbe(card.getByRole('button', { name: successorText, exact: true }), '失败卡里按名字找得到主按钮')
      await expectAbsent(card.getByRole('button', { name: t('generationCommon.observability.action.switchModel.alt'), exact: true }), { provenBy: proof, message: '有后继时没有「换个模型」次按钮' })
      const footer = await card.locator('[data-board="retired.fail-footer-overflow"]').boundingBox(), box = await card.boundingBox()
      assert.ok(footer.height <= 40 && footer.x + footer.width <= box.x + box.width + 0.5, 'failure footer is one line inside the card')
      const sfxCard = win.locator(`.react-flow__node[data-id="${FAILED_SFX}"] [role="alert"]`)
      await expect(sfxCard.locator('[data-board="retired.fail-switch-successor"]')).toHaveText(t('generationCommon.observability.action.switchSameCapability.main', { model: 'Suno Sounds V6' }))
      await shot('03-fail-card', win.locator(`.react-flow__node[data-id="${FAILED_IMAGE}"]`))
      await shot('04-fail-card-sfx', win.locator(`.react-flow__node[data-id="${FAILED_SFX}"]`))
      const before = await nodeMeta(FAILED_IMAGE)
      await primary.click()
      await expect.poll(async () => (await nodeMeta(FAILED_IMAGE))?.modelKey).toBe('gemini-3.1-flash-image-preview')
      const status = await win.evaluate((id) => window.__nomiCanvasStore.getState().nodes.find((node) => node.id === id)?.status, FAILED_IMAGE)
      assert.notEqual(status, 'running', 'switching only changes the model, it does not start a run')
      assert.equal(before.modelKey, 'gemini-2.5-flash-image-preview')
      await shot('05-fail-card-after-switch', win.locator(`.react-flow__node[data-id="${FAILED_IMAGE}"]`))
    })

    await step('settings-default-model', async () => {
      // 老用户在旧版把默认图片模型设成了 Nano Banana 第一代（经产品写口落盘，等同旧版写下的那份设置）。
      await win.evaluate(() => window.nomiDesktop.settings.generationModelDefaults.set({ schemaVersion: 2, byKind: { image: { vendorKey: 'apimart', modelKey: 'gemini-2.5-flash-image-preview' } } }))
      await win.reload(); await win.locator('.generation-canvas-v2__stage').waitFor()
      const dialog = await openSettings(win, { tab: 'ai' })
      const section = dialog.locator('[data-settings-section="default-generation-models"]')
      // board:RetiredModels/retired.settings-trigger-label
      const trigger = section.locator('[data-board="retired.settings-trigger-label"]')
      await expect(trigger).toBeVisible()
      await expect(trigger).toContainText(locale === 'en' ? 'Removed' : '已下线')
      // board:RetiredModels/retired.settings-switch
      const switchButton = section.locator('[data-board="retired.settings-switch"]')
      await expect(switchButton).toHaveText(t('settings.ai.defaultModels.switchTo', { model: 'Nano Banana 2' }))
      assert.equal((await win.evaluate(() => window.nomiDesktop.settings.generationModelDefaults.get())).byKind?.image?.modelKey, 'gemini-2.5-flash-image-preview', 'showing the row does not change the preference')
      const switchProof = await proveProbe(switchButton, '点之前「换成」钮在')
      await section.scrollIntoViewIfNeeded()
      await shot('06-settings-default-model', section)
      await switchButton.click()
      await expect.poll(async () => (await win.evaluate(() => window.nomiDesktop.settings.generationModelDefaults.get())).byKind?.image?.modelKey).toBe('gemini-3.1-flash-image-preview')
      await expectAbsent(switchButton, { provenBy: switchProof, message: '偏好改成后继后「换成」钮消失' })
      await shot('07-settings-after-switch', section)
    }).finally(() => closeSettings(win).catch(() => {}))

    await step('storyboard-row', async () => {
      await switchWorkspace(win, 'creation')
      await openStoryboardEditor(win, 'retired-design')
      const editor = win.locator('.workbench-storyboard:visible').first()
      const chip = editor.locator('[data-board="retired.node-model-chip"]').first()
      await expect(chip).toBeVisible()
      await expect(chip).toContainText('Nano Banana')
      await expect(chip).toContainText(t('generationCommon.parameters.retired'))
      await shot('08-storyboard-row', editor)
    })
  } finally {
    await app.close().catch(() => {})
    world.cleanup()
  }
}

for (const locale of ['zh-CN', 'en']) await runPass(locale)
if (failures.length) { console.error(`\n${failures.length} 处没过：\n${failures.join('\n')}`); process.exit(1) }
console.log(`\n全部通过；截图在 ${outDir}`)
