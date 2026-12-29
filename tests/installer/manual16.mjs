// Static review fragment for a separate, manually approved, disposable Windows job.
// No entry point. No installer invocation. No synthetic updater events or IPC.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { UI_LOCALES, uiTextPattern, uiTextWith } from '../ux/full-walk/invariants.mjs'

// Read the same keys as the two installed desktop versions. Only the size varies.
const update = { version: '0.25.2' }
const label = (key, values = {}, suffix = '') => new RegExp('^(?:' + UI_LOCALES
  .map(locale => uiTextPattern(uiTextWith(locale, key, values) + suffix)).join('|') + ')$')
const downloadName = new RegExp('^(?:' + UI_LOCALES.flatMap((locale, i) => {
  const action = uiTextWith(locale, 'updateReminder.dialog.download')
  const sized = uiTextWith(locale, 'updateReminder.dialog.withSize', { action, size: '{{size' + i + '}}' })
  return [uiTextPattern(action), uiTextPattern(sized)]
}).join('|') + ')$')

export function requireHosted(env = process.env) {
  assert.equal(process.platform, 'win32')
  assert.equal(process.arch, 'x64')
  for (const [name, value] of Object.entries({
    GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'workflow_dispatch',
    RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Windows', RUNNER_ARCH: 'X64',
    GITHUB_REPOSITORY: 'aqm857886159/Nomi', GITHUB_RUN_ATTEMPT: '1'
  })) assert.equal(env[name] === value, true, 'Unexpected hosted context: ' + name)
  assert.ok(!env.GITHUB_TOKEN && !env.GH_TOKEN && !env.NODE_OPTIONS)
  assert.ok(path.isAbsolute(env.RUNNER_TEMP))
}

export const sha256 = async file => {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}
const same = (a, b) => path.relative(a, b) === ''
const underTemp = p => {
  const r = path.relative(process.env.RUNNER_TEMP, p)
  return r !== '' && !path.isAbsolute(r) && r.split(path.sep)[0] !== '..'
}

