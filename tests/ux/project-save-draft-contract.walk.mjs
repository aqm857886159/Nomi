// Editable drafts through real UI → autosave → disk → app restart. No model/key/provider is used.
// Run under the gates lock; local handoffs set NOMI_SAVE_DRAFT_OUT to their own artifact directory.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
import { leaveProjectIfOpen } from './_shell.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { expect, expectAbsent, proveProbe } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'

const out = process.env.NOMI_SAVE_DRAFT_OUT ?? path.join(repoRoot, 'tests/ux/shots/project-save-draft-contract', String(Date.now()))
assert.ok(out && path.isAbsolute(out), 'NOMI_SAVE_DRAFT_OUT must be an absolute isolated artifact directory')
fs.mkdirSync(out, { recursive: true })
async function launchConditions() {
  if (process.platform !== 'darwin') return
  await expect.poll(() => {
    const front = execFileSync('lsappinfo', ['front'], { encoding: 'utf8' }).trim()
    const info = execFileSync('lsappinfo', ['info', front], { encoding: 'utf8' })
    const load5 = os.loadavg()[1]
    fs.appendFileSync(path.join(out, 'launch-conditions.jsonl'), JSON.stringify({ at: new Date().toISOString(), front, app: info.split('\n')[0], load5 }) + '\n')
    return !/Claude/i.test(info) && load5 < 10
  }, { message: 'App start requires a non-Claude frontmost app and five-minute load below 10', timeout: stationTimeout({ operations: 4 }) }).toBe(true)
}
const ID = 'draft-save-walk', DOC = 'draft-doc', DESIGN = 'draft-design'
const observations = []
for (const locale of ['zh-CN', 'en']) {
  const root = path.join(out, locale)
  fs.mkdirSync(root, { recursive: true })
  const busyMarker = path.join(root, 'busy-arm')
  const hook = path.join(root, 'busy-fixture.cjs')
  fs.writeFileSync(hook, `const fs = require('node:fs'); const mod = require('node:module'); const marker = ${JSON.stringify(busyMarker)};
function maybeBusyError(to) {
  if (!String(to).replaceAll('\\\\', '/').endsWith('/.nomi/project.json') || !fs.existsSync(marker)) return null;
  const left = Number(fs.readFileSync(marker, 'utf8'));
  if (!(left > 0)) return null;
  fs.writeFileSync(marker, String(left - 1));
  return Object.assign(new Error('isolated busy fixture'), { code: 'EBUSY', errno: -16, syscall: 'rename' });
}
const origRenameSync = fs.renameSync;
fs.renameSync = function(from, to) {
  const err = maybeBusyError(to);
  if (err) throw err;
  return origRenameSync.apply(this, arguments);
};
const origRename = fs.rename;
fs.rename = function(from, to, ...rest) {
  const err = maybeBusyError(to);
  const cb = typeof rest[rest.length - 1] === 'function' ? rest[rest.length - 1] : null;
  if (err) { if (cb) { process.nextTick(() => cb(err)); return; } throw err; }
  return origRename.apply(this, arguments);
};
const origPromisesRename = fs.promises.rename;
fs.promises.rename = async function(from, to) {
  const err = maybeBusyError(to);
  if (err) throw err;
  return origPromisesRename.apply(this, arguments);
};
mod.syncBuiltinESMExports?.();
// mainWindowInteractions skips this production owner in E2E mode. Restore the real owner for this close/save journey.
if (process.env.NOMI_E2E !== '1') throw new Error('isolated E2E close fixture required');
const { app } = require('electron');
const { installWindowCloseConfirmation } = require(${JSON.stringify(path.join(repoRoot, 'dist-electron/windowCloseConfirmation.js'))});
app.once('browser-window-created', (_event, window) => installWindowCloseConfirmation(window));\n`)
  const options = { name: `project-save-draft-${locale}`, userDataDir: path.join(root, 'user-data'), settingsDir: path.join(root, 'settings'), projectsDir: path.join(root, 'projects'), mainRequire: [path.join(repoRoot, 'scripts/walkthrough-network-guard.cjs'), hook],
    initialLocalStorage: { 'nomi:locale:v1': locale, 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen', __nomiE2E: '1' },
    env: { NOMI_TEST_NETWORK_GUARD: '1', NOMI_WALK_NET_LOG: path.join(root, 'network.jsonl') },
  }
  const text = key => uiText(locale, key)
  let current
  let manifest
  const read = () => JSON.parse(fs.readFileSync(manifest, 'utf8'))
  const savedPlan = () => read().payload.storyboardDesignsByDocumentId[DOC][0].plan
  let launchNumber = 0
  const start = async () => { await launchConditions(); current = await launchNomiApp({ ...options, tempRoot: path.join(root, `launcher-${++launchNumber}`) }); return current.win }
  const open = async () => {
    const win = current.win
    await leaveProjectIfOpen(win)
    const card = win.locator(`[data-project-card][data-project-id="${ID}"]`)
    await card.getByRole('button', { name: text('library.continueCreating'), exact: true }).click()
    await expect.poll(() => win.evaluate(id => new URLSearchParams(location.hash.split('?')[1] || '').get('projectId') === id, ID)).toBe(true)
    await openStoryboardEditor(win, DESIGN, 'editable draft persistence')
    await expect(win.locator('[data-storyboard-editor="true"]')).toBeVisible()
    const anchors = win.locator('[data-storyboard-anchors-toggle]')
    if (await anchors.count() > 0) {
      if (await anchors.getAttribute('aria-expanded') === 'false') await anchors.click()
      await expect(anchors).toHaveAttribute('aria-expanded', 'true')
    }
    return win
  }
  const snapshot = async name => { await current.win.screenshot({ path: path.join(root, `${name}.png`) }) }
  const closeNormally = async () => {
    const child = current.app.process()
    // Drive the actual quit → renderer confirmation → save receipt → process exit path.
    await Promise.all([
      current.app.waitForEvent('close', { timeout: stationTimeout() }),
      (async () => {
        await current.app.evaluate(({ app }) => { setImmediate(() => app.quit()) })
        await current.win.locator('[data-confirm-dialog-confirm]').click({ timeout: stationTimeout() })
      })(),
    ])
    assert.equal(child.signalCode, null, 'normal close must not use the launcher kill fallback')
    assert.equal(child.exitCode, 0)
    await current.close(); current = null
  }

  try {
    let win = await start()
    const record = await win.evaluate(({ ID, DOC, DESIGN }) => window.nomiDesktop.projects.create({
      id: ID, name: 'Draft save contract', version: 1, createdAt: 1, updatedAt: 1,
      payload: { workbenchDocuments: [{ id: DOC, version: 1, title: 'Draft', updatedAt: 1, contentJson: { type: 'doc', content: [] } }], activeDocumentId: DOC,
        timeline: null, generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] },
        storyboardDesignsByDocumentId: { [DOC]: [{ id: DESIGN, documentId: DOC, title: 'Draft', plan: { title: 'Draft', anchors: [], aspectRatio: '16:9', shots: [{ index: 1, durationSec: 5, shotKind: 'video', prompt: 'Draft shot', anchorIds: [] }] }, committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 }] },
      },
    }), { ID, DOC, DESIGN })
    const diskRoot = await win.evaluate(id => window.nomiDesktop.projects.read(id).lastKnownRootPath, record.id)
    manifest = path.join(diskRoot, '.nomi', 'project.json')
    assert.ok(path.resolve(manifest).startsWith(path.resolve(root) + path.sep), 'all writes stay inside the isolated profile')
    await win.reload()
    await open()
    await snapshot('00-existing-editor')
    await win.locator('[data-storyboard-anchors]').getByRole('button', { name: text('storyboardEditor.addAnchor'), exact: true }).click()
    await expect.poll(() => savedPlan().anchors.length, { timeout: stationTimeout() }).toBe(1)
    const name = win.getByRole('textbox', { name: text('storyboardEditor.anchor.nameAria'), exact: true })
    await expect(name).toHaveValue('')
    await expect(name).toHaveClass(/border-workbench-danger/)
    observations.push({ locale, phase: 'unnamed-autosave', alertCount: await win.getByRole('alert').count() })
    await snapshot('01-unnamed-autosaved')
    await name.fill('Named draft')
    await expect.poll(() => savedPlan().anchors[0].name).toBe('Named draft')
    await name.fill('')
    await expect.poll(() => savedPlan().anchors[0].name).toBe('')
    const aspect = win.locator('[data-storyboard-aspect-default]')
    await aspect.getByRole('button').click()
    await win.getByRole('option', { name: '16:9', exact: true }).click()
    await aspect.getByRole('button').click()
    await win.getByRole('option', { name: text('storyboardEditor.aspectScope.modelDefault'), exact: true }).click()
    await expect.poll(() => savedPlan().aspectRatio).toBe('')
    await snapshot('02-default-aspect-saved')
    // Observe batch availability without starting an unrelated shot batch.
    const batch = win.locator('[data-storyboard-batch]')
    observations.push({ locale, batchDisabled: await batch.isDisabled(), singleAnchorPolicy: 'unchanged; outside this repair' })
    await expect(name).toHaveClass(/border-workbench-danger/)
    const anchorRow = win.locator('[data-storyboard-anchor-row]').first()
    const anchorGenerate = anchorRow.locator('[data-storyboard-generate-state]').first()
    const anchorConnect = anchorRow.locator('[data-composer-connect="true"]').first()
    let confirmationOpened = false
    if (await anchorGenerate.count() > 0) {
      await anchorGenerate.click()
      // Single-card admission is outside this repair: cancel an existing spend confirmation, never approve it.
      const confirmation = win.locator('[data-spend-confirm-dialog]')
      await expect(win.locator('[data-spend-confirm-dialog], [data-anchor-face="failed"], [data-storyboard-action-feedback]').first()).toBeVisible({ timeout: stationTimeout() })
      confirmationOpened = await confirmation.isVisible()
      if (confirmationOpened) {
        const proof = await proveProbe(confirmation, 'single-card confirmation opened after the real click')
        await confirmation.locator('[data-spend-confirm-action="cancel"]').click()
        await expectAbsent(confirmation, { provenBy: proof, message: 'single-card confirmation was cancelled without generation' })
      }
    } else {
      await expect(anchorConnect).toBeVisible({ timeout: stationTimeout() })
      await expect(anchorConnect).toHaveAttribute('data-bar-segment', 'generate')
    }
    await expect(name).toHaveClass(/border-workbench-danger/)
    await expect(win.locator('[data-storyboard-editor] footer')).toContainText(text('storyboardEditor.issue.anchorNoName'))
    observations.push({ locale, emptyNameGenerationClick: await anchorGenerate.count() > 0, admissionMissing: await anchorConnect.isVisible().catch(() => false), nameHintVisible: true, confirmationOpened, generationAdmission: 'unverified: no configured model; unchanged policy' })
    await snapshot('03-generation-name-required')
    // Graceful full application close and reopening the same isolated profile.
    await closeNormally()
    win = await start(); await open()
    await expect(win.getByRole('textbox', { name: text('storyboardEditor.anchor.nameAria'), exact: true })).toHaveValue('')
    await expect(win.locator('[data-storyboard-aspect-default]')).toHaveAttribute('data-storyboard-aspect-default', 'model-default')
    await snapshot('04-graceful-reopen')
    // Save another real edit, then force only this run's own process after the required two-second wait.
    await win.getByRole('textbox', { name: text('storyboardEditor.anchor.descriptionAria'), exact: true }).fill('Draft survives restart')
    await expect.poll(() => savedPlan().anchors[0].description).toBe('Draft survives restart')
    const pause = win.waitForEvent('close')
    // Fixed two seconds is the contract's durability probe, not a UI readiness wait.
    await new Promise(resolve => setTimeout(resolve, 2000))
    current.app.process().kill('SIGKILL')
    await pause
    await current.close(); current = null
    win = await start(); await open()
    await expect(win.getByRole('textbox', { name: text('storyboardEditor.anchor.descriptionAria'), exact: true })).toHaveValue('Draft survives restart')
    await snapshot('05-forced-restart')
    fs.writeFileSync(busyMarker, '100')
    await win.getByRole('textbox', { name: text('storyboardEditor.anchor.descriptionAria'), exact: true }).fill('Busy save remains in window')
    await expect(win.getByRole('alert')).toHaveText(text('studio.projectSaveInUse'), { timeout: stationTimeout() })
    await snapshot('06-ebusy-reason')
    const alertProof = await proveProbe(win.getByRole('alert'), 'typed EBUSY save failure is visible')
    if (fs.existsSync(busyMarker)) fs.unlinkSync(busyMarker)
    await closeNormally()
    win = await start(); await open()
    await expectAbsent(win.getByRole('alert'), { provenBy: alertProof, message: 'draft saves and reopens without a save warning' })
    await snapshot('07-no-save-warning')
    await closeNormally()
    observations.push({ locale, savedUnnamed: true, defaultAspect: true, gracefulReopen: true, forcedReopen: true, busyMessage: text('studio.projectSaveInUse') })
  } catch (error) {
    if (current) await snapshot('failure').catch(() => undefined)
    throw error
  } finally {
    if (fs.existsSync(busyMarker)) fs.unlinkSync(busyMarker)
    if (current) await current.close()
    fs.writeFileSync(path.join(out, 'observations.json'), JSON.stringify(observations, null, 2))
  }
}
console.log('PASS project-save-draft-contract zh-CN/en: editable draft saves, restarts and EBUSY wording')
