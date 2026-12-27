// 设计实验室走查的**共用实现**（R13 人眼判断的素材源）。零额度：纯本地渲染，不碰任何生成 API。
//
// 各屏（agent-panel / editing / storyboard 等）走的是同一套流程，所以流程只写一份；各屏的入口文件
// （`tests/ux/design-lab-<屏>.walk.mjs`）只声明"哪一屏、截多宽、接触表排几列"。
// 把流程抄两份的代价不是多几行，是**两份会漂**——其中一份悄悄少了一条断言，没人看得出来。
//
// 它产出两样东西：
//   1. 每个状态一张 PNG（`tests/ux/shots/design-lab-<屏>/<id>.png`）——人眼逐格看。
//   2. 一张接触表（`.../_contact-sheet.png`）——所有状态平铺一图，给用户拍板用。
//
// 它同时把三件事变成硬断言（走查不带断言就是装饰品，见 check:walkthroughs 的断言密度规则）：
//   - 活页面的注册表 === `labStates.mjs` 从源码解析出来的清单（那把正则的活性证据）；
//   - 每个状态都真的渲染出了非空舞台（宽高 > 0，且舞台里不是只有两三个元素）；
//   - 渲染期间零 pageerror。
//
// 画面对照的**比对**不在这里，在 `pnpm run check:design-lab -- --screen <屏>`（Playwright toHaveScreenshot）。
// 这里只负责「让人看得见」。
import { chromium } from 'playwright'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { makeTempDir } from '../../../scripts/_test-temp.mjs'
import { readLabStates, REPO_ROOT } from './labStates.mjs'
import { assertLabPortOwnership, labPortFor } from './labServer.mjs'
import { withFreshLabPage } from './labPage.mjs'
import { probePopupGeometry } from './popupGeometry.mjs'

const COVERAGE_TONE = { shell: '#2f7d4f', 'component-only': '#9a6a3c', missing: '#b23c3c', retired: '#6b6b6b' }
const COVERAGE_TEXT = { shell: '整条通', 'component-only': '只有组件', missing: '没实现', retired: '已取消' }

/**
 * 等 app 把就绪旗立起来。
 *
 * 单独抽出来是因为 `page.waitForFunction` 的第二个实参是**传给页面函数的 arg**、第三个才是
 * options——原来写成 `waitForFunction(fn, { timeout: 20000 })` 的地方，那个对象被当成 arg 吃掉了，
 * 声明的 20s 从来没生效过，实际用的是默认 30s。声明与实际不符的等待就是不可信的等待，
 * 所以这里只留一条正确的通道，调用点不再自己拼 options。
 */
function waitForLabReady(page, timeoutMs = 20000) {
  return page.waitForFunction(() => window.__designLabReady === true, null, { timeout: timeoutMs })
}

function waitForServer(url, timeoutMs = 60000) {
  const start = Date.now()
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        const response = await fetch(url)
        if (response.ok || response.status === 404) return resolve()
      } catch { /* not up yet */ }
      if (Date.now() - start > timeoutMs) return reject(new Error('vite dev server 启动超时'))
      setTimeout(tick, 400)
    }
    tick()
  })
}

/**
 * 每一格都在全新浏览上下文（无 HTTP 缓存）里打开 design-lab.html；未打包的 Vite dev 服务器
 * 每格重拉整张 ESM 模块图，先后在 agent-panel-v4（123 态）、composer-b3、node-composer-bar
 * （79 态，601/602s 撞 timeout 600）三次触发超时。达到阈值默认走一次性打包 + preview 托管。
 */
export const AUTO_BUNDLE_STATE_THRESHOLD = 16

export function shouldBundleLabWalk(stateCount, explicitBundle) {
  if (typeof explicitBundle === 'boolean') return explicitBundle
  return stateCount >= AUTO_BUNDLE_STATE_THRESHOLD
}

