import { makeTempDir } from '../../scripts/_test-temp.mjs'
// F6 + F5 走查（2026-08-25「预算焦虑短剧创作者」真机走查抓出）：
//   F6 模型启用且有密文，但本机解不开（locked），项目库和 Agent 必须诚实提示未连接。
//   F5 没有可用文本模型时，保留拆镜头请求并提示如何接入，不能泄漏服务端英文散句。
//
// 现场根因（同一处判据错位）：hasApiKey = 密文字节还在（不证解得开）。旧 useHasTextModel 只看
// 「catalog 有 enabled 的 text 模型」→ locked 也打勾 / 也不出恢复卡 → 用户拆镜头撞
// 「No local text model is configured…」半中半英散句。修法：useHasTextModel 改用真实可用性
// （getTextBrain → chooseTextModel，解不出 key 就为 false）；错误 code 化 + classifyError 人话化。
//
// 种一个 **locked** 现场：enc=safeStorage 但密文是垃圾 base64 → decryptApiKeyRecord 抛错吐空串
// → apiKeyDecryptStatus=locked（无论本机 safeStorage 是否可用都成立，见 secrets.ts）。text 模型 enabled，
// 于是「catalog 有 enabled text 模型」为真、「真能用」为假——正是走查现场。
//
// 图 35 移除四步清单后，先确认密文、可用性和启用状态，再走项目库与创作区的实际入口。
import { launchNomiApp } from './_launchApp.mjs'
import { clickOrFail, expectVisible, expect, screenshotSettled } from './_assert.mjs'
import { ensureAgentPanelOpen } from './_shell.mjs'
import { CREATION_PANEL, sendCreation, USER_BUBBLE } from './agent-runtime-walk-support.mjs'
import { uiText } from './full-walk/invariants.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const tempRoot = makeTempDir('nomi-checkmark-honesty-')
const settingsDir = path.join(tempRoot, 'settings')
const projectsDir = path.join(tempRoot, 'projects')
const shotsDir = path.join(repoRoot, 'tests/ux/shots/onboarding-checkmark-honesty')
const projectId = 'checkmark-honesty'
const projectRoot = path.join(projectsDir, `checkmark-honesty-${projectId}`)

fs.mkdirSync(settingsDir, { recursive: true })
fs.mkdirSync(path.join(projectRoot, '.nomi'), { recursive: true })
fs.mkdirSync(shotsDir, { recursive: true })

const now = '2026-08-25T00:00:00.000Z'
const vendorKey = 'api-locked-vendor'
// 运行时造「垃圾密文」——不写死 base64 字面量（那会被密钥扫描门岗当成明文凭证误报）。
// 这不是任何真 key：只是随便一段字节的 base64，标了 enc=safeStorage → decryptApiKeyRecord 解不开
// → "" → apiKeyDecryptStatus=locked（key 记录**在**但读不动）。这正是走查现场的 locked 态。
const LOCKED_GARBAGE_CIPHER = Buffer.from('nomi-walkthrough-not-a-real-cipher').toString('base64')
// enc=safeStorage + 垃圾密文：decryptApiKeyRecord 解不开 → "" → keyStatus=locked（key 记录**在**但读不动）。
fs.writeFileSync(
  path.join(settingsDir, 'model-catalog.json'),
  JSON.stringify(
    {
      version: 1,
      vendors: [
        {
          key: vendorKey,
          name: 'Locked Vendor',
          enabled: true,
          baseUrlHint: 'https://api.example.com/v1',
          authType: 'bearer',
          providerKind: 'openai-compatible',
          meta: {},
          createdAt: now,
          updatedAt: now,
        },
      ],
      models: [
        {
          vendorKey,
          modelKey: 'locked-text-4',
          labelZh: 'locked-text-4',
          kind: 'text',
          enabled: true,
          createdAt: now,
          updatedAt: now,
          meta: {},
        },
      ],
      mappings: [],
      apiKeysByVendor: {
        [vendorKey]: {
          vendorKey,
          apiKey: LOCKED_GARBAGE_CIPHER,
          enc: 'safeStorage',
          enabled: true,
          createdAt: now,
          updatedAt: now,
        },
      },
    },
    null,
    2,
  ),
)

const STORY =
  '林小满攥着房租催缴单站在便利店门口，冷风灌进领口。她数了数口袋里的硬币，还差三百块。' +
  '手机在这时震动，是房东发来的最后通牒。她深吸一口气，转身走进夜色里——这一夜必须想出办法。'

