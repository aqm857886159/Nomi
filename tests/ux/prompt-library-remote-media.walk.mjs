import { makeTempDir } from '../../scripts/_test-temp.mjs'
// R13 验收走查（提示词库第三方示例媒体 · 2026-09-25 用户 Mac 控制台：
// cdn.openai.com/sora/videos/*.mp4 被 COEP 拦、video.twimg.com/*.mp4 403）。
//
// 在提示词抽屉的分类菜单抽查两个随包公开源的封面。图片要能解码，失效卡要显示失效说明，
// 打开失效卡时详情也要给出说明。只检查已滚到视口的卡片，以触发图片懒加载。
// COEP 那一半（require-corp → credentialless）Windows 版本来不开隔离、走查进程也关隔离（NOMI_E2E），
// 由 electron/shared/crossOriginIsolation.ts 里记的真机探针矩阵作证，不在这里假装验到。
// 用法: pnpm build && node tests/ux/prompt-library-remote-media.walk.mjs [--locale en]
import fs from 'node:fs'
import path from 'node:path'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { openRailDrawer, switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'

const locale = process.argv.includes('--locale') ? process.argv[process.argv.indexOf('--locale') + 1] : 'zh-CN'
const shotsDir = path.join(repoRoot, `tests/ux/shots/prompt-library-remote-media-${locale}`)
fs.rmSync(shotsDir, { recursive: true, force: true })
fs.mkdirSync(shotsDir, { recursive: true })

const tempRoot = makeTempDir('nomi-prompt-media-')
const projectsDir = path.join(tempRoot, 'projects')
const projectId = 'walk-prompt-media'
const projectName = locale === 'en' ? 'Prompt media' : '提示词示例媒体'
const root = path.join(projectsDir, 'walk-prompt-media')
fs.mkdirSync(path.join(root, '.nomi'), { recursive: true })
const now = Date.now()
fs.writeFileSync(path.join(root, '.nomi', 'project.json'), JSON.stringify({
  id: projectId, name: projectName, version: 2, createdAt: now, updatedAt: now, savedAt: now, revision: 1, lastKnownRootPath: path.resolve(root),
  payload: { timeline: { version: 1, fps: 30, scale: 1, playheadFrame: 0, tracks: [] }, generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } },
}))

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` · ${detail}` : ''}`)
}
const snap = async (page, name) => {
  await page.screenshot({ path: path.join(shotsDir, `${name}.png`) }).catch(() => {})
  console.log(`  [shot] ${name}`)
}

let app
let win
try {
  ;({ app, win } = await launchNomiApp({
    name: `prompt-library-remote-media-${locale}`,
    tempRoot,
    projectsDir,
    settleMs: 0,
    viewportSize: { width: 1440, height: 900 },
    initialLocalStorage: { 'nomi:locale:v1': locale, 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen', __nomiE2E: '1' },
  }))
  const consoleErrors = []
  await win.locator('[data-project-card]', { hasText: projectName }).first().click({ timeout: stationTimeout() })
  for (let i = 0; i < 40 && !app.windows().some((page) => /projectId=/.test(page.url())); i += 1) await win.waitForTimeout(250)
  win = app.windows().find((page) => /projectId=/.test(page.url())) ?? win
  win.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  await win.setViewportSize({ width: 1440, height: 900 })
  await win.locator('.nomi-stepper').first().waitFor({ timeout: stationTimeout() })
  const stage = win.locator('.react-flow__pane').first()
  if (!(await stage.isVisible().catch(() => false))) await switchWorkspace(win, 'generation')
  await stage.waitFor({ state: 'visible', timeout: stationTimeout() })

  await openRailDrawer(win, 'prompts', '侧栏「提示词库」')
  const pickSource = async (source) => {
    await win.locator('[data-shell-drawer="prompts"] [data-library-category-menu]').click()
    await win.getByTestId('library-category-menu').getByRole('menuitemradio').filter({ hasText: source }).first().click()
    await win.getByTestId('library-category-menu').waitFor({ state: 'detached' }).catch(() => {})
  }
  const sources = [
    { id: 'evolink-gpt-image-2', label: /^GPT Image 2\s*\d*$/ },
    { id: 'youmind-nano-banana-pro', label: /^Nano Banana Pro\s*\d*$/ },
  ]
  let checkedExpiredPreview = false
  for (const { id, label } of sources) {
    await pickSource(label)
    const cards = win.locator(`[data-shell-drawer="prompts"] [data-prompt-card^="${id}-"]`)
    await cards.first().waitFor({ state: 'visible', timeout: stationTimeout() })
    const samples = Math.min(await cards.count(), 3)
    for (let i = 0; i < samples; i++) {
      const card = cards.nth(i)
      await card.scrollIntoViewIfNeeded()
      const promptId = await card.getAttribute('data-prompt-card')
      await win.waitForFunction((promptId) => {
        const card = document.querySelector(`[data-shell-drawer="prompts"] [data-prompt-card="${promptId}"]`)
        const image = card?.querySelector('img')
        return (image?.complete && image.naturalWidth > 0) || Boolean(card?.querySelector('[data-example-media-expired]'))
      }, promptId, { timeout: stationTimeout({ operations: 3 }) })
      const expired = await card.locator('[data-example-media-expired]').isVisible()
      check(`${promptId} 封面已落定`, true, expired ? '已失效' : '已加载')
      if (expired && !checkedExpiredPreview) {
        await snap(win, 'expired-card')
        await card.getByRole('button').click()
        const detail = win.getByRole('dialog').locator(`[data-prompt-preview="${promptId}"]`)
        await detail.locator('[data-example-media-expired]').waitFor({ state: 'visible', timeout: stationTimeout() })
        check('点开失效示例后，详情显示失效说明', true)
        await snap(win, 'expired-preview')
        await detail.locator('[data-prompt-detail-close]').click()
        checkedExpiredPreview = true
      }
    }
    await snap(win, id)
  }
  if (!checkedExpiredPreview) console.log('  (抽查的封面均已加载，没有失效卡可点)')
  const coepErrors = consoleErrors.filter((text) => /NotSameOriginAfterDefaultedToSameOriginByCoep/.test(text))
  check('控制台没有 COEP 拦截', coepErrors.length === 0, coepErrors.slice(0, 2).join(' | '))
} catch (error) {
  console.log(`  FAIL walk crashed: ${error?.stack || error}`)
  results.push({ name: 'crash', ok: false })
  if (win) await snap(win, '99-crash')
} finally {
  await app?.close().catch(() => {})
}
const failed = results.filter((result) => !result.ok)
console.log(`\n${results.length - failed.length}/${results.length} passed · shots: ${path.relative(repoRoot, shotsDir)}`)
process.exit(failed.length ? 1 : 0)