/** 视觉走查共享构建、端口归属检查和启动。大矩阵整趟只打包一次，各格仍独立加载。 */
export async function startWalkLabServer(role, { bundle = false, timeoutMs } = {}) {
  const HOST = '127.0.0.1'
  // 端口按 worktree 派生，不再写死（labServer.mjs）：写死的端口是整台机器的全局单例，
  // 而这台机器上常年挂着 20+ worktree。下面那道 waitForServer 只探「有没有人应答」——
  // 端口被别的树占着时它会**照样成功**，然后整份走查截的是别人分支的 UI。
  const PORT = labPortFor(role)
  const BASE = `http://${HOST}:${PORT}`
  console.log('▶ 生成 tailwind 产物…')
  const tailwind = spawnSync('node', ['scripts/build-tailwind.mjs'], { cwd: REPO_ROOT, stdio: 'inherit' })
  if (tailwind.status !== 0) throw new Error('build-tailwind 失败：整页会没有样式，截图无意义')

  const viteCli = path.join(REPO_ROOT, 'node_modules/vite/bin/vite.js')
  let serverArgs = []
  if (bundle) {
    // 大屏逐格重载同一份打包产物；各趟有自己的目录，不与画面对照或别的走查互相覆盖。
    const bundleArgs = ['--config', 'tests/ux/design-lab/vite.lab.config.mjs', '--outDir', makeTempDir('lab-walk-bundle')]
    const build = spawnSync(process.execPath, [viteCli, 'build', ...bundleArgs, '--logLevel', 'warn'], { cwd: REPO_ROOT, stdio: 'inherit' })
    if (build.status !== 0) throw new Error('实验室打包失败')
    serverArgs = ['preview', ...bundleArgs]
  }
  console.log('▶ 启动实验室服务器…')
  // 起之前先看这口是不是别人的；是就当场停，别把别人的服务器当自己的。
  assertLabPortOwnership(role)
  // 直接用 node 跑 vite 的入口：Windows 上 spawn('npx') 找不到可执行文件（npx 是 .cmd），整趟走查起不来。
  const vite = spawn(process.execPath, [viteCli, ...serverArgs, '--host', HOST, '--port', String(PORT), '--strictPort'], {
    cwd: REPO_ROOT,
    // stderr 不再丢掉：--strictPort 撞口时 vite 是从这里喊的，
    // 以前 'ignore' 把它咽掉，于是「没绑上」和「绑上了」在日志里长得一模一样。
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  vite.stderr?.on('data', (chunk) => process.stderr.write(`[vite] ${chunk}`))
  await waitForServer(`${BASE}/design-lab.html`, timeoutMs)
  // 应答了不等于是我起的那一个：--strictPort 绑失败时应答的是原来占口的那个进程。
  // 截图之前必须证明答话的就是本树（fail-closed）。
  assertLabPortOwnership(role)
  return { vite, base: BASE, port: PORT }
}

/**
 * 入口文件传进来的取景参数，**只认这几个键**。
 *
 * 立项根因（2026-09-06）：端口写死那一版留下的 `port` 键，在改成 `labPortFor(role)` 派生之后
 * 变成了没人读的死参数，而当时两份入口（host-config、agent-panel-v4）都还传着它、都没传 `role`。
 * 少一个键有 labPortFor 兜底（当场抛「未知的实验室角色：undefined」），**多一个键以前没人管**——
 * 于是「这两条 npm script 从来没跑起来过」只能等有人手动跑那条 script 才会暴露。
 * 这里把多出来的键也变成当场抛：死参数不许安静地躺着（R28 防线建在最早能拦住的那层）。
 */
const CONFIG_KEYS = new Set(['screen', 'title', 'role', 'cellWidth', 'columns', 'viewport', 'outDir', 'bundle', 'beforeCapture', 'assertState'])

/**
 * @param {{
 *   screen: string,
 *   title: string,
 *   role: string,
 *   cellWidth: number,
 *   columns: number,
 *   viewport?: {width: number, height: number},
 *   outDir?: string,
 *   bundle?: boolean,
 *   beforeCapture?: (page: import('playwright').Page, state: {id: string, name: string}) => Promise<void>,
 *   assertState?: (page: import('playwright').Page, state: {id: string, name: string}, record: (message: string) => void) => Promise<void>,
 * }} config
 */
export async function walkDesignLabScreen(config) {
  const strayKeys = Object.keys(config).filter((key) => !CONFIG_KEYS.has(key))
  if (strayKeys.length) {
    throw new Error(`走查入口传了没人读的参数：${strayKeys.join(', ')}（已登记：${[...CONFIG_KEYS].join(', ')}）`)
  }
  const OUT_DIR = config.outDir ?? path.join(REPO_ROOT, `tests/ux/shots/design-lab-${config.screen}`)
  const ONLY = (process.env.ONLY || '').split(',').map((value) => value.trim()).filter(Boolean)

  const failures = []
  const record = (message) => { failures[failures.length] = message; console.error(`  ✗ ${message}`) }

  if (!config.outDir) fs.rmSync(OUT_DIR, { recursive: true, force: true })
  fs.mkdirSync(OUT_DIR, { recursive: true })

  const states = readLabStates(config.screen)
  const wanted = ONLY.length ? states.filter((state) => ONLY.includes(state.id)) : states
  if (!wanted.length) throw new Error(`ONLY=${ONLY.join(',')} 没有匹配到任何状态`)

  const { vite, base: BASE, port: PORT } = await startWalkLabServer(config.role, {
    bundle: shouldBundleLabWalk(wanted.length, config.bundle),
  })
  const browser = await chromium.launch({ headless: true })
  const contextOptions = {
    viewport: config.viewport ?? { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
    colorScheme: 'light',
  }
  const pageErrors = []
  // 每一格都在自己的上下文里渲染（labPage.mjs 讲了为什么：复用同一个上下文跑无上界次数的
  // 整页加载，累积到第 34 次就再也起不来，而报出来的是「排在那个位置的那一态坏了」）。
  // pageErrors 是**整趟**的账，所以监听器挂在每个新 page 上、往同一个数组里记。
  const render = (run, options = contextOptions) => withFreshLabPage(browser, options, async (page) => {
    page.on('pageerror', (error) => { pageErrors[pageErrors.length] = String(error) })
    return run(page)
  })

  try {
    // ① 活页面的注册表必须与源码解析结果一致。
    const live = await render(async (page) => {
      // 第一次加载就是冷启动的 vite（预打包依赖 + 转译整张模块图），慢机器上远超 30s——
      // 给足这一次，后面每格都是热服务器。
      await page.goto(`${BASE}/design-lab.html?screen=${config.screen}&frame=1&state=${states[0].id}`, { timeout: 180_000 })
      await waitForLabReady(page, 180_000)
      return page.evaluate(() => window.__designLabStates)
    })
    const parsed = states.map((state) => state.id)
    if (JSON.stringify(live) !== JSON.stringify(parsed)) {
      record(`注册表解析漂了：活页面 ${live?.length} 个 / 源码解析 ${parsed.length} 个`)
      console.error('    只在活页面：', (live || []).filter((id) => !parsed.includes(id)).join(', '))
      console.error('    只在解析里：', parsed.filter((id) => !(live || []).includes(id)).join(', '))
      // 两边**一个都不重叠** = 我们截的根本不是自己这棵 worktree 的页面：
      // `reuseExistingServer` 式的「端口上已经有人应答就用它」在这台机器上会连到
      // 另一个 worktree 的 vite（20+ worktree 并行是常态，端口写死必然撞）。
      // 这一条要**当场停**：继续跑下去只会截出一批别人家的 UI，而每一张看起来都很正常。
      const overlap = parsed.filter((id) => (live || []).includes(id)).length
      if (overlap === 0) {
        throw new Error(
          `端口 ${PORT} 上应答的不是本 worktree 的实验室（活页面的状态和本仓一个都对不上）。`
          + `\n先查是谁占着：lsof -nP -iTCP:${PORT} -sTCP:LISTEN`
          + `\n别去 kill 别人的 dev server，也别在入口里写死另一个端口`
          + `——端口按 worktree + 角色派生（labServer.mjs），撞上就是那台机器问不出 cwd，等对方跑完。`,
        )
      }
    }

    // ② 逐状态截图 + 非空断言。
    for (const state of wanted) {
      const box = await render(async (page) => {
        await page.goto(`${BASE}/design-lab.html?screen=${config.screen}&frame=1&state=${state.id}`)
        await waitForLabReady(page)
        if (config.beforeCapture) await config.beforeCapture(page, state)
        const shot = page.locator(`[data-design-lab-shot="${state.id}"]`)
        const box = await shot.boundingBox()
        if (state.capture !== 'viewport' && (!box || box.width < 40 || box.height < 24)) {
          record(`${state.id} 舞台没渲染出来（boundingBox=${JSON.stringify(box)}）`)
          return null
        }
        const file = path.join(OUT_DIR, `${state.id}.png`)
        // 浮层类形态（BodyPortal + fixed 定位）不在舞台的 DOM 子树里，按元素截会截出
        // 「浮层没打开」的假证据，所以这一族改截整屏（注册项里显式声明 capture: 'viewport'）。
        if (state.capture === 'viewport') await page.screenshot({ path: file, animations: 'disabled' })
        else await shot.screenshot({ path: file, animations: 'disabled' })
        // 「有个框但里面是空的」和「渲染对了」在 boundingBox 上分不出来，所以还要数元素。
        // 但 `missing` 档**本来**就只有一句「现役未实现」——对它数元素会把设计缺口误报成渲染失败。
        // 判据因此按各自的承诺分开：missing 档必须是 missing 舞台，其余档必须有真内容。
        const stage = await shot.evaluate((node) => node.firstElementChild?.getAttribute('data-design-lab-stage')
          || node.querySelector('[data-design-lab-stage]')?.getAttribute('data-design-lab-stage')
          || '')
        if (state.coverage === 'missing') {
          if (stage !== 'missing') record(`${state.id} 标了 coverage=missing，却渲染成 ${stage || '(无舞台)'}`)
        } else {
          if (stage === 'missing') record(`${state.id} 渲染成了「现役未实现」占位，但它的 coverage 是 ${state.coverage}`)
          // 数元素时**连 Portal 层一起数**：走 AnchoredPopover 的形态（转场选择器、素材选择器）
          // 整个身体都 Portal 到 body 上，舞台子树里只剩一颗锚点按钮。只数舞台子树，
          // 「浮层渲染得好好的」会被误判成「舞台是空的」——2026-09-06 三条 picker-* 就是这么假红的。
          // 元素截图截的是「整页渲染后按舞台的框裁」，盖在舞台上的浮层本来就进了图，
          // 所以判据也该按「这一格画出了什么」算，而不是按 DOM 谁是谁的孩子算。
          const distinct = await page.evaluate((shotId) => {
            const stage = document.querySelector(`[data-design-lab-shot="${shotId}"]`)
            const inStage = stage ? stage.querySelectorAll('*').length : 0
            let inPortals = 0
            for (const node of document.body.children) {
              if (node.id === 'design-lab-root') continue
              inPortals += 1 + node.querySelectorAll('*').length
            }
            return inStage + inPortals
          }, state.id)
          if (distinct < 3) record(`${state.id} 这一格只有 ${distinct} 个元素，形态大概率没渲染出来`)
        }
        // 弹层几何普查（每屏每格都量，不分屏）：浮层不压自己的触发钮、不压那一排工具条、整块在窗口里。
        const geometry = await page.evaluate(probePopupGeometry)
        for (const violation of geometry.violations) record(`${state.id} 弹层几何：${violation.rule} ${JSON.stringify(violation)}`)
        // 屏自己还能再加断言——比如「下拉必须是展开的」这种只有那一屏才成立的承诺。
        if (config.assertState) await config.assertState(page, state, record)
        return box
      })
      if (!box) continue
      console.log(`  ✓ ${state.id.padEnd(34)} ${Math.round(box.width)}×${Math.round(box.height)}  ${state.name}`)
    }

    // ③ 接触表（拍板用）。
    //
    // 它是**把刚截的那些 PNG 拼起来**，不是再渲染一遍页面。
    // 页面里的 `?contact=1` 是给人在浏览器里滚着看的活视图；但拿它做 fullPage 截图会得到
    // 一张大半空白的图——视口外的 iframe 浏览器根本不渲染，fullPage 只是把视口拉长、
    // 补不回那些从没画过的帧（首版实测：10602px 高的图里只有头两排有东西）。
    // 用 <img> 拼则没有这个问题，而且拼进去的就是基线钉住的那几张图，不是第二个真相源。
    if (!ONLY.length) {
      const cells = wanted.map((state) => {
        const data = fs.readFileSync(path.join(OUT_DIR, `${state.id}.png`)).toString('base64')
        return `<figure><figcaption><span style="background:${COVERAGE_TONE[state.coverage]}">${COVERAGE_TEXT[state.coverage]}</span> <b>${state.name}</b> <i>${state.id}</i></figcaption>`
          + `<img src="data:image/png;base64,${data}" width="${config.cellWidth}" /></figure>`
      })
      const sheetWidth = config.columns * (config.cellWidth + 20) + 32
      const sheet = path.join(OUT_DIR, '_contact-sheet.png')
      // 接触表的视口宽度按列数算，和逐格取景那套没关系，所以它开自己的上下文、一开始就用对的
      // 尺寸——不必再 setViewportSize 去改一个别处也在用的页面。
      await render(async (page) => {
        await page.setContent(
          `<style>body{margin:0;padding:16px;background:#faf8f4;font:12px/1.5 system-ui}`
          + `h1{font-size:16px;margin:0 0 4px}p{margin:0 0 14px;color:#666}`
          + `.g{display:grid;grid-template-columns:repeat(${config.columns},${config.cellWidth + 20}px);gap:14px;align-items:start}`
          + `figure{margin:0}figcaption{font-size:11px;margin-bottom:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`
          + `figcaption span{display:inline-block;padding:1px 5px;border-radius:8px;color:#fff}`
          + `figcaption i{color:#999;font-style:normal}img{display:block;border:1px solid #ddd;background:#fff}</style>`
          + `<h1>Nomi · ${config.title}接触表（${wanted.length} 个状态 · ${new Date().toISOString().slice(0, 10)}）</h1>`
          + `<p>绿=整条通 · 棕=组件在但界面走不到 · 红=设计文档要求而现役没有 · 灰=设计已取消</p>`
          + `<div class="g">${cells.join('')}</div>`,
        )
        await page.screenshot({ path: sheet, fullPage: true, animations: 'disabled' })
      }, { ...contextOptions, viewport: { width: sheetWidth, height: 1000 } })
      console.log(`\n▶ 接触表：${sheet}`)
    }

    if (pageErrors.length) record(`页面抛错 ${pageErrors.length} 条：${pageErrors.slice(0, 3).join(' | ')}`)
  } finally {
    await browser.close()
    vite.kill('SIGTERM')
  }

  if (failures.length) {
    console.error(`\n❌ 设计实验室走查失败 ${failures.length} 条`)
    process.exit(1)
  }
  console.log(`\n✅ ${wanted.length} 个状态全部渲染并截图：${OUT_DIR}`)
}
