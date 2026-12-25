// 设计实验室 · 视觉基线（每屏每状态一张）。
//
// 这是「UI 交付 = 实验室截图拍板 + 视觉基线绿」里的**绿**那一半：
// 拍板过的那一格长什么样，逐像素钉在 `__baselines__/<屏>/<id>.png` 里；
// 谁改动了 token、间距、控件，这里当场红，并给出 -expected/-actual/-diff 三张图。
//
// 基线只从 CI 的 macOS 机器取回：`pnpm run design-lab:accept -- --run <运行号>`（见 visualMode.mjs）。
// 拍板配置写死 updateSnapshots:'none'。手动实验只在隔离目录生成参考图。
import fs from 'node:fs'
import { sampleIds, sampleObservation } from './linuxSample.mjs'
import { inBenchmarkShard, visualScreen } from './visualMode.mjs'
import { expect, test } from '@playwright/test'
import { LAB_SCREEN_IDS } from './labStates.mjs'

// Match the real macOS GPU backend for WebGL states; software shader compilation can block the page.
if (process.platform === 'darwin') test.use({ launchOptions: { args: ['--use-angle=metal'] } })
// 导演台两屏按真机走查窗口内容区取景（1280×933），格子与真机截图同尺寸才能并排比
const DIRECTOR_SCREENS = new Set(['director-3dbox', 'director-refine'])
const sample = process.env.NOMI_ACTIVE_LAB_PROBE
const shard = sample === 'benchmark' ? process.env.NOMI_LAB_SHARD : undefined
const requestedScreen = process.env.NOMI_DESIGN_LAB_SCREEN

