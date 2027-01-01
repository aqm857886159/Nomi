// One manual run on a disposable hosted Windows desktop. Never install into a contributor's Windows account.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { _electron } from 'playwright'
import { backToLibrary, createBlankProject, newProjectEntry, switchWorkspace } from '../ux/_shell.mjs'
import { scenarioContext, sha256File } from './windows-installer-scenarios.mjs'
import { DEFAULT_PROJECTS_FOLDER } from './scenarios.mjs'
import { recordRequests, installerRoute } from './in-app-update.mjs'
import { powershell } from './powershell.mjs'
import { verifyReopened } from './verify-reopened.mjs'

const { env } = process
assert.equal(process.platform, 'win32')
assert.equal(env.GITHUB_ACTIONS, 'true')
assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted')
assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch')
assert.equal(env.GITHUB_REPOSITORY.toLowerCase(), 'aqm857886159/nomi')
assert.equal(env.NOMI_E2E, undefined)
const oldVersion = '0.25.2'
const latestVersion = '0.26.0'
const work = path.join(env.RUNNER_TEMP, 'installed-upgrade')
const outputDir = path.join(work, 'evidence')
const dir = path.join(work, 'Nomi')
const executablePath = path.join(dir, 'Nomi.exe')
const oldExe = path.join(env.RUNNER_TEMP, 'Nomi-win-x64.exe')
const updaterCache = path.join(env.LOCALAPPDATA, 'nomi-updater')
const profile = path.join(env.APPDATA, 'Nomi')
const documents = powershell("[Environment]::GetFolderPath('MyDocuments')")
assert.ok(path.isAbsolute(documents))
const projects = path.join(documents, DEFAULT_PROJECTS_FOLDER)
for (const target of [profile, updaterCache, projects, work, path.join(env.LOCALAPPDATA, 'Programs', 'Nomi')]) {
  assert.ok(!fs.existsSync(target), 'The runner must have no Nomi profile, projects or installation')
}
assert.equal(sha256File(oldExe), 'eb9b440df91b8c0ca96b6c923943c6a3f920aee545df4d67bc3ab263d005fbf4')
fs.mkdirSync(outputDir, { recursive: true })
const state = {
  documents, oldVersion, latestVersion, oldExe, updaterCache, profile, work, cleanups: [], runCounter: 0,
  current: { runs: [], card: 'published' }, manifest: { productFilename: 'Nomi', version: latestVersion },
}
const t = scenarioContext(state, work, undefined)
assert.equal(t.registrationSnapshot().length, 0)
const result = { oldVersion, latestVersion }
const checkpoint = (step) => {
  result.step = step
  fs.writeFileSync(path.join(outputDir, 'report.json'), JSON.stringify(result, null, 2))
  console.log('published upgrade', step)
}
let app, win, requests
const shot = async (name) => win.screenshot({ path: path.join(outputDir, name + '.png'), animations: 'disabled' })
function readProject(file) {
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  const payload = saved.payload ?? saved
  const clip = payload.timeline?.tracks?.find((track) => track.type === 'video')?.clips?.[0]
  if (!clip) return null
  return { id: saved.id ?? saved.projectId ?? payload.id ?? new URL(clip.url).pathname.split('/')[1],
    clip: clip.id, frames: clip.endFrame - clip.startFrame, url: clip.url }
}
async function savedProject() {
  const limit = Date.now() + 45_000
  while (Date.now() < limit) {
    for (const item of fs.readdirSync(projects, { withFileTypes: true })) {
      if (!item.isDirectory()) continue
      const root = path.join(projects, item.name)
      const file = path.join(root, '.nomi', 'project.json')
      if (!fs.existsSync(file)) continue
      const original = readProject(file)
      if (original) return { root, file, original }
    }
    await delay(300)
  }
  throw new Error('Old project did not save the imported clip')
}

