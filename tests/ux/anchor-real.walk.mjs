import { makeTempDir } from '../../scripts/_test-temp.mjs'
// SB-OUT（09-30 拍板「一镜只发实际可见参考」）：在隔离的真 Electron + 回环 APIMart 里，
// 把分镜行上实际摆出来的参考图与供应商收到的出站载荷逐条对账，并核对旧方案保留的 anchorIds 不再偷带图、也不再弹退役的锚消费警告。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchNomiApp } from './_launchApp.mjs'
import { createAgentRuntimeFixture, FIXTURE_APIMART_API_KEY } from './agent-runtime-fixture.mjs'
import { switchWorkspace, collapseAgentPanel } from './_shell.mjs'
import { clickOrFail, expect, expectAbsent, expectCount, expectVisible, proveProbe, screenshotSettled } from './_assert.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
import { stationTimeout } from './_station-budget.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const outDir = path.join(repoRoot, 'docs/plan/anchor-real-evidence/screenshots')
const tempRoot = makeTempDir('nomi-anchor-real-')
const settingsDir = path.join(tempRoot, 'settings')
const userDataDir = path.join(tempRoot, 'user-data')
const projectsDir = path.join(tempRoot, 'projects')
const projectId = 'anchor-real-walk'
const projectRoot = path.join(projectsDir, projectId)
const designId = 'phase-c-design'
fs.mkdirSync(path.join(projectRoot, '.nomi'), { recursive: true })
fs.mkdirSync(path.join(projectRoot, 'assets'), { recursive: true })
fs.mkdirSync(outDir, { recursive: true })
fs.mkdirSync(settingsDir, { recursive: true })
fs.mkdirSync(userDataDir, { recursive: true })

const argPhase = process.argv[2]
const phase = argPhase || 'reconcile'
if (!['reconcile', 'red', 'green', 'unsupported'].includes(phase)) {
  throw new Error('Use reconcile (default), red, green, or unsupported')
}

const redPlan = JSON.parse(fs.readFileSync(path.join(repoRoot, 'docs/plan/anchor-real-evidence/red.json'), 'utf8'))
const greenPlan = JSON.parse(fs.readFileSync(path.join(repoRoot, 'docs/plan/anchor-real-evidence/green.json'), 'utf8'))
const fixtureImage = path.join(projectRoot, 'assets', 'hero.png')
fs.copyFileSync(path.join(repoRoot, 'docs/design/covers/anchors/anchor-1.png'), fixtureImage)
const referenceUrl = `nomi-local://asset/${projectId}/assets/hero.png`

const basePlan = phase === 'green' ? greenPlan : redPlan
const plan = structuredClone(basePlan)
plan.title = `角色参考 · ${phase}`
plan.anchors[0].referenceUrl = referenceUrl

const makeVisibleBinding = () => ({ image_ref: [{ url: referenceUrl, name: '小禾', anchorId: 'hero' }] })
for (const shot of plan.shots) {
  shot.modelVendor = 'apimart'
  for (const bindings of Object.values(shot.referenceBindings ?? {})) {
    for (const binding of bindings) binding.url = referenceUrl
  }
}

if (phase === 'reconcile') {
  // 第 1 镜：旧方案保留 anchorIds=['hero']，但行上未摆参考图（t2v）→ 不得偷带图。
  plan.shots[0] = { ...redPlan.shots[0], index: 1, modelVendor: 'apimart', anchorIds: ['hero'], modeId: 't2v' }
  delete plan.shots[0].referenceBindings
  // 第 2 镜：行上摆出 1 张参考图（ref）→ 出站恰带 1 张可见参考图。
  plan.shots[1] = { ...greenPlan.shots[1], index: 2, modelVendor: 'apimart', anchorIds: ['hero'], modeId: 'ref', referenceBindings: makeVisibleBinding() }
  // 第 3 镜：行上摆了 1 张参考图，但切到不吃参考的文生图模式（gpt-image-2 t2i）→ 行内点名提示 + 出站 0 张。
  plan.shots[2] = { ...redPlan.shots[2], index: 3, shotKind: 'image', durationSec: 0, modelKey: 'gpt-image-2', modelVendor: 'apimart', modeId: 't2i', params: {}, anchorIds: ['hero'], referenceBindings: makeVisibleBinding() }
} else if (phase === 'unsupported') {
  plan.shots = [{ ...plan.shots[0], shotKind: 'image', durationSec: 0, modelKey: 'gpt-image-2', modelVendor: 'apimart', modeId: 't2i', params: {}, referenceBindings: makeVisibleBinding() }]
}

