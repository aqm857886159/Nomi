// Free Electron walkthrough. Run after pnpm build, or pass --packaged <app bundle/executable>.
// Keep a warmed canvas picker mounted while the main process commits a model and then enables another by key.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { buildWorld } from './_world.mjs'
import { expect, expectAbsent, proveProbe, screenshotSettled } from './_assert.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import { packagedMcpRuntime } from './_packagedMcpRuntime.mjs'
import { FEATURES } from './verifyFeatures.mjs'
import { nodeModelTrigger, openNodeModelMenu } from './_shell.mjs'

const { values: { packaged } } = parseArgs({ options: { packaged: { type: 'string' } } })
const local = 'walk-local'
const keyed = 'walk-keyed'
const newLabel = 'R256 Connected Video'
const lockedLabel = 'R256 Credential Video'
const world = buildWorld({ catalog: {
  vendors: [
    { key: local, authType: 'none', enabled: true },
    { key: keyed, baseUrlHint: 'https://relay.example.test', authType: 'bearer', enabled: true },
  ],
  models: [
    ...Array.from({ length: 21 }, (_, i) => ({ vendorKey: local, modelKey: `walk-video-${i + 1}`, labelZh: `Walk Video ${i + 1}`, kind: 'video', enabled: true, selectable: true })),
    { vendorKey: keyed, modelKey: 'walk-credential-video', labelZh: lockedLabel, kind: 'video', enabled: true, selectable: true },
  ],
} })

let gui
try {
  gui = await launchNomiApp({
    world, name: 'model-catalog-live-refresh', syntheticCredentialStorage: true,
    ...(packaged ? { executablePath: packagedMcpRuntime(packaged).executablePath } : {}),
    initialLocalStorage: {
      'nomi:locale:v1': 'zh-CN', 'nomi:splash:v1': 'seen',
      'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen',
    },
  })
  const { app, win } = gui
  await FEATURES['model-menu'].goto({ win: () => win, args: ['video'] })
  const options = win.locator('[data-nomi-select-dropdown]:visible').getByRole('option')
  const concrete = options.filter({ hasNotText: /^(?:自动|Auto)\s*·/ })
  const control = concrete.filter({ hasText: 'Walk Video' })
  await expect(control).toHaveCount(21)
  const menuProof = await proveProbe(control, '视频模型菜单具体选项可见')
  await expectAbsent(concrete.filter({ hasText: newLabel }), { provenBy: menuProof, message: '提交新模型前尚未出现 R256 Connected Video' })
  await expectAbsent(concrete.filter({ hasText: lockedLabel }), { provenBy: menuProof, message: '存 key 前尚未出现 R256 Credential Video' })
  const before = await options.count()
  const documentStart = await win.evaluate(() => performance.timeOrigin)
  async function capture(name) {
    const dir = process.env.NOMI_WALK_EVIDENCE_DIR
    if (!dir) return
    fs.mkdirSync(dir, { recursive: true })
    await screenshotSettled(win, { path: path.join(dir, `${name}.png`) })
  }
  await capture('before')
  await nodeModelTrigger(win).click()

  await app.evaluate(({ app }, { vendorKey, label }) => {
    const store = process.mainModule.require(app.getAppPath() + '/dist-electron/catalog/catalogStore.js')
    store.mutateCatalog((tx, state) => {
      const modelKey = 'walk-live-video'
      const route = state.mappings.find((row) => row.vendorKey === vendorKey && row.taskKind === 'text_to_video')
      if (!route) throw new Error('Baseline video mapping missing')
      tx.upsertModel({ vendorKey, modelKey, labelZh: label, kind: 'video', enabled: true })
      tx.upsertMapping({ ...route, modelKey, id: 'walk-live-video-route' })
    })
  }, { vendorKey: local, label: newLabel })
  await openNodeModelMenu(win)
  await expect(concrete.filter({ hasText: newLabel })).toBeVisible()
  await expect(options).toHaveCount(before + 1)
  await capture('after-commit')
  await nodeModelTrigger(win).click()

  const saved = await app.evaluate(async ({ app }, vendorKey) => {
    const { dispatchModelOnboarding } = process.mainModule.require(app.getAppPath() + '/dist-electron/capabilityCore/modelOnboarding/dispatch.js')
    return (await dispatchModelOnboarding('model.onboarding.setup', { action: 'set_key', vendorKey, apiKey: 'synthetic-walk-key' }, { owner: 'codex' })).ok
  }, keyed)
  assert.equal(saved, true)
  await openNodeModelMenu(win)
  await expect(concrete.filter({ hasText: lockedLabel })).toBeVisible()
  await expect(options).toHaveCount(before + 2)
  assert.equal(await win.evaluate(() => performance.timeOrigin), documentStart, 'renderer document reloaded')
  await capture('after-key')
  console.log(`Same video menu: ${before} → ${before + 1} after commit → ${before + 2} after set_key`)
} finally {
  try { await gui?.close() } finally { world.cleanup() }
}
