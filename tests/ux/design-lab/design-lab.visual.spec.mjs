// 设计实验室 · 画面对照（每屏每状态一格）。
//
// 仓库里不存参考图：localRelative.mjs 在同一台机器上先拿改前那一版跑本文件录下参考，再拿改后那一版跑本文件来比，
// 差了就给出 -expected/-actual/-diff 三张图。变没变、哪几格变了由它汇总；这里只管把每一格拍稳。
// 两版跑的是同一份本文件（会拷进两棵被测树），所以只引用改前那一版的 labStates.mjs 也有的导出。
import fs from 'node:fs'
import { pairTolerance } from './pairTolerance.mjs'
import { expect, test } from '@playwright/test'
import { LAB_SCREEN_IDS, readLabStates } from './labStates.mjs'

// Match the real macOS GPU backend for WebGL states; software shader compilation can block the page.
// 大图不许先拿空白顶着、晚一拍再补画（Chromium 的 checker imaging）：`complete` 已经是真，图还没画出来，
// 截到的有时是空的（video-node-next/vn-02 的截帧）。关掉它，画面里有图就一定画好了才出帧。
// 页面变了一小块，浏览器默认只补画那一块，接缝处的缩放图和圆角会留下几个差一两级的点，留不留看当次先后。
// 图号按原图算，这几个点就够换一个号（2026-12-27，同一提交两轮差 17 格）。关掉局部补画，每次都整块重画。
// 显卡画图时，同一张图缩小取哪一档也随谁先画变；统一不用显卡画页面（云端本来就没有），3D 照旧用显卡。
test.use({ launchOptions: { args: ['--disable-checker-imaging', '--disable-partial-raster', '--disable-gpu-rasterization', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] } })
// 导演台两屏按真机走查窗口内容区取景（1280×933），格子与真机截图同尺寸才能并排比
const DIRECTOR_SCREENS = new Set(['director-3dbox', 'director-refine'])
const selection = process.env.NOMI_LAB_PAIR_FILE
const included = selection && new Set(JSON.parse(fs.readFileSync(selection, 'utf8')))
const requestedScreen = process.env.NOMI_DESIGN_LAB_SCREEN
// 每一格里的「现在」都是这一刻：已经跑了几秒、几点几分、多久以前，都不随哪天哪轮跑变。只停日期，动画和定时器照走。
// 比样张里写着的日期都晚，不然「3 天前」会变成还没到。
const LAB_NOW = new Date('2026-12-27T00:00:00Z')

// 画面里的视频都停在定好的那一帧，并且屏幕上真是那一帧，才拍。
//
// currentTime、seeked、VideoFrame 都不够：停着的视频换一帧，Chromium 只往屏幕上送一次；前一帧还没被收下时，
// 这一次直接丢掉，以后也不补（160.0.8195.19 的 video_frame_submitter.cc，SubmitFrame 里 waiting_for_compositor_ack_ 那句）。
// 于是页面说跳到了第 1 秒，屏幕一直停在第 0 秒，约五百次撞上一次（2026-12-27，vn-06、vn-07、vn-16）。
// 登记 requestVideoFrameCallback 会让它把当前这一帧再送一次，已经送到的不重复送。所以先拍一张丢掉，
// 等前一帧被收下，再登记一次把可能丢了的补上。
async function holdVideoFrames(page, playingStopsAt) {
  const videos = page.locator('video')
  if (await videos.count() === 0) return
  await videos.evaluateAll((all, at) => {
    for (const video of all) if (!video.paused) { video.pause(); video.currentTime = at }
  }, playingStopsAt)
  await expect.poll(() => videos.evaluateAll((all) => all
    .filter((video) => !video.paused || video.seeking || (video.networkState === HTMLMediaElement.NETWORK_LOADING && video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA))
    .map((video) => video.currentSrc)), { message: '这几段视频没停住，或没解出要拍的那一帧', timeout: 12_000 }).toEqual([])
  await page.screenshot()
  await videos.evaluateAll((all) => {
    for (const video of all) video.cancelVideoFrameCallback(video.requestVideoFrameCallback(() => {}))
  })
}