for (const screen of LAB_SCREEN_IDS) {
  if (requestedScreen && screen !== requestedScreen) continue
  const plan = visualScreen(screen, sample)
  if (!plan) continue
  const { states, tolerance } = plan

  test.describe(`design lab · ${screen}`, () => {
    const checkRegistry = inBenchmarkShard(screen, shard)
    if (checkRegistry) test('注册表与活页面一致（这把源码正则还活着的唯一证据）', async ({ page }) => {
      if (DIRECTOR_SCREENS.has(screen)) await page.setViewportSize({ width: 1280, height: 933 })
      await page.goto(`/design-lab.html?screen=${screen}&frame=1&state=${states[0].id}`)
      await expect.poll(() => page.evaluate(() => window.__designLabReady === true)).toBe(true)
      const live = await page.evaluate(() => window.__designLabStates)
      expect(live).toEqual(states.map((state) => state.id))
    })

    // 画布卡片的图排队加载，轮到之前页面上连 <img> 都没有。旗不等它，截到的就是占位（2026-12-24，pf-fx-final-reveal 差 8314 像素）。
    if (checkRegistry && screen === 'process-feedback') {
      const cell = '/design-lab.html?screen=process-feedback&frame=1&state=pf-fx-final-reveal'

      test('画布上的图迟迟没轮到，旗也等到它画出来才举', async ({ page }) => {
        await page.addInitScript(() => {
          // 「进了窗口」晚 60 帧才告诉产品
          window.IntersectionObserver = class extends window.IntersectionObserver {
            constructor(report, options) {
              super((entries, observer) => {
                let frames = 60
                const tick = () => { frames -= 1; if (frames > 0) window.requestAnimationFrame(tick); else report(entries, observer) }
                tick()
              }, options)
            }
          }
        })
        await page.goto(cell)
        const atFlag = await page.waitForFunction(() => window.__designLabReady === true
          && [...document.querySelectorAll('[data-node-media-state]')].map((anchor) => anchor.dataset.nodeMediaState))
        expect(await atFlag.jsonValue()).toEqual(['ready'])
      })

      test('画布上的图一直不来：到时限就红，写明是哪张', async ({ page }) => {
        await page.route('**/process-feedback-result.svg', () => {})
        await page.goto(cell)
        await expect(page.waitForFunction(() => window.__designLabReady === true)).rejects.toThrow('process-feedback-node')
      })
    }

    for (const state of states) {
      if (!inBenchmarkShard(`${screen}/${state.id}`, shard)) continue
      test(`状态 ${state.id} · ${state.name}`, async ({ page }, testInfo) => {
        if (DIRECTOR_SCREENS.has(screen)) await page.setViewportSize({ width: 1280, height: 933 })
        if (screen === 'storyboard' && state.id === 'sb-row-06-generating') {
          // Fix only Date: real animation/timers still run, while elapsed narration is deterministic.
          await page.clock.setFixedTime(new Date('2026-09-10T00:00:00Z'))
        }
        if ((screen === 'primitives-surfaces' && state.id === 'ps-28-feedback-dialog')
          || (sample === 'benchmark' && screen === 'agent-panel-v4' && state.id.startsWith('v4-feedback-report-idle'))) {
          // 反馈卡第一行印「这次对话停下了 · 时:分」，取的是当前时间——不固定时钟，这一格每趟都差几十个像素。
          await page.clock.setFixedTime(new Date('2026-09-10T00:00:00Z'))
        }
        const actionPreview = sample === 'benchmark' && screen === 'director-crowd' && /^crowd-03-action-picker-(zh|en)$/.test(state.id)
        if (actionPreview) {
          // THREE.Clock 的起点和采样均取 performance.now()。只固定这两页的采样时间，保留真实加载、渲染帧和骨骼。
          await page.addInitScript(() => Object.defineProperty(performance, 'now', { value: () => 0 }))
        }
        const errors = []
        page.on('pageerror', (error) => errors.push(String(error)))
        if (screen === 'process-feedback') {
          await page.clock.install({ time: new Date('2026-09-08T11:59:59Z') })
          await page.clock.pauseAt(new Date('2026-09-08T12:00:00Z'))
          await page.addInitScript(() => {
            let seed = 658
            Math.random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 }
          })
        }
        // 浮条在挂载时按字宽测量。字体落地后用实验室现成的重挂入口，保持语言、尺寸和内容不变。
        const warm = sample === 'benchmark' && (screen === 'video-node-next' || actionPreview)
        await page.goto(`/design-lab.html?screen=${screen}&frame=1&state=${state.id}${warm ? '&orphan=1' : ''}`)
        const settled = () => expect.poll(async () => {
          if (screen === 'process-feedback') await page.clock.runFor(32)
          return page.evaluate(() => window.__designLabReady === true)
        // 比旗自己等图的 8 秒长：图没到齐时，先等到那条写明是哪张的报错。
        }, { intervals: [32], timeout: 12_000 }).toBe(true)
        await settled()
        if (warm) {
          await page.evaluate(locale => window.__designLabSetLocale(locale), /-en(?:-|$)/.test(state.id) ? 'en' : 'zh-CN')
          await settled()
        }
        const shot = page.locator(`[data-design-lab-shot="${state.id}"]`)
        if (state.capture !== 'viewport') await expect(shot).toBeVisible()
        if (screen === 'process-feedback') {
          await page.clock.runFor(state.id === 'pf-fx-final-reveal' ? 400 : state.id === 'pf-fx-done-clean' ? 3201 : 1000)
          // Cross-surface acceptance runs in the real App: process-feedback-electron.e2e.mjs.
          // 导入中的卡没有生成状态药丸（它本来就不是生成）——这两条跨面断言只对生成态成立。
          if (!state.id.startsWith('pf-import') && !state.id.includes('preview') && !['pf-fx-final-reveal', 'pf-fx-done-clean'].includes(state.id)) {
            await expect(page.locator('[data-node-id] [data-generation-status]')).not.toContainText('%')
            await expect(page.locator('[data-process-lab-ready]')).not.toContainText(/前面\s*\d+\s*个/)
          }
        }
        if (actionPreview) {
          const canvas = page.getByRole('dialog').locator('canvas')
          await expect(canvas).toBeVisible()
          // R3F 取父容器的实测宽高。弹窗入场缩放时量到的 392px 会留在 404px 容器里，单看 canvas 自己仍会通过。
          await expect(page.getByRole('dialog').locator('.animate-spin')).toHaveCount(0)
          await canvas.evaluate(async node => {
            const parents = document.getAnimations().filter(a =>
              a.effect?.target?.contains(node) && Number.isFinite(a.effect.getComputedTiming().endTime))
            await Promise.allSettled(parents.map(a => a.finished))
            window.dispatchEvent(new Event('resize'))
          })
          await expect.poll(() => canvas.evaluate(node => {
            const { width, height } = node.parentElement.getBoundingClientRect()
            const dpr = Math.min(2, Math.max(1, devicePixelRatio))
            return width > 0 && height > 0 && node.width === Math.floor(width * dpr) && node.height === Math.floor(height * dpr)
          })).toBe(true)
        }
        if (warm && state.id.startsWith('vn-05-clip-preview-')) {
          const preview = shot.locator('[data-edit-source] video')
          // 原样张自动播放 1–4 秒。保留真实解码、工具条和胶片，固定在可见的片段起点。
          await expect.poll(() => preview.evaluate(video => video.readyState >= 2 && !video.paused)).toBe(true)
          await preview.evaluate(video => { video.pause(); video.currentTime = 1 })
          await expect.poll(() => preview.evaluate(video => video.paused && !video.seeking && video.readyState >= 2 && video.currentTime === 1)).toBe(true)
        }
        if (sample === 'benchmark' && screen === 'update-reminder' && /^release-showcase-(zh|en)-(light|dark)$/.test(state.id)) {
          // 等真视频出画再停回第一帧，不能拿未加载的占位图通过。
          const hero = page.locator('[data-showcase-media] video')
          await expect(hero).toHaveCSS('opacity', '1')
          await hero.evaluate(video => { video.pause(); video.currentTime = 0 })
          await expect.poll(() => hero.evaluate(video => video.paused && !video.seeking && video.readyState >= 2 && video.currentTime === 0)).toBe(true)
        }
        // 格子里的画布节点卡必须以格子内的元素为定位祖先（2026-10-18）：生产里卡在 React Flow 外壳里是 relative；
        // 实验室裸放时会吃到全局的 absolute，去找格子外的祖先、撑出格子，截出来的不是真样子却照样能录成基线
        // （拆解表就这样丢了底栏）。宿主用 src/devlab/designLab/labCanvasViewport.tsx 的 LabCanvasNodeHost。
        if (state.capture !== 'viewport') {
          const escaped = await shot.evaluate((cell) => [...cell.querySelectorAll('.generation-canvas-v2-node')]
            .filter((node) => ['absolute', 'fixed'].includes(getComputedStyle(node).position) && !(node.offsetParent && cell.contains(node.offsetParent)))
            .map((node) => node.getAttribute('data-node-id') || node.getAttribute('data-kind') || 'unknown'))
          expect(escaped, `${state.id}：节点卡按格子外的元素定位，会撑出格子——用 LabCanvasNodeHost 包住`).toEqual([])
        }
        // 浮层类形态走 BodyPortal + fixed 定位，根本不在舞台的子树里——按元素截会截出
        // 「浮层没打开」的假证据，所以这一族改截整屏（注册项里显式声明 capture: 'viewport'）。
        if (sample && sample !== 'benchmark' && sampleIds.includes(state.id)) {
          await sampleObservation(state.capture === 'viewport' ? page.locator('body') : shot, state, sample)
        }
        const target = state.capture === 'viewport' ? page : shot
        // 新状态的第一张基线（2026-11-13）：配置写死 updateSnapshots:'none'，这时缺基线只会报
        // 「A snapshot doesn't exist」、不落 -actual.png，CI 产物里没有图可取，新状态就永远拿不到基线
        //（两个界面 PR 因此挂了 4 天）。这里只在基线文件不存在时把这一格存成 design-lab:accept 认的那个
        // 路径；下面的比对照旧判红，基线仍然只能经 accept、由人看过后提交。
        // 动作弹窗右侧是实时 3D 预览：模型异步加载、加载完就一直在动，这一块的像素每趟都不同
        //（加载中 / 不同的动画帧）。这一格钉的是弹窗在最小窗口里的布局，预览区整块遮住不比。
        const mask = screen === 'primitives-surfaces' && state.id === 'ps-33-action-dialog' ? [page.getByRole('dialog').locator('div.bg-nomi-ink')] : undefined
        // 遮罩按预览区的底色类名找：预览容器哪天换了类名，遮罩会悄悄一个都遮不到、这一格重新变得每趟不同——先断言遮得到。
        if (mask) await expect(mask[0], `${state.id}：遮罩没找到预览区`).toHaveCount(1)
        if (sample !== 'benchmark' && !fs.existsSync(testInfo.snapshotPath(screen, `${state.id}.png`))) {
          await target.screenshot({ path: testInfo.outputPath(screen, `${state.id}-actual.png`), animations: 'disabled', caret: 'hide', scale: 'css', mask })
        }
        await expect(target).toHaveScreenshot([screen, `${state.id}.png`], mask ? { ...tolerance, mask } : tolerance)
        expect(errors, `渲染 ${state.id} 时页面抛错`).toEqual([])
      })
    }
  })
}
