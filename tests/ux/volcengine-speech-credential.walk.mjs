// Settings S-A v2 内置平台连接页；隔离资料，使用合成凭据，网络访问受隔离走查网闸保护。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchNomiApp } from './_launchApp.mjs'
import { expect, screenshotSettled } from './_assert.mjs'
import { openModelSettings } from './_shell.mjs'
import { uiText } from './full-walk/invariants.mjs'

const shots = process.env.NOMI_VOLC_SHOTS_DIR ?? fileURLToPath(new URL('./shots/volc-speech/', import.meta.url))
fs.mkdirSync(shots, { recursive: true })
for (const [locale, theme] of [['zh-CN', 'light'], ['en', 'dark']]) {
  const { win, close } = await launchNomiApp({
    name: 'volcengine-speech-credential',
    syntheticCredentialStorage: true,
    initialLocalStorage: {
      'nomi:locale:v1': locale,
      'nomi-color-scheme': theme,
      'nomi:splash:v1': 'seen',
      'nomi:journey-tour:v1': 'seen',
    },
  })
  const snap = (name) => screenshotSettled(win, { path: path.join(shots, `${name}.${locale}.${theme}.png`) })
  try {
    await openModelSettings(win)
    await win.locator('[data-model-home-action="other-ways"]').click()
    await win.locator('[data-model-home-action="more-builtin"]').click()
    const vendor = win.locator('[data-builtin-platform="volcengine-speech"]')
    await vendor.scrollIntoViewIfNeeded()
    await snap('01-platforms')
    await vendor.click()
    const page = win.locator('[data-key-only-vendor="volcengine-speech"]')
    await expect(page).toBeVisible()
    const appId = page.locator('input[aria-label*="App ID"]')
    const token = page.locator('input[aria-label*="Access Token"]')
    try {
      await expect(appId).toBeVisible()
      await expect(token).toBeVisible()
    } catch (error) {
      await snap('missing-fields')
      throw error
    }
    await token.scrollIntoViewIfNeeded()
    await expect(token).toHaveAttribute('type', 'password')
    await expect(win.locator('html')).toHaveAttribute('data-mantine-color-scheme', theme)
    await snap('02-fields')
    await appId.fill('1234567890')
    await page.getByRole('button', { name: uiText(locale, 'onboardingProviders.keyOnly.save'), exact: true }).click()
    await expect(token).toBeFocused()
    await expect(token).toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByText(uiText(locale, 'onboardingProviders.vendorCard.fillAllCredentials'), { exact: true })).toBeVisible()
    await snap('03-missing-token')
    await token.fill('fixture-access')
    await token.press('Enter')
    await expect(page.locator('[data-vendor-key-stored="yes"]')).toBeVisible()
    for (const field of [appId, token]) {
      await expect(field).toBeDisabled()
      await expect(field).toHaveAttribute('type', 'password')
      await expect(field).toHaveValue('••••••••')
    }
    const stored = await win.evaluate(async () =>
      (await window.nomiDesktop.modelCatalog.listVendors()).find(v => v.key === 'volcengine-speech')?.credentialMaterialSaved)
    expect(stored).toBe(true)
    await snap('04-saved')
    await page.getByRole('button', { name: uiText(locale, 'onboardingProviders.keyOnly.replaceKey'), exact: true }).click()
    await expect(appId).toHaveValue('')
    await expect(token).toHaveValue('')
    console.log(`${locale} ${theme}: fields, missing token, catalog readback, masking and replacement passed`)
  } finally {
    await close()
  }
}