const project = {
  id: projectId, name: '角色参考走查', version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 1, lastKnownRootPath: projectRoot,
  payload: {
    workbenchDocuments: [{ id: 'doc-1', version: 1, title: '走查', updatedAt: 10, contentJson: { type: 'doc', content: [] } }], activeDocumentId: 'doc-1', timeline: null,
    generationCanvas: { nodes: [], edges: [], selectedNodeIds: [], groups: [] },
    storyboardDesignsByDocumentId: { 'doc-1': [{ id: designId, documentId: 'doc-1', title: plan.title, plan, committed: false, status: 'draft', sourceDocumentUpdatedAt: 10, createdAt: 11, updatedAt: 12 }] },
  },
}
for (const file of [path.join(projectRoot, 'project.json'), path.join(projectRoot, '.nomi', 'project.json')]) {
  fs.writeFileSync(file, JSON.stringify(project, null, 2))
}

const fixture = await createAgentRuntimeFixture({
  rootDir: repoRoot,
  settingsDir,
  generationProvider: 'apimart',
  userDataDir,
  appName: 'nomi',
})
const offscreen = process.platform === 'linux' ? [] : [path.join(repoRoot, 'tests', 'ux', '_quietWalk.cjs')]
const instance = await launchNomiApp({
  name: 'storyboard-anchor-policy',
  tempRoot,
  settingsDir,
  userDataDir,
  projectsDir,
  syntheticCredentialStorage: true,
  mainRequire: [path.join(repoRoot, 'scripts', 'walkthrough-network-guard.cjs'), ...offscreen],
  initialLocalStorage: {
    'nomi:locale:v1': 'zh-CN',
    'nomi-color-scheme': 'light',
    'nomi:splash:v1': 'seen',
    'nomi:journey-tour:v1': 'seen',
    'nomi-onboarding-checklist:v1': 'seen',
    'nomi:canvas-gesture-hint:v1': 'seen',
    __nomiE2E: '1',
  },
  env: {
    NOMI_TEST_NETWORK_GUARD: '1',
    NOMI_TEST_NETWORK_REDIRECTS: JSON.stringify([{ from: 'https://api.apimart.ai', to: fixture.baseURL }]),
    NOMI_E2E_PRODUCTION_FIXTURE: '1',
    NOMI_E2E_FIXTURE_BASE_URL: fixture.baseURL,
    NOMI_E2E_FIXTURE_API_KEY: FIXTURE_APIMART_API_KEY,
    NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: fixture.baseURL,
    NOMI_DISABLE_AUTO_UPDATE: '1',
  },
})
const { app, win } = instance

const outboundImageCount = (body) => {
  const urls = Array.isArray(body?.image_urls) ? body.image_urls.filter(Boolean) : []
  const refs = Array.isArray(body?.reference_images) ? body.reference_images.filter(Boolean) : []
  const single = [body?.image_url, body?.first_frame_image, body?.image].filter(Boolean)
  return urls.length + refs.length + single.length
}

