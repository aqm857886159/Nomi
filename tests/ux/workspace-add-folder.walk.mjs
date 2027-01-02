// 「选文件夹」加入老项目、撞副本与移位项目一点即开真窗口走查（中英双语）。
// 用法（先 pnpm run build）：
//   NOMI_WALK_LANG=zh node tests/ux/workspace-add-folder.walk.mjs
//   NOMI_WALK_LANG=en node tests/ux/workspace-add-folder.walk.mjs
// 可选：NOMI_WALK_OUT=/某个仓外目录 指定截图落点（默认 tests/ux/shots/workspace-add-folder/<zh|en>）。
//
// 四站（每站留图）：
//   1. 库里留着一个没升级的老项目（v0.18.0-robot-example），选一个正常文件夹加进来，能加；老项目文件夹逐字节没变。
//   2. 选纯根目录旧稿老项目（v0.24.1-storyboard v1 project.json，无 .nomi）本身，能加且加入零改写，点开后分镜/文稿内容都在。
//   3. 选同一工程的另一份副本（未升级老项目副本 + 已升级项目副本），均被拦且弹窗/提示写得出和哪一个撞、它在哪。
//   4. 正常项目挪了位置并有新版内容，先从库移出旧登记（不进回收站），选新位置点「仅加入」，回到项目库点卡片一下直接进工作台。
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { require as tsxRequire } from 'tsx/cjs/api'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { desktopT } from './_desktopStrings.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { clickOrFail, expect, expectAbsent, expectVisible, proveProbe, screenshotSettled } from './_assert.mjs'
import { backToLibrary, clickOpenFolder, newProjectEntry, switchWorkspace } from './_shell.mjs'
import { buildWorld } from './_world.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { seedFinishedJourneyProject } from './fixtures/journey-project-fixture.mjs'
import { copyOldUserData, resolveOldUserData } from '../world/oldUserData.mjs'

const { bindWorkspaceLocation } = tsxRequire('../../electron/workspace/workspaceRegistry.ts', import.meta.url)

const locale = process.env.NOMI_WALK_LANG === 'en' ? 'en' : 'zh-CN'
const tag = locale === 'en' ? 'en' : 'zh'
// 不放系统临时目录（Nomi 会按位置策略拒绝把系统临时目录当项目文件夹）。
const walkRoot = path.join(repoRoot, '.tmp', `nomi-workspace-add-folder-${tag}`)
const documentsDir = path.join(walkRoot, 'documents')
const diskDir = path.join(walkRoot, 'disk')
const shotsDir = process.env.NOMI_WALK_OUT
  ? path.resolve(process.env.NOMI_WALK_OUT)
  : path.join(repoRoot, 'tests/ux/shots/workspace-add-folder', tag)

fs.rmSync(walkRoot, { recursive: true, force: true })
if (!process.env.NOMI_WALK_OUT) fs.rmSync(shotsDir, { recursive: true, force: true })
for (const dir of [walkRoot, documentsDir, diskDir, shotsDir]) fs.mkdirSync(dir, { recursive: true })

const world = buildWorld({ rootDir: path.join(walkRoot, 'world'), builtinSeeds: false, projects: [] })

const OLD_A_ID = 'workspace-28b80026-eb11-4e70-bacc-7965fa2cee0a'
const OLD_A_NAME = '示例：修好一个小机器人'
const oldARoot = path.join(diskDir, 'old-a-robot')
copyOldUserData(
  path.join(resolveOldUserData('projects/v0.18.0-robot-example').dir, 'userData/Nomi Projects/robot-example'),
  oldARoot,
)
// 预置进库：一个从未点开升级过的外部老工程（无备份、无新版 UUID）。
bindWorkspaceLocation(world.settingsDir, {
  id: OLD_A_ID,
  name: OLD_A_NAME,
  rootPath: oldARoot,
  origin: { source: 'folder' },
})

