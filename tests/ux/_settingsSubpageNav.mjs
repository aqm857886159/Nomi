import { require as requireTs } from 'tsx/cjs/api'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { expect } from './_assert.mjs'
import { PANEL_TEXT } from './_comfyImportPanel.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import { openModelSettings } from './_shell.mjs'

export async function openOtherWays(win) {
  await win.locator('[data-model-home-action="other-ways"]').click()
  const page = win.locator('[data-model-settings-page="otherWays"]')
  await expect(page).toBeVisible()
  return page
}

export async function openBuiltinPlatforms(win) {
  const ways = await openOtherWays(win)
  await ways.locator('[data-model-home-action="more-builtin"]').click()
  const page = win.locator('[data-model-settings-page="moreBuiltin"]')
  await expect(page).toBeVisible()
  return page
}

export async function openLocalConnection(win, vendorKey) {
  const ways = await openOtherWays(win)
  await ways.locator(`[data-local-connection="${vendorKey}"]`).click()
  const page = win.locator(`[data-model-settings-vendor="${vendorKey}"]`)
  await expect(page).toBeVisible()
  return page
}

// 同一份本机目录夹具经两条不同的工作流断言使用。
export async function openComfyImportPanel({ name, baseUrl, locale = 'zh-CN' }) {
  const { buildWorld } = requireTs('../world/index.ts', import.meta.url)
  const world = buildWorld({
    rootDir: makeTempDir(`nomi-${name}-`),
    projects: [],
    catalog: { vendors: [{ key: 'comfyui-local', name: '本地 ComfyUI', enabled: false, authType: 'none', baseUrlHint: baseUrl }] },
  })
  const launched = await launchNomiApp({
    name, world,
    initialLocalStorage: {
      'nomi:locale:v1': locale,
      'nomi:journey-tour:v1': 'seen',
      'nomi:splash:v1': 'seen',
      'nomi:canvas-gesture-hint:v1': 'seen',
      'nomi-onboarding-checklist:v1': 'seen',
    },
  })
  try {
    const { app, win } = launched
    const text = PANEL_TEXT[locale]
    await openModelSettings(win)
    const page = await openLocalConnection(win, 'comfyui-local')
    await page.getByRole('button', { name: text.importCustom, exact: true }).click()
    const textarea = page.getByRole('textbox', { name: text.pasteArea, exact: true })
    await expect(textarea).toBeVisible()
    return { app, win, settingsDir: world.settingsDir, text, textarea }
  } catch (error) {
    await launched.close()
    throw error
  }
}