try {
  const card = win.locator('[data-project-card]', { hasText: '角色参考走查' })
  await expectVisible(card, '项目卡')
  await card.dblclick()
  await switchWorkspace(win, 'creation', '创作页')
  await openStoryboardEditor(win, designId, '方案')
  await expectVisible(win.locator('[data-storyboard-editor="true"]'), '分镜表')
  await collapseAgentPanel(win, '收起助手面板')
  await win.evaluate(() => { for (const el of document.querySelectorAll('*')) if (el.scrollLeft) el.scrollLeft = 0 })
  await win.getByRole('button', { name: '全部展开', exact: true }).click()

  const row1 = win.locator('[data-storyboard-editor="true"] [data-storyboard-row="1"]')
  const rowProof = await proveProbe(row1, '第 1 镜已渲染')
  await expectAbsent(win.locator('[data-anchor-consumption-warning="hero"]'), {
    provenBy: rowProof,
    message: '09-30 SB-OUT：锚卡消费橙字已退役，保留旧 anchorIds 也不触发',
  })
  await screenshotSettled(win, { path: path.join(outDir, `${phase}-overview.png`) })

  if (phase === 'reconcile' || phase === 'red') {
    await row1.scrollIntoViewIfNeeded()
    await expectCount(row1.locator('[data-storyboard-ref-thumb]'), 0, '第 1 镜行上无可见参考图')
    await expectAbsent(row1.locator('[data-storyboard-anchor-ignored]'), {
      provenBy: rowProof,
      message: '第 1 镜行上未摆图，不触发参考未使用提示',
    })
    await clickOrFail(row1.locator('[data-storyboard-generate-state]').first(), '生成第 1 镜（仅旧 anchorIds）')
    await expect.poll(() => fixture.videos.length, { timeout: stationTimeout({ operations: 2 }), message: '第 1 镜发出 1 笔视频请求' }).toBe(1)
    expect(fixture.videos[0].body.prompt, '第 1 镜出站提示词逐字等于行上写的').toBe('小禾走到河边，第1镜')
    expect(outboundImageCount(fixture.videos[0].body), '保留旧 anchorIds 但行上无可见图：出站 0 张参考图').toBe(0)
    expect(fixture.uploads.length, '旧 anchorIds 未偷上传锚图').toBe(0)
  }

  if (phase === 'reconcile' || phase === 'green') {
    const rowIndex = phase === 'reconcile' ? 2 : 1
    const row = win.locator(`[data-storyboard-editor="true"] [data-storyboard-row="${rowIndex}"]`)
    await row.scrollIntoViewIfNeeded()
    await expectCount(row.locator('[data-storyboard-ref-thumb]'), 1, `第 ${rowIndex} 镜行上可见 1 张参考图`)
    await expectCount(row.locator('[data-storyboard-anchor-ignored]'), 0, `第 ${rowIndex} 镜参考已绑定且被当前模式消费`)
    const beforeVideos = fixture.videos.length
    const beforeUploads = fixture.uploads.length
    await clickOrFail(row.locator('[data-storyboard-generate-state]').first(), `生成第 ${rowIndex} 镜（行上可见参考图）`)
    await expect.poll(() => fixture.videos.length, { timeout: stationTimeout({ operations: 2 }), message: `第 ${rowIndex} 镜发出视频请求` }).toBe(beforeVideos + 1)
    const sent = fixture.videos.at(-1).body
    expect(sent.prompt, `第 ${rowIndex} 镜出站提示词逐字等于行上写的`).toBe(`小禾走到河边，第${rowIndex}镜`)
    expect(outboundImageCount(sent), `第 ${rowIndex} 镜行上可见 1 张图 → 出站载荷恰含 1 张参考图`).toBe(1)
    expect(fixture.uploads.length, `第 ${rowIndex} 镜上传了行上那 1 张参考图`).toBe(beforeUploads + 1)
    await screenshotSettled(win, { path: path.join(outDir, `${phase}-row.png`) })
  }

  if (phase === 'reconcile' || phase === 'unsupported') {
    const rowIndex = phase === 'reconcile' ? 3 : 1
    const row = win.locator(`[data-storyboard-editor="true"] [data-storyboard-row="${rowIndex}"]`)
    await row.scrollIntoViewIfNeeded()
    await expectVisible(row.locator(`[data-storyboard-anchor-ignored="${rowIndex}"]`), `第 ${rowIndex} 镜行上摆了图但文生图模式不用 → 点名提示`)
    await expect(row.locator(`[data-storyboard-anchor-ignored="${rowIndex}"]`)).toContainText('小禾')
    const uploadsBefore = fixture.uploads.length
    await clickOrFail(row.locator('[data-storyboard-generate-state]').first(), `生成第 ${rowIndex} 镜（不吃参考的模式）`)
    await expect.poll(() => fixture.images.length, { timeout: stationTimeout({ operations: 2 }), message: `第 ${rowIndex} 镜发出 1 笔图片请求` }).toBe(1)
    const sent = fixture.images[0].body
    expect(sent.prompt, `第 ${rowIndex} 镜出站提示词逐字等于行上写的`).toBe(`小禾走到河边，第${rowIndex}镜`)
    expect(outboundImageCount(sent), '模式不吃参考时出站 0 张图').toBe(0)
    expect(fixture.uploads.length, '模式不吃参考时不上传未使用的图').toBe(uploadsBefore)
    await screenshotSettled(win, { path: path.join(outDir, `${phase}-unsupported-row.png`) })
  }

  expect(fixture.unexpected, '零意外出站请求').toEqual([])
  console.log(JSON.stringify({
    status: 'passed',
    phase,
    videos: fixture.videos.length,
    images: fixture.images.length,
    uploads: fixture.uploads.length,
    screenshots: outDir,
    paidCalls: 0,
  }))
} finally {
  await app.close().catch(() => {})
  await fixture.close().catch(() => {})
  fs.rmSync(tempRoot, { recursive: true, force: true })
}