// 正常项目（站 1 加入、站 4 移位重加一点即开）。
const goodSeed = seedFinishedJourneyProject({
  projectsDir: path.join(diskDir, 'work'),
  projectId: `add-folder-good-${tag}`,
  projectName: tag === 'en' ? 'Normal Film' : '正常工程',
})
const goodRoot = goodSeed.projectRoot
const goodMeta = path.join(goodRoot, '.nomi')
const goodRecord = JSON.parse(fs.readFileSync(path.join(goodMeta, 'project.json'), 'utf8'))
const goodUuid = crypto.randomUUID()
const goodBytes = JSON.stringify({ ...goodRecord, immutableProjectUuid: goodUuid, projectGeneration: 1 }, null, 2) + '\n'
for (const file of ['project.json', 'project.backup.json']) fs.writeFileSync(path.join(goodMeta, file), goodBytes)

// 站 2 用的纯根目录 v1 旧稿（取自真实 v0.24.1-storyboard 载荷，目录里没有 .nomi）。
const OLD_B_ID = `legacy-root-only-${tag}`
const OLD_B_NAME = tag === 'en' ? 'Old Bookshop Draft' : '老书店初剪'
const oldBRoot = path.join(diskDir, 'old-b-storyboard')
fs.mkdirSync(oldBRoot, { recursive: true })
const sampleManifestPath = path.join(resolveOldUserData('projects/v0.24.1-storyboard').dir, 'project/.nomi/project.json')
const samplePayload = JSON.parse(fs.readFileSync(sampleManifestPath, 'utf8')).payload
fs.writeFileSync(
  path.join(oldBRoot, 'project.json'),
  JSON.stringify({
    id: OLD_B_ID,
    name: OLD_B_NAME,
    version: 1,
    createdAt: 100,
    updatedAt: 200,
    savedAt: 300,
    revision: 2,
    payload: samplePayload,
  }, null, 2) + '\n',
)

const initialLocalStorage = {
  'nomi:locale:v1': locale,
  'nomi-color-scheme': 'light',
  'nomi:splash:v1': 'seen',
  'nomi:journey-tour:v1': 'seen',
  'nomi:canvas-gesture-hint:v1': 'seen',
  __nomiE2E: '1',
}