const project = {
  id: projectId,
  name: '绿勾诚实回归',
  version: 2,
  createdAt: 1,
  updatedAt: 1,
  savedAt: 1,
  revision: 1,
  lastKnownRootPath: projectRoot,
  payload: {
    workbenchDocument: {
      version: 1,
      title: '绿勾诚实',
      contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: STORY }] }] },
      updatedAt: 1,
    },
    timeline: null,
    generationCanvas: { nodes: [], edges: [], selectedNodeIds: [], groups: [] },
    storyboardPlan: null,
    storyboardPlanCommitted: false,
  },
}
for (const target of [path.join(projectRoot, 'project.json'), path.join(projectRoot, '.nomi', 'project.json')]) {
  fs.writeFileSync(target, JSON.stringify(project, null, 2))
}

const { app, win } = await launchNomiApp({
  name: 'checkmark-honesty',
  env: { NOMI_TEST_NETWORK_GUARD: '1' },
  tempRoot,
  settingsDir,
  projectsDir,
  settleMs: 1400,
})

async function closeApp() {
  const child = app.process()
  await Promise.race([app.close().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 8000))])
  if (child && child.exitCode === null) child.kill('SIGKILL')
}

async function dismissIntro() {
  await win.evaluate(() => {
    for (const key of ['nomi:splash:v1', 'nomi:journey-tour:v1', 'nomi:canvas-gesture-hint:v1']) {
      localStorage.setItem(key, 'seen')
    }
  })
}

async function openCreationWorkspace() {
  const card = win.locator('[data-project-card]', { hasText: project.name }).first()
  await card.waitFor({ state: 'visible', timeout: 6000 })
  await card.hover()
  const continueButton = card.getByText('继续创作', { exact: false }).first()
  if ((await continueButton.count()) > 0) await continueButton.click()
  else await card.dblclick()
  const creationTab = win.getByRole('button', { name: '创作', exact: true })
  await clickOrFail(creationTab, '顶栏「创作」步骤器', { timeout: 8000 })
  await win.getByLabel('创作区', { exact: true }).waitFor({ state: 'visible', timeout: 8000 })
}

try {
  await dismissIntro()
  // F6 先证明真是本机解不开的凭据，不能让空库或停用的模型蒙混过关。
  const locked = await win.evaluate(async (key) => {
    const catalog = window.nomiDesktop.modelCatalog
    const vendor = (await catalog.listVendors()).find((row) => row.key === key)
    const models = await catalog.listModels({ vendorKey: key, kind: 'text' })
    const text = models.find((row) => row.modelKey === 'locked-text-4')
    return { saved: vendor?.credentialMaterialSaved, usable: vendor?.hasApiKey, enabled: text?.enabled }
  }, vendorKey)
  expect(locked, 'F6 密文仍在、凭据不可用、文本模型已启用').toEqual({ saved: true, usable: false, enabled: true })
  const banner = win.locator('[data-model-banner="true"]')
  await expectVisible(banner, 'F6 已有项目且凭据不可用时要提示连接')
  await expect(banner).toContainText(uiText('zh-CN', 'library.textModelMissing'))
  await expect(banner.locator('button')).toHaveText(uiText('zh-CN', 'library.connectTextModel'))
  await screenshotSettled(win, { path: path.join(shotsDir, '01-locked-library.png') })

  await openCreationWorkspace()
  await ensureAgentPanelOpen(win)
  const panel = win.locator(CREATION_PANEL)
  const pointer = panel.locator('[data-agent-pointer="apimart"]')
  await expectVisible(pointer, 'F6 创作区也提示接入')
  await expect(pointer.locator('[data-agent-pointer-action="apimart"]')).toHaveText(
    uiText('zh-CN', 'onboardingProviders.entries.agentPointerTitle'),
  )

  // F5 接入提示在发送前就有。发送后必须另有本次用户气泡，且仍给出中文引导。
  const request = '请把当前文稿拆成分镜表。'
  await sendCreation(win, request)
  const bubble = panel.locator(USER_BUBBLE)
  await expectVisible(bubble, 'F5 保留待发送的用户请求')
  await expect(bubble).toHaveText(request)
  await expectVisible(pointer, 'F5 发送后仍能找到接入说明')
  await expect(pointer).toContainText(uiText('zh-CN', 'onboardingProviders.entries.agentPointerBody'))
  expect(await panel.innerText(), 'F5 不能把英文报错直接甩给用户').not.toMatch(/No local text model|Open model settings/i)
  await screenshotSettled(win, { path: path.join(shotsDir, '02-storyboard-request-kept.png') })
  console.log('✅ F6+F5 通过：凭据不可用时提示接入，保留拆镜头请求，未泄漏英文报错。')
  await closeApp()
} catch (error) {
  console.error(error)
  await win.screenshot({ path: path.join(shotsDir, 'failure.png') }).catch(() => {})
  await closeApp()
  process.exit(1)
}