for (const screen of LAB_SCREEN_IDS) {
  if (requestedScreen && screen !== requestedScreen) continue
  const states = readLabStates(screen)
  const selected = included ? states.filter(state => included.has(`${screen}/${state.id}`)) : states
  if (!selected.length) continue

  test.describe(`design lab · ${screen}`, () => {
    test('注册表与活页面一致（这把源码正则还活着的唯一证据）', async ({ page }) => {
      if (DIRECTOR_SCREENS.has(screen)) await page.setViewportSize({ width: 1280, height: 933 })
      await page.goto(`/design-lab.html?screen=${screen}&frame=1&state=${states[0].id}`)
      // 登记在渲染之前就写在页面上了，这条不看画面，所以不等画面：3D 那屏在云端画一格要五六秒，
      // 等它就变成比机器快慢（2026-12-27，director-refine）。画没画出来，由下面每一格自己等。
      const live = await page.waitForFunction(() => window.__designLabStates)
      expect(await live.jsonValue()).toEqual(states.map((state) => state.id))
    })

    // 画布卡片的图排队加载，轮到之前页面上连 <img> 都没有。旗不等它，截到的就是占位（2026-12-24，pf-fx-final-reveal 差 8314 像素）。
    if (screen === 'process-feedback') {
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

    for (const state of selected) {
      test(`状态 ${state.id} · ${state.name}`, async ({ page }) => {
        if (DIRECTOR_SCREENS.has(screen)) await page.setViewportSize({ width: 1280, height: 933 })
        // process-feedback 连定时器一起停，见下面它自己那一段。
        if (screen !== 'process-feedback') await page.clock.setFixedTime(LAB_NOW)
        const actionPreview = screen === 'director-crowd' && /^crowd-03-action-picker-(zh|en)$/.test(state.id)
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
        const warm = screen === 'video-node-next' || actionPreview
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
        if (state.capture !== 'viewport') {
          await expect(shot).toBeVisible()
          // 宿主沿用应用的 overflow:hidden。高格按实际内容增高取景，保留原宽和整屏浮层的标尺。
          const viewport = page.viewportSize()
          const box = await shot.boundingBox()
          if (box && viewport && box.height > viewport.height) {
            await page.setViewportSize({ ...viewport, height: Math.ceil(box.height) })
            await expect(shot).toBeInViewport({ ratio: 1 })
          }
        }
        if (screen === 'process-feedback') {
          await page.clock.runFor(state.id === 'pf-fx-final-reveal' ? 400 : state.id === 'pf-fx-done-clean' ? 3201 : 1000)
          // 导入中的卡没有生成状态药丸（它本来就不是生成）——这两条跨面断言只对生成态成立。
          if (!state.id.startsWith('pf-import') && !state.id.includes('preview') && !['pf-fx-final-reveal', 'pf-fx-done-clean'].includes(state.id)) {
            await expect(page.locator('[data-node-id] [data-generation-status]')).not.toContainText('%')
            await expect(page.locator('[data-process-lab-ready]')).not.toContainText(/前面\s*\d+\s*个/)
          }
        }
        if (actionPreview) {
          const canvas = page.getByRole('dialog').locator('canvas')
          await expect(canvas).toBeVisible()
          await expect(page.getByRole('dialog').locator('.animate-spin')).toHaveCount(0)
          await canvas.evaluate(async node => {
            const parents = document.getAnimations().filter(a =>
              a.effect?.target?.contains(node) && Number.isFinite(a.effect.getComputedTiming().endTime))
            await Promise.allSettled(parents.map(a => a.finished))
          })
          // 改前改后两遍共用这份脚本，两边的画布可以各有各的量法，所以只等「量完了、不再变」，不替哪一边算该是多大。
          // 画布有没有铺满弹窗，由这张图自己说；按布局尺寸量，由 fencedCanvas.invariant.test.ts 守。
          let last
          await expect.poll(async () => {
            const size = await canvas.evaluate(node => `${node.width}x${node.height}`)
            const settled = size === last
            last = size
            return settled
          }).toBe(true)
        }
        // 等真视频盖过占位图，不能拿没加载完的样子通过。
        if (screen === 'update-reminder' && /^release-showcase-(zh|en)-(light|dark)$/.test(state.id)) {
          await expect(page.locator('[data-showcase-media] video')).toHaveCSS('opacity', '1')
        }
        // vn-05 预览的是第 1 到 4 秒那一段，停在这一段的起点；别的停在开头。
        await holdVideoFrames(page, state.id.startsWith('vn-05-clip-preview-') ? 1 : 0)
        // 格子里的画布节点卡必须以格子内的元素为定位祖先（2026-10-18）：生产里卡在 React Flow 外壳里是 relative；
        // 实验室裸放时会吃到全局的 absolute，去找格子外的祖先、撑出格子，截出来的不是真样子却照样能通过对照
        // （拆解表就这样丢了底栏）。宿主用 src/devlab/designLab/labCanvasViewport.tsx 的 LabCanvasNodeHost。
        if (state.capture !== 'viewport') {
          const escaped = await shot.evaluate((cell) => [...cell.querySelectorAll('.generation-canvas-v2-node')]
            .filter((node) => ['absolute', 'fixed'].includes(getComputedStyle(node).position) && !(node.offsetParent && cell.contains(node.offsetParent)))
            .map((node) => node.getAttribute('data-node-id') || node.getAttribute('data-kind') || 'unknown'))
          expect(escaped, `${state.id}：节点卡按格子外的元素定位，会撑出格子——用 LabCanvasNodeHost 包住`).toEqual([])
          if (screen === 'storyboard-frames' && ['sf-07-six-shots-mixed', 'sf-08-narrow-700'].includes(state.id)) {
            const rows = shot.locator('[data-design-lab-stage="storyboard-frames-table"] [data-storyboard-row]')
            await expect(rows).toHaveCount(6)
            await expect(rows.first()).toBeInViewport({ ratio: 1 })
            await expect(rows.last()).toBeInViewport({ ratio: 1 })
          }
        }
        // 浮层类形态走 BodyPortal + fixed 定位，根本不在舞台的子树里——按元素截会截出
        // 「浮层没打开」的假证据，所以这一族改截整屏（注册项里显式声明 capture: 'viewport'）。
        const target = state.capture === 'viewport' ? page : shot
        // 动作弹窗右侧是实时 3D 预览：模型异步加载、加载完就一直在动，这一块的像素每趟都不同
        //（加载中 / 不同的动画帧）。这一格钉的是弹窗在最小窗口里的布局，预览区整块遮住不比。
        const mask = screen === 'primitives-surfaces' && state.id === 'ps-33-action-dialog' ? [page.getByRole('dialog').locator('div.bg-nomi-ink')] : undefined
        // 遮罩按预览区的底色类名找：预览容器哪天换了类名，遮罩会悄悄一个都遮不到、这一格重新变得每趟不同——先断言遮得到。
        if (mask) await expect(mask[0], `${state.id}：遮罩没找到预览区`).toHaveCount(1)
        await expect(target).toHaveScreenshot([screen, `${state.id}.png`], mask ? { ...pairTolerance, mask } : pairTolerance)
        expect(errors, `渲染 ${state.id} 时页面抛错`).toEqual([])
      })
    }
  })
}
