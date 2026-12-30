// 设计实验室 · 短末行（孤字）检查：每一格在中文 / 英文 × 默认宽 / 最窄窗口四种取景下，
// 每段能换行的字生效的都是根上那条换行规则，且最后一行不许只剩 1–2 个真字（两把量具与判据见 scripts/lib/orphanLineProbe.mjs）。
//
// 登记的每一屏都量，拍没拍板都一样：没拍板的图更不该带着丑换行。
// 没有「没量到就跳过」：哪一格等不到就绪都是红（2026-12-23 起；以前有的屏超时悄悄算跳过，6 格一直没量，没人知道）。
// 修法归换行的唯一主人（tailwind.config.ts workbenchBasePlugin 里 body 的 text-wrap），不在这里放行、也不逐处手调。
// 实验室没有白名单：应用里没有官网表格窄栏那种换行规则救不了的结构，排不好就改文案或容器（「全部放行」这条路不存在）。
// 为什么与画面对照分开跑：那一道只认像素错误，混进非像素断言会让它整道失效（localRelative.mjs）。
import fs from 'node:fs'
import { expect, test as base } from '@playwright/test'
import { isListedOnly, probeOrphanLines, probeWrapOverrides, UNBALANCED_TEXT_SELECTOR } from '../../../scripts/lib/orphanLineProbe.mjs'
import { UNSERVED_RUNTIME_MESSAGE, watchUnservedRuntimeUrls } from './labPage.mjs'
import { LAB_SCREEN_IDS, readLabStates } from './labStates.mjs'

// 只共享这一趟静态包的 HTTP 缓存。每格新页面隔离 JS、sessionStorage、视口和初始化脚本。
// Playwright 1.60 的 setStorageState 也会清 HTTP 缓存，故在新页导航前只清实验室源的存储。
const test = base.extend({
  labContext: [async ({ browser }, use, worker) => {
    const { baseURL, viewport, colorScheme, deviceScaleFactor } = worker.project.use
    const context = await browser.newContext({ baseURL, viewport, colorScheme, deviceScaleFactor })
    try { await use(context) } finally { await context.close() }
  }, { scope: 'worker' }],
  page: async ({ labContext, baseURL }, use) => {
    const page = await labContext.newPage()
    try {
      const session = await labContext.newCDPSession(page)
      await session.send('Storage.clearDataForOrigin', { origin: baseURL, storageTypes: 'all' })
      await session.detach()
      await labContext.clearCookies()
      await use(page)
    } finally {
      await Promise.all(labContext.pages().map((open) => open.close()))
    }
  },
})

// 与画面对照同一套 GPU 后端：导演台等 WebGL 格用软件着色会卡住页面、等不到就绪（design-lab.visual.spec.mjs 同款）。
// 线上 Linux 机器没有显卡，软件画 3D 要显式打开。
test.use({ launchOptions: { args: [process.platform === 'darwin' ? '--use-angle=metal' : '--enable-unsafe-swiftshader'] } })
const minimum = JSON.parse(fs.readFileSync(new URL('../../../electron/shared/mainWindowSize.json', import.meta.url), 'utf8'))
const DIRECTOR_SCREENS = new Set(['director-3dbox', 'director-refine'])
const requestedScreen = process.env.NOMI_DESIGN_LAB_SCREEN
const censusOut = process.env.NOMI_ORPHAN_CENSUS_OUT
// 普查「修前」用：把整页 text-wrap-style 压回普通换行（只动换行方式，不碰 white-space 的 nowrap/截断），复现没有换行规则时的样子（门岗正常跑不设它）。
const neutralize = process.env.NOMI_ORPHAN_NEUTRALIZE === '1'