// Caller MUST verify fresh HKCU install, unoccupied runner, non-reparse roots,
// signed-off release hash, pristine updater cache and active native observer first.
// pendingDir is independently resolved from the REAL installed app-update.yml,
// not derived from a path sent by a renderer or from the receipt under review.
export async function requestUpdateOnce({ session, installedExe, pendingDir, publisherConfigured, publishedSha256, out }) {
  requireHosted()
  const { app, win, settingsDir } = session
  for (const p of [out, installedExe, settingsDir, pendingDir]) assert.ok(path.isAbsolute(p))
  assert.ok([out, installedExe, settingsDir].every(underTemp))
  assert.equal(path.basename(pendingDir), 'pending')
  assert.match(publishedSha256, /^[a-f0-9]{64}$/)
  assert.notEqual(publishedSha256, 'a0b517070cbcc684ea574aec674d41c2a85717fd8e7481574e67d1842c58a683')
  await fs.mkdir(out) // fail on reuse
  const ledger = path.join(out, 'stages.jsonl')
  const record = (stage, extra = {}) => fs.appendFile(ledger,
    JSON.stringify({ time: new Date().toISOString(), stage, ...extra }) + '\n')
  const shot = async name => win.screenshot({ path: path.join(out, name + '.png'), timeout: 7000 })
  const issued = new Set()
  let stage = 'old-process'
  async function once(name, target) {
    stage = name
    assert.ok(!issued.has(name))
    await target.waitFor({ state: 'visible', timeout: 20000 })
    const element = await target.elementHandle({ timeout: 5000 })
    assert.ok(element && await element.isEnabled())
    issued.add(name)
    await record(name + '-intent')
    // Use one fixed element. After detachment, never reacquire or click again.
    await element.click({ timeout: 15000, noWaitAfter: true })
    await record(name + '-returned')
  }
  try {
    const old = await app.evaluate(({ app }) => ({
      pid: process.pid, version: app.getVersion(), packaged: app.isPackaged,
      name: app.getName(), exe: process.execPath, settings: process.env.NOMI_SETTINGS_DIR,
      e2e: process.env.NOMI_E2E === '1'
    }))
    assert.ok(old.packaged && old.e2e && old.name.trim().toLowerCase() === 'nomi')
    assert.ok(old.version === '0.25.1' && same(old.exe, installedExe) && same(old.settings, settingsDir))
    assert.equal(await sha256(installedExe), '9a17d1097ea7e68e599341a0b2fbb66575d71ba9b64b8d42cb813098b4154404')
    assert.equal(await sha256(path.join(path.dirname(installedExe), 'resources', 'app.asar')),
      '1ae5a3747cc48ae44188e9fff26a2c97e707ca2679b4b97bbc2d96631aa025ed')
    await record(stage, { pid: old.pid, version: old.version, publisherConfigured })
    await once('settings', win.locator('[data-shell-settings]:visible'))
    const settings = win.locator('[data-settings-dialog]:visible')
    const tab = settings.locator('[data-settings-tab-id="about"]')
    if (await tab.getAttribute('aria-current', { timeout: 12000 }) !== 'page') await once('about', tab)
    const about = settings.locator('[data-board="settings.about.unified"]')
    const button = (loc, name) => loc.getByRole('button', { name })
    stage = 'old-about'
    await about.getByText(label('about.currentVersion', { version: '0.25.1' }, ' · Windows · x64')).waitFor({ timeout: 20000 })
    await shot('01-about')
    await once('check', button(about, label('about.checkUpdate')))
    stage = 'offer'
    const offered = about.getByText(label('updateReminder.badge.available', update))
    const checkFailed = button(about, label('common.retry'))
    const current = about.getByText(label('about.upToDate'))
    await offered.or(checkFailed).or(current).first().waitFor({ timeout: 120000 })
    if (!await offered.isVisible()) {
      stage = await current.isVisible() ? 'already-current' : 'check-failed'
      throw Error(stage)
    }
    await shot('02-offer')
    await once('view', button(about, label('updateReminder.about.view')))
    stage = 'available'
    const available = win.getByRole('dialog', { name: label('updateReminder.dialog.availableTitle', update) })
    await available.waitFor({ timeout: 20000 })
    await shot('03-confirm')
    await once('download', button(available, downloadName))
    stage = 'download-result'
    const ready = win.getByRole('dialog', { name: label('updateReminder.dialog.readyTitle', update) })
    const failed = win.locator('[data-update-failure]:visible')
    await ready.or(failed).first().waitFor({ timeout: 900000 })
    if (await failed.isVisible() || await win.locator('[data-update-running]:visible').count()) {
      stage = await failed.isVisible() ? 'download-failed' : 'restart-blocked'
      throw Error(stage)
    }
    await shot('04-ready')
    stage = 'reminder-receipt'
    const readReceipt = async () => JSON.parse(await fs.readFile(
      path.join(settingsDir, 'update-reminder.json'), 'utf8'))
    const { pendingInstall: item, lastRunVersion } = await readReceipt()
    assert.ok(lastRunVersion === '0.25.1' && item?.version === '0.25.2')
    stage = 'payload-path'
    const file = path.join(pendingDir, 'Nomi-win-x64.exe')
    assert.ok(path.isAbsolute(item.file) && same(item.file, file))
    assert.ok((await fs.lstat(file)).isFile() && same(await fs.realpath(file), file))
    stage = 'payload-hash'
    const hash = await sha256(file)
    assert.equal(hash, publishedSha256)
    await record('payload-verified', { sha256: hash, version: item.version })
    await once('restart', button(ready, label('updateReminder.dialog.restart', update)))
    return { oldPid: old.pid, state: 'restart-request-only' }
  } catch {
    const reentryUnsafe = issued.has('download')
    await record('stop', { at: stage, reentryUnsafe, restartIntent: issued.has('restart') })
    if (stage !== 'old-process' && !win.isClosed()) await shot('stop').catch(() => {})
    throw Error('Update probe stopped at ' + stage + '. Inspect native evidence. Do not click again.')
  }
  // Intentionally no close, fallback install, auto retry, global keypress or cleanup.
  // A successful click is NOT an installation or relaunch verdict.
}