try {
  checkpoint('installing')
  await t.installOld(dir)
  const archive = path.join(dir, 'resources', 'app.asar')
  assert.equal(sha256File(archive), 'aff659a821b0ec39782b96763c9feb8f8a022c127ed38d14cb7234409f2190dd')
  await t.muteReports(dir)
  // The standard walkthrough launcher sets NOMI_E2E=1. The shipped updater explicitly disables auto discovery in that mode.
  app = await _electron.launch({ executablePath, timeout: 90_000 })
  requests = await recordRequests(app)
  win = await app.firstWindow({ timeout: 60_000 })
  const { userData, appData, name, ...runtime } = await app.evaluate(({ app }) => ({
    userData: app.getPath('userData'), appData: app.getPath('appData'), name: app.getName(),
    version: app.getVersion(), packaged: app.isPackaged, e2e: process.env.NOMI_E2E === '1',
  }))
  const actual = fs.realpathSync.native(userData)
  const expected = fs.realpathSync.native(path.join(appData, name))
  result.before = { ...runtime, name, dataFolder: path.basename(actual), normalProfile: path.relative(expected, actual) === '' }
  assert.equal(path.relative(fs.realpathSync.native(env.APPDATA), fs.realpathSync.native(appData)), '')
  assert.equal(name.toLowerCase(), 'nomi')
  assert.equal(result.before.normalProfile, true)
  assert.deepEqual(runtime, { version: oldVersion, packaged: true, e2e: false })
  await newProjectEntry(win).waitFor({ state: 'visible', timeout: 60_000 })
  await win.evaluate(() => { for (const key of ['nomi:journey-tour:v1', 'nomi:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen') })
  await createBlankProject(win)
  await switchWorkspace(win, 'preview')
  const fixture = path.resolve('public/fixtures/node-label-video.mp4')
  await win.locator('[data-editing-examples] input[type=file]').setInputFiles(fixture)
  await win.locator('[data-track-type="video"] .workbench-timeline-clip').first().waitFor({ state: 'visible' })
  const { root, file, original } = await savedProject()
  assert.ok(original.frames > 0 && original.id && original.clip)
  const digest = sha256File(fixture)
  const asset = fs.readdirSync(root, { recursive: true }).find((item) => item.endsWith('.mp4') && sha256File(path.join(root, item)) === digest)
  assert.ok(asset, 'Project must contain the imported video')
  result.oldProject = original
  const projectName = (await win.locator('[data-shell-project-name]').textContent()).trim()
  await shot('01-before')
  await backToLibrary(win)
  const card = win.locator('[data-project-card][data-project-id="' + original.id + '"]')
  await card.waitFor({ state: 'visible' })
  assert.ok((await card.innerText()).includes(projectName))
  assert.ok(projectName)
  result.name = projectName
  checkpoint('old project saved, waiting for automatic notification')
  const pill = win.locator('[data-update-badge]').first()
  await pill.waitFor({ state: 'visible', timeout: 150_000 })
  assert.equal(await pill.getAttribute('data-update-badge'), 'available')
  await shot('02-badge')
  await pill.click()
  const dialog = win.getByRole('dialog').filter({ hasText: /0\.26(?:\.0)?/ }).last()
  await dialog.waitFor({ state: 'visible' })
  await shot('03-before-download')
  checkpoint('update offered')
  await dialog.getByRole('button', { name: /立即更新|Update now/i }).click()
  await win.locator('[data-update-badge="downloaded"],[data-update-badge="error"]').first().waitFor({ state: 'attached', timeout: 420_000 })
  assert.equal(await pill.getAttribute('data-update-badge'), 'downloaded')
  const restart = win.getByRole('button', { name: /立即重启体验|Restart to try/i }).last()
  if (!await win.getByRole('dialog').last().isVisible()) await pill.click()
  await restart.waitFor({ state: 'visible' })
  await shot('04-before-restart')
  result.requests = await requests()
  result.route = installerRoute(result.requests, { installerName: 'Nomi-win-x64.exe', ownDomain: 'up' })
  const packages = fs.readdirSync(updaterCache, { recursive: true }).filter((item) => item.endsWith('.exe'))
  assert.ok(packages.some((item) => sha256File(path.join(updaterCache, item)) === '214a70ff96889ee58f8613f231f66ca2087876e5a996e44c2886d53ee73b39f5'), 'Download must match the published installer')
  checkpoint('download verified, restarting')
  await t.closeIntoUpdate({ app, dir }, 'published release via the update dialog', () => restart.click(), { reopens: true, assist: true })
  result.presses = state.current.runs.at(-1).presses.map((press) => press.pressed)
  t.expectRegistration('HKCU', dir)
  result.newArchive = sha256File(archive)
  assert.equal(result.newArchive, 'da0c13b16d092f9b733dd9e40fe7fdd3218d33e052cc41f308b3e1bffb1b71bb')
  result.reopened = true
  result.afterProject = readProject(file)
  assert.deepEqual(result.afterProject, original)
  assert.equal(sha256File(path.join(root, asset)), digest)
  result.mediaSha256 = digest
  checkpoint('automatic reopen and old project verified')
  await t.stopApp(dir)
  result.afterUI = await verifyReopened({ executablePath, projectName, projectId: original.id, projectFile: file, outputDir })
  checkpoint('post-update UI checked')
  assert.equal(result.afterUI.project.id, original.id)
  assert.equal(result.afterUI.price.status, 'verified', result.afterUI.price.reason)
} catch (error) {
  if (requests) result.requests = await requests().catch(() => result.requests)
  if (win && !win.isClosed()) await shot('error').catch(() => {})
  result.failure = String(error).slice(0, 800)
  checkpoint(result.step + ' (failed)')
  throw error
} finally {
  if (app) await t.stopApp(dir)
  for (const clean of state.cleanups.reverse()) await clean()
}