for (const screen of LAB_SCREEN_IDS) {
  if (requestedScreen && screen !== requestedScreen) continue
  test.describe(`orphan lines · ${screen}`, () => {
    for (const state of readLabStates(screen)) {
      test(`状态 ${state.id} · ${state.name}`, async ({ page }) => {
        const defaultSize = DIRECTOR_SCREENS.has(screen) ? { width: 1280, height: 933 } : page.viewportSize()
        if (DIRECTOR_SCREENS.has(screen)) await page.setViewportSize(defaultSize)
        const found = []
        const overridden = []
        // 样张要的文件都得在包里：要不到就会画成「图已失效」，截图和量字量的都是坏画面。只记已经发生的请求，不多等。
        const missing = []
        // 格子自己抛的错也算没量到：点不到按钮时画面停在上一步，量出来的是另一格。
        const unservedRuntime = watchUnservedRuntimeUrls(page)
        const errors = []
        page.on('pageerror', (error) => errors.push(String(error)))
        page.on('response', (response) => { if (response.status() >= 400) missing.push(`${response.status()} ${response.url()}`) })
        page.on('requestfailed', (request) => { if (request.failure()?.errorText !== 'net::ERR_ABORTED') missing.push(`${request.failure()?.errorText} ${request.url()}`) })
        await page.addInitScript(() => localStorage.setItem('nomi:locale:v1', 'zh-CN'))
        await page.goto(`/design-lab.html?screen=${screen}&frame=1&state=${state.id}&orphan=1`)
        if (neutralize) await page.addStyleTag({ content: '*, *::before, *::after { text-wrap-style: auto !important; }' })
        for (const locale of ['zh-CN', 'en']) {
          if (locale === 'en') await page.evaluate((value) => window.__designLabSetLocale(value), locale)
          // 直接逐帧等原就绪旗，让较慢的 3D 场景也有时间完成交互。
          await page.waitForFunction(() => window.__designLabReady === true, undefined, { timeout: 12000 })
          for (const [size, label] of [[defaultSize, 'default'], [{ width: minimum.minWidth, height: minimum.minHeight }, 'min']]) {
            // 两轮都在默认宽挂载，就绪旗已等布局落定。只有切到最窄时才需要再等一次。
            if (label === 'min') {
              await page.setViewportSize(size)
              await page.evaluate(async () => {
                await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
                await document.fonts.ready
              })
            }
            for (const hit of await page.evaluate(probeOrphanLines, UNBALANCED_TEXT_SELECTOR)) found.push({ screen, state: state.id, locale, size: label, ...hit })
            for (const hit of await page.evaluate(probeWrapOverrides, UNBALANCED_TEXT_SELECTOR)) overridden.push({ screen, state: state.id, locale, size: label, ...hit })
          }
          if (locale === 'zh-CN') await page.setViewportSize(defaultSize)
        }
        expect(unservedRuntime, `${screen}/${state.id} ${UNSERVED_RUNTIME_MESSAGE}`).toEqual([])
        expect(missing, `${screen}/${state.id} 有要不到的文件：样张用的图写进包里（Vite 的 ?inline，见 nodeComposerBar/referencePictures.ts），别指望测试服务器现送`).toEqual([])
        expect(errors, `${screen}/${state.id} 渲染期间抛了错，量到的不是这一格`).toEqual([])
        const violations = found.filter((hit) => !isListedOnly(hit))
        if (censusOut) fs.appendFileSync(censusOut, [...overridden, ...violations].map((hit) => `${JSON.stringify(hit)}\n`).join(''))
        expect.soft(
          overridden.map((hit) => `${hit.locale}/${hit.size}(${hit.width}px) 「${hit.text}」生效的是 ${hit.wrapStyle}，被 <${hit.by}> 盖掉`),
          `${screen}/${state.id} 有文字没用根上那条换行规则（tailwind.config.ts 里 body 的 text-wrap）：删掉点名那一处的写法`,
        ).toEqual([])
        expect(
          violations.map((hit) => `${hit.locale}/${hit.size}(${hit.width}px) <${hit.tag}.${hit.className}> ${hit.lines}行，末行「${hit.lastLine}」：${hit.text}`),
          `${screen}/${state.id} 有文字的末行只剩 1–2 个真字：先看是不是有组件覆盖了根上的 text-wrap（删覆盖，别逐处手调）；还不行就改文案或容器（实验室没有白名单）`,
        ).toEqual([])
      })
    }
  })
}