const failures = []
const shots = []
const check = (name, ok, detail = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`)
}

/** 逐文件计算大小和 SHA-256，证明老工程文件夹一个字节都没变。 */
function folderHashes(root) {
  const out = {}
  for (const rel of fs.readdirSync(root, { recursive: true }).map(String).sort()) {
    const full = path.join(root, rel)
    const stat = fs.lstatSync(full)
    if (stat.isFile()) {
      const buf = fs.readFileSync(full)
      out[rel] = { size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') }
    }
  }
  return out
}

const registry = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(world.settingsDir, 'recent-workspaces.json'), 'utf8'))
  } catch {
    return []
  }
}
const entryOf = (id) => registry().find((row) => row.id === id)
const card = (win, id) => win.locator(`[data-project-card][data-project-id="${id}"]`)
const projectIdInUrl = (win) => win.evaluate(() => decodeURIComponent((location.href.match(/[?&]projectId=([^&#]+)/) || [])[1] || ''))

async function snap(win, name) {
  const file = path.join(shotsDir, `${name}.png`)
  await screenshotSettled(win, { path: file })
  shots.push(file)
  console.log(`  · shot ${file}`)
}

async function answerNextFolderPicker(app, folder) {
  await app.evaluate(({ dialog }, selected) => {
    const original = dialog.showOpenDialog
    dialog.showOpenDialog = async (...args) => {
      dialog.showOpenDialog = original
      const options = args.at(-1) || {}
      if (!options.properties?.includes('openDirectory')) throw new Error('expected the folder picker')
      return { canceled: false, filePaths: [selected] }
    }
  }, folder)
}

async function pickAndConfirmAddOnly(app, win, { folder, id, name, expectDiffers = false, label }) {
  await answerNextFolderPicker(app, folder)
  const expected = {
    folder,
    name,
    expectDiffers,
    message: desktopT('workspace.recovery.register', {}, locale),
    differs: desktopT('workspace.recovery.differs', {}, locale),
    cancel: desktopT('common.cancel', {}, locale),
    only: desktopT('workspace.recovery.only', {}, locale),
  }
  const dialogState = await app.evaluateHandle(({ dialog }, spec) => {
    const original = dialog.showMessageBox
    const state = { seen: null, restore: () => { dialog.showMessageBox = original } }
    dialog.showMessageBox = async (...args) => {
      state.restore()
      const options = args.at(-1) || {}
      state.seen = {
        type: options.type,
        message: options.message,
        detail: options.detail,
        buttons: options.buttons,
      }
      if (
        options.type !== 'question' ||
        options.message !== spec.message ||
        options.buttons?.length !== 2 ||
        options.buttons[0] !== spec.cancel ||
        options.buttons[1] !== spec.only ||
        !options.detail?.includes(spec.folder) ||
        !options.detail?.includes(spec.name) ||
        (spec.expectDiffers && !options.detail?.includes(spec.differs))
      ) {
        throw new Error(`Unexpected add-folder dialog: ${JSON.stringify(state.seen)}`)
      }
      return { response: 1 }
    }
    return state
  }, expected)
  try {
    await clickOpenFolder(win, label)
    await expectVisible(card(win, id), `${label}：卡片已加入项目库`)
    const seen = await dialogState.evaluate((state) => state.seen)
    check(`${label}：确认「仅加入」弹窗文案与路径匹配`, Boolean(seen), seen?.message ?? '')
    expect(entryOf(id)?.rootPath, `${label}：登记表指向所选目录`).toBe(folder)
    expect(app.windows().some((page) => /[?&]projectId=/.test(page.url())), `${label}：仅加入时不自动打开`).toBe(false)
  } finally {
    await dialogState.evaluate((state) => state.restore())
    await dialogState.dispose()
  }
}

async function waitForProject(win, id, label) {
  await win.waitForFunction(
    (projectId) => location.href.includes(`projectId=${encodeURIComponent(projectId)}`),
    id,
    { timeout: stationTimeout({ operations: 2 }) },
  )
  await expectVisible(win.locator('[data-workspace-mode]').first(), `${label}：进入工作区`)
  check(label, (await projectIdInUrl(win)) === id, id)
}

let session
try {
  session = await launchNomiApp({
    world,
    name: `workspace-add-folder-${tag}`,
    settleMs: 0,
    initialLocalStorage,
    requireSingleInstance: true,
    viewportSize: { width: 1280, height: 860 },
  })
  const { app, win } = session
  await app.evaluate(({ app: electronApp }, documents) => electronApp.setPath('documents', documents), documentsDir)
  win.setDefaultTimeout(stationTimeout())
  await newProjectEntry(win).waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
  await expectVisible(card(win, OLD_A_ID), '启动时库里已有未升级的老项目卡')

  // ── 站 1：库里留着未升级老项目，选正常文件夹加进来；老项目逐字节不变 ───────
  const oldAHashesBefore = folderHashes(oldARoot)
  const goodHashesBefore = folderHashes(goodRoot)
  await pickAndConfirmAddOnly(app, win, {
    folder: goodRoot,
    id: goodSeed.projectId,
    name: goodSeed.projectName,
    label: '站 1：选文件夹加入正常工程',
  })
  check('站 1：老项目文件夹逐文件 SHA-256 零变动', isDeepStrictEqual(folderHashes(oldARoot), oldAHashesBefore))
  check('站 1：所选正常文件夹仅加入零变动', isDeepStrictEqual(folderHashes(goodRoot), goodHashesBefore))
  await snap(win, '01-added-normal-with-legacy-in-library')

  // ── 站 2：选纯根目录旧稿老项目本身，零改写加入，点开内容完整 ───────────────
  const oldBHashesBefore = folderHashes(oldBRoot)
  await pickAndConfirmAddOnly(app, win, {
    folder: oldBRoot,
    id: OLD_B_ID,
    name: OLD_B_NAME,
    label: '站 2：选文件夹加入纯根目录旧稿',
  })
  check('站 2：加入后老项目文件夹逐文件 SHA-256 零变动（未建 .nomi）', isDeepStrictEqual(folderHashes(oldBRoot), oldBHashesBefore))
  await snap(win, '02a-legacy-added-untouched')

  await clickOrFail(card(win, OLD_B_ID), '站 2：点开刚加入的老项目卡片')
  await waitForProject(win, OLD_B_ID, '站 2：老项目首次点开成功进入工作台')
  await switchWorkspace(win, 'creation', '站 2：切到创作页核对老项目文稿与分镜')
  await expectVisible(win.locator('.tiptap:visible').first(), '站 2：文稿编辑器可见')
  await clickOrFail(win.locator('[data-creation-document-switcher]'), '站 2：打开文稿切换菜单')
  await expectVisible(win.getByRole('menuitem', { name: 'Old bookshop storyboard' }), '站 2：老项目分镜「Old bookshop storyboard」仍在')
  await expectVisible(win.getByRole('menuitemradio', { name: 'Old bookshop script' }), '站 2：老项目文稿「Old bookshop script」仍在')
  await snap(win, '02b-legacy-opened-content-intact')
  await win.keyboard.press('Escape')

  // 验证首次点开落齐了新版主备且根目录旧 project.json 原件未改一字节。
  const oldBMigratedMain = JSON.parse(fs.readFileSync(path.join(oldBRoot, '.nomi', 'project.json'), 'utf8'))
  const oldBMigratedBackup = JSON.parse(fs.readFileSync(path.join(oldBRoot, '.nomi', 'project.backup.json'), 'utf8'))
  check('站 2：首开落盘主备均保留完整分镜载荷', isDeepStrictEqual(oldBMigratedMain.payload, samplePayload) && isDeepStrictEqual(oldBMigratedBackup.payload, samplePayload))
  check('站 2：根目录旧 project.json 一字节未改', isDeepStrictEqual(folderHashes(oldBRoot)['project.json'], oldBHashesBefore['project.json']))
  await backToLibrary(win, { label: '站 2：回到项目库' })
  await expectVisible(card(win, OLD_B_ID), '站 2：回到项目库后老项目卡片在')

  // ── 站 3：选同一工程的另一份副本，被拦，弹窗/提示说清和哪一个撞、在哪 ───────
  const oldACopyRoot = path.join(diskDir, 'copies', 'old-a-copy')
  const oldBCopyRoot = path.join(diskDir, 'copies', 'old-b-copy')
  fs.mkdirSync(path.dirname(oldACopyRoot), { recursive: true })
  fs.cpSync(oldARoot, oldACopyRoot, { recursive: true })
  fs.cpSync(oldBRoot, oldBCopyRoot, { recursive: true })
  const oldACopyHashes = folderHashes(oldACopyRoot)
  const oldBCopyHashes = folderHashes(oldBCopyRoot)
  const registryBeforeCopy = JSON.stringify(registry())

  // 3a) 未升级老项目副本：原生弹窗点名冲突项目与原位置。
  await answerNextFolderPicker(app, oldACopyRoot)
  const refusalState = await app.evaluateHandle(({ dialog }) => {
    const original = dialog.showMessageBox
    const state = { seen: null, restore: () => { dialog.showMessageBox = original } }
    dialog.showMessageBox = async (...args) => {
      state.restore()
      const options = args.at(-1) || {}
      state.seen = { type: options.type, message: options.message, detail: options.detail, buttons: options.buttons }
      return { response: 0 }
    }
    return state
  })
  try {
    await clickOpenFolder(win, '站 3a：选未升级老项目的副本')
    await expect.poll(() => refusalState.evaluate((state) => Boolean(state.seen)), {
      message: '站 3a：未升级老项目副本弹出拦截提示',
      timeout: stationTimeout({ operations: 2 }),
    }).toBe(true)
    const seen = await refusalState.evaluate((state) => state.seen)
    const expectedMsg = desktopT('workspace.recovery.inLibrary', { name: OLD_A_NAME, path: oldARoot }, locale)
    const expectedDetail = desktopT('workspace.recovery.same-project', { name: OLD_A_NAME, path: oldARoot }, locale)
    check('站 3a：原生拦截弹窗写清撞哪一个项目', seen.message === expectedMsg, seen.message)
    check('站 3a：原生拦截弹窗写清原项目在哪', seen.detail === expectedDetail, seen.detail)
  } finally {
    await refusalState.evaluate((state) => state.restore())
    await refusalState.dispose()
  }

  // 3b) 已升级确认过的项目副本：项目库顶部弹出可见提示条写清项目名与原位置，便于截图直验。
  await answerNextFolderPicker(app, oldBCopyRoot)
  await clickOpenFolder(win, '站 3b：选已升级老项目的副本')
  const expectedCopyAlert = uiTextWith(locale, 'studio.workspaceFolderIsCopy', { name: OLD_B_NAME, path: oldBRoot })
  const copyAlert = win.getByRole('alert').filter({ hasText: expectedCopyAlert })
  await expectVisible(copyAlert, '站 3b：项目库提示条写清和哪一个撞、原目录在哪')
  check('站 3：两次撞副本后登记表零变化', JSON.stringify(registry()) === registryBeforeCopy)
  check('站 3：老项目副本零改写', isDeepStrictEqual(folderHashes(oldACopyRoot), oldACopyHashes))
  check('站 3：已升级副本零改写', isDeepStrictEqual(folderHashes(oldBCopyRoot), oldBCopyHashes))
  await snap(win, '03-duplicate-blocked-names-original')

  // ── 站 4：项目挪了位置，移出旧登记，选新位置点「仅加入」，点卡片一下就进 ─────
  // 先打开正常项目一次让本机记下同步基线，再回到库里。
  await clickOrFail(card(win, goodSeed.projectId), '站 4：先打开一次正常项目建立本机同步基线')
  await waitForProject(win, goodSeed.projectId, '站 4：正常项目首次打开成功')
  await backToLibrary(win, { label: '站 4：回到项目库' })
  const goodCard = card(win, goodSeed.projectId)
  await expectVisible(goodCard, '站 4：正常项目卡片在库里')
  await expectVisible(goodCard.locator('[data-sync-status="ready"]'), '站 4：同步基线已就绪')

  // 从库移出外部文件夹登记（只解绑，不进回收站）。
  const goodCardProof = await proveProbe(goodCard, '站 4：移出前正常项目卡存在')
  await goodCard.hover()
  await clickOrFail(
    goodCard.getByRole('button', { name: uiTextWith(locale, 'library.deleteNamedProject', { name: goodSeed.projectName }) }),
    '站 4：点正常项目卡片移出按钮',
  )
  await expectVisible(win.getByText(uiText(locale, 'studio.removeProjectTitle'), { exact: true }), '站 4：确认框只说从库移除，不进回收站')
  await clickOrFail(win.locator('[data-confirm-dialog-confirm]').first(), '站 4：确认从库移除')
  await expectAbsent(goodCard, { provenBy: goodCardProof, message: '站 4：移除后卡片消失' })
  check('站 4：移出后原文件夹仍在盘上', fs.existsSync(path.join(goodRoot, '.nomi', 'project.json')))

  // 挪到新位置并模拟另一台电脑更新到下一版。
  const movedGoodRoot = path.join(diskDir, 'moved', `good-moved-${tag}`)
  const movedGoodName = tag === 'en' ? 'Normal Film (Moved Rev+1)' : '正常工程（挪位新版）'
  fs.mkdirSync(path.dirname(movedGoodRoot), { recursive: true })
  fs.renameSync(goodRoot, movedGoodRoot)
  const movedManifestPath = path.join(movedGoodRoot, '.nomi', 'project.json')
  const movedBackupPath = path.join(movedGoodRoot, '.nomi', 'project.backup.json')
  const movedCurrent = JSON.parse(fs.readFileSync(movedManifestPath, 'utf8'))
  const movedNext = {
    ...movedCurrent,
    name: movedGoodName,
    revision: (movedCurrent.revision ?? 0) + 1,
    updatedAt: Date.now(),
    savedAt: Date.now(),
  }
  const movedNextJson = JSON.stringify(movedNext, null, 2) + '\n'
  fs.writeFileSync(movedManifestPath, movedNextJson)
  fs.writeFileSync(movedBackupPath, movedNextJson)

  // 选新位置点「仅加入」（弹框带「不一样」提示）→ 卡片就绪，不报「有新版本」。
  await pickAndConfirmAddOnly(app, win, {
    folder: movedGoodRoot,
    id: goodSeed.projectId,
    name: movedGoodName,
    expectDiffers: true,
    label: '站 4：选新位置并点仅加入',
  })
  const readdedCard = card(win, goodSeed.projectId)
  await expectVisible(readdedCard.locator('[data-sync-status="ready"]'), '站 4：仅加入后同步状态直接就绪，不再误报外部改动')
  await snap(win, '04a-moved-readded-ready')

  // 点卡片一下就直接进工作台（不弹同步浮层、不用点三下）。
  const popoverProof = await proveProbe(readdedCard.locator('[data-sync-status="ready"]'), '站 4：点卡前就绪角标可见')
  await clickOrFail(readdedCard, '站 4：点重加后的项目卡片（仅点一下）')
  await waitForProject(win, goodSeed.projectId, '站 4：点一下直接进入项目工作台')
  await expectAbsent(win.locator('[data-sync-popover]'), { provenBy: popoverProof, message: '站 4：没有弹出同步拦截浮层' })
  await expectVisible(win.locator('[data-shell-project-menu]').filter({ hasText: movedGoodName }), '站 4：打开的是挪位后的新版内容')
  await snap(win, '04b-moved-one-click-opened')

  // ── 站 5：项目文件在外面被改、写坏、弄丢，角标浮层点名是哪一个文件、下一步做什么 ─────
  const troubles = [
    { shot: '05a-changed-outside', title: 'library.syncDetailsExternal', hint: 'library.syncDetailsExternalHint',
      make: () => fs.writeFileSync(movedManifestPath, JSON.stringify({ ...JSON.parse(fs.readFileSync(movedManifestPath, 'utf8')), revision: movedNext.revision + 50, updatedAt: Date.now(), savedAt: Date.now() }, null, 2) + '\n') },
    { shot: '05b-damaged-with-backup', title: 'library.syncMainDamaged', hint: 'library.syncTryBackup',
      make: () => fs.writeFileSync(movedManifestPath, '{"id":') },
    { shot: '05c-damaged-no-backup', title: 'library.syncMainDamaged', hint: 'library.syncReplaceDamaged',
      make: () => fs.rmSync(movedBackupPath) },
    { shot: '05d-missing-no-backup', title: 'library.syncMainMissing', hint: 'library.syncPutBack',
      make: () => fs.rmSync(movedManifestPath) },
  ]
  await backToLibrary(win, { label: '站 5：回到项目库' })
  for (const { shot, title, hint, make } of troubles) {
    make()
    await win.reload()
    const badge = card(win, goodSeed.projectId).locator('[data-sync-status]')
    await clickOrFail(badge, `站 5：点角标（${shot}）`)
    const popover = win.locator('[data-sync-popover]')
    await expectVisible(popover.getByText(uiText(locale, title), { exact: true }).first(), `站 5：点名是哪一个文件（${shot}）`)
    await expectVisible(popover.getByText(uiText(locale, hint), { exact: true }), `站 5：说清下一步（${shot}）`)
    await snap(win, shot)
  }
} catch (error) {
  failures.push(String(error?.stack || error))
  console.error(error)
  if (session) await snap(session.win, '99-failed-here').catch(() => {})
} finally {
  await session?.close().catch(() => {})
  world.cleanup()
  fs.rmSync(walkRoot, { recursive: true, force: true })
}

console.log(`\n截图（${shots.length} 张）：${shotsDir}`)
if (failures.length) {
  console.error(`\n✗ ${failures.length} 条没过：\n  ${failures.join('\n  ')}`)
  process.exit(1)
}
console.log('✓ 全部通过')
