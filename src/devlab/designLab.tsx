// 设计实验室（Design Lab）—— Agent 面板的可拍板真相源。
//
// 2026-09-06 用户拍板：**以后 UI 交付以实验室截图拍板为准**（改没改到别处，由主干每天那次画面对照列出来），
// 不再靠手写 HTML 样张与人眼对比。手写样张的问题是结构性的：样张是 HTML、实现是 React，
// 两套代码描述同一个东西，中间靠人脑翻译，漂移必然发生。实验室把这一层删掉——
// 屏幕上那一格就是**现役 React 组件**渲染的，喂它固定夹具数据而已。
//
// 怎么开：
//   pnpm run dev:renderer  →  http://127.0.0.1:5173/design-lab.html?screen=<屏>&state=<id>
//   接触表（该屏所有状态平铺一图，拍板用）：        design-lab.html?screen=<屏>&contact=1
//   单格无 chrome（接触表 iframe / 画面对照用）：    design-lab.html?screen=<屏>&state=<id>&frame=1
// 屏在 `designLab/labScreens.ts` 注册（agent-panel / editing / storyboard / host-config / settings）。
//
// 生产包为什么进不来：`vite build` 只吃 `index.html`（vite.config.ts 没有覆盖 rollup input），
// `design-lab.html` 是另一个根入口，**根本不参与打包**——不是运行时判旗、不是死代码分支，
// 是这段代码物理上不在产物里（同 `pose-lab.html` / `staging-lab.html` 的既有做法）。
// `scripts/check-design-lab.mjs` 把这条守住：一旦有人把 lab 入口接进 index.html 的模块图，当场红。
//
// 不接 Host、不发网络：面板数据来自 `agentPanelFixtures.ts` 灌进 store，
// Host IPC / 模型目录 / 技能列表在无桥环境下各自 catch 成空，面板照常渲染。
// 必须是第一条 import：按屏钉死窗口平台，要赶在 NomiAppBar / WindowControls 模块求值之前（见文件内注释）。
import './designLab/labPlatform'
import React, { type JSX } from 'react'
import { declareLabCanvasInputHost } from './labCanvasInputHost'
import { createRoot } from 'react-dom/client'
import { MotionGlobalConfig } from 'framer-motion'
import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/fraunces/wght.css'
// 2026-09-08：**不要**在这里 import `@mantine/core/styles/<组件>.css` 单份样式。
// 整包 `@mantine/core/styles.css` 已由 `scripts/build-tailwind.mjs:42-47` 拼进
// `public/tailwind.generated.css`，而 index.html 先 link 它、Vite 再把这里 import 的 CSS
// 注在后面——两者特指度同为 (0,1,0)，后来者赢。曾因此重复引入 UnstyledButton.css，
// 让 `.m_87cf2631{background:transparent;border:0}` 盖掉 Pagination 控件的底色与边框
// （当前页选中态整个看不见，实验室基线里那排按钮连边框都没有就是这个指纹）。
// 要单份样式请确认它**不在**整包里；`@mantine/notifications` 是独立包，不在整包内，故保留。
import '@mantine/notifications/styles.css'
import '../styles/index.css'
import { setAppLocale, type AppLocale } from '../i18n'
import { releaseWorkbenchProjectRuntimeState } from '../workbench/project/releaseWorkbenchProjectSession'
import { NomiAppProviders } from '../NomiAppProviders'
import { NomiColorSchemeProvider } from '../theme/NomiColorSchemeProvider'
import { persistColorScheme, primeNomiColorScheme } from '../theme/colorScheme'
import { findLabScreen, findLabState, LAB_SCREENS } from './designLab/labScreens'
import type { LabScreen, LabState } from './designLab/labScreen'
import { designLabHoldCount } from './designLab/labReadyHold'
import { contactSheetReady, missingPictures, pendingSuspenseBoundaryCount } from './designLab/labSuspenseProbe'

const params = new URL(window.location.href).searchParams
const screen = findLabScreen(params.get('screen'))
const selectedState = findLabState(screen, params.get('state')) ?? screen.states[0]
const contactMode = params.get('contact') === '1'
const frameMode = params.get('frame') === '1'
const forcedScheme = params.get('scheme')

if (frameMode) {
  window.addEventListener('error', event => failLab(event.error ?? new Error(event.message)))
  window.addEventListener('unhandledrejection', event => failLab(event.reason))
}

const COVERAGE_TONE: Record<LabState['coverage'], string> = {
  shell: '#2f7d4f',
  'component-only': '#9a6a3c',
  missing: '#b23c3c',
  retired: '#6b6b6b',
}

const COVERAGE_TEXT: Record<LabState['coverage'], string> = {
  shell: '整条通',
  'component-only': '只有组件',
  missing: '没实现',
  retired: '已取消',
}

function labUrl(next: Record<string, string | null>): string {
  const url = new URL(window.location.href)
  for (const [key, value] of Object.entries(next)) {
    if (value === null) url.searchParams.delete(key)
    else url.searchParams.set(key, value)
  }
  return `${url.pathname}${url.search}`
}

/** 单格：只有舞台，没有任何实验室自己的 chrome——画面对照截的就是这一格。 */
function Cell({ state }: { state: LabState }): JSX.Element {
  return (
    <div data-design-lab-shot={state.id} style={{ display: 'inline-block' }}>
      {state.render()}
    </div>
  )
}

function ContactSheet({ screen: sheetScreen }: { screen: LabScreen }): JSX.Element {
  const frames = React.useRef(new Map<string, HTMLIFrameElement>())
  React.useEffect(() => {
    const controller = new AbortController()
    void markReady(() => contactSheetReady(sheetScreen.states, frames.current), controller.signal).catch(failLab)
    return () => controller.abort()
  }, [sheetScreen])
  return (
    <div style={{ padding: 16 }}>
      <h1 style={{ font: '600 15px/1.4 system-ui', margin: '0 0 4px' }}>
        {sheetScreen.label} · 接触表（{sheetScreen.states.length} 个状态）
      </h1>
      <p style={{ font: '12px/1.5 system-ui', color: '#666', margin: '0 0 14px' }}>
        绿=面板整条通 · 棕=组件在但面板走不到 · 红=设计要求但现役没有 · 灰=设计已取消
      </p>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(auto-fill, minmax(${sheetScreen.cell.width + 24}px, 1fr))`,
          gap: 16,
          alignItems: 'start',
        }}
        data-design-lab-contact="true"
      >
        {sheetScreen.states.map((state) => (
          <figure key={state.id} style={{ margin: 0 }}>
            <figcaption style={{ font: '11px/1.4 system-ui', marginBottom: 6 }}>
              <span
                style={{
                  display: 'inline-block',
                  marginRight: 6,
                  padding: '1px 5px',
                  borderRadius: 8,
                  color: '#fff',
                  background: COVERAGE_TONE[state.coverage],
                }}
              >
                {COVERAGE_TEXT[state.coverage]}
              </span>
              <strong>{state.name}</strong>
              <span style={{ color: '#888' }}> · {state.id}</span>
            </figcaption>
            <iframe
              title={state.name}
              src={labUrl({ state: state.id, contact: null, frame: '1' })}
              ref={frame => {
                if (frame) frames.current.set(state.id, frame)
                else frames.current.delete(state.id)
              }}
              style={{ width: sheetScreen.cell.width + 4, height: sheetScreen.cell.height, border: '1px solid #ddd', background: '#fff' }}
            />
          </figure>
        ))}
      </div>
    </div>
  )
}

function SingleState({ state }: { state: LabState }): JSX.Element {
  React.useEffect(() => {
    const controller = new AbortController()
    void markReady(undefined, controller.signal).catch(failLab)
    return () => controller.abort()
  }, [])
  if (frameMode) return <Cell state={state} />
  return (
    <div style={{ padding: 16 }}>
      <div style={{ font: '11px/1.5 system-ui', color: '#666', marginBottom: 10, maxWidth: 640 }}>
        <div>
          <strong style={{ font: '600 13px system-ui', color: '#222' }}>{state.name}</strong>
          <span style={{ marginLeft: 8, color: COVERAGE_TONE[state.coverage] }}>
            {COVERAGE_TEXT[state.coverage]}
          </span>
        </div>
        <div>来源：{state.source}</div>
      </div>
      <Cell state={state} />
    </div>
  )
}

function DesignLabApp(): JSX.Element {
  const state = selectedState
  if (frameMode) return <SingleState state={state} />
  return (
    <div style={{ minHeight: '100%' }}>
      <header
        style={{
          display: 'flex',
          gap: 10,
          alignItems: 'center',
          padding: '8px 16px',
          borderBottom: '1px solid #e2ddd4',
          font: '12px system-ui',
          position: 'sticky',
          top: 0,
          background: '#faf8f4',
          zIndex: 2,
        }}
        data-design-lab-header="true"
      >
        <strong>设计实验室</strong>
        <select
          value={screen.id}
          onChange={(event) => {
            window.location.href = labUrl({ screen: event.currentTarget.value, state: null, contact: null })
          }}
          style={{ font: '12px system-ui', padding: '2px 4px' }}
          aria-label="屏"
        >
          {LAB_SCREENS.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
        <select
          value={contactMode ? '' : state.id}
          onChange={(event) => {
            window.location.href = labUrl({ state: event.currentTarget.value, contact: null })
          }}
          style={{ font: '12px system-ui', padding: '2px 4px' }}
          aria-label="状态"
        >
          {screen.states.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <a href={labUrl({ contact: contactMode ? null : '1', state: null })}>
          {contactMode ? '回到单状态' : '接触表'}
        </a>
        <span style={{ color: '#888' }}>{screen.states.length} 个状态</span>
      </header>
      {contactMode ? <ContactSheet screen={screen} /> : <SingleState state={state} />}
    </div>
  )
}

/**
 * 截图的就绪信号。走查等的是这个旗，不是墙钟——「等 2 秒应该够了」这种写法
 * 单跑绿、并行翻红（R18/`check:test-waits` 拦的正是那一族）。
 *
 * 这一格要画的东西全到齐才举旗，每一类都用平台 / 框架现成的完成信号，不数毫秒：
 *   ① 格子登记的持有全部释放（`labReadyHold.ts`：3D 场景、打开弹窗的点击序列这类异步落定的格子自己说什么时候好）；
 *   ② 没有 Suspense 边界还在显示 fallback（`labSuspenseProbe.ts`：应用里 React.lazy 的块都到了）；
 *   ③ 字体落地（`document.fonts.ready`）；
 *   ④ 图都画出来了（`labSuspenseProbe.ts`：页面上的 `<img>`，和画布卡片上还在排队的图）。等满 8 秒还不齐就不举旗，
 *     改成谁读旗谁报错，报错里写明是哪张。刻意不用 img.decode()：它会把图换到另一条解码路径，
 *     缩小画的品牌小标因此和平常差 190 个像素（实测：对每张图都 decode 后三趟一致地和基线不符）；
 *   ⑤ 脚本驱动的动画（framer-motion）直接落终态，见下面 MotionGlobalConfig；CSS 动画由截图时的 animations:'disabled' 快进。
 * 三、四两步是异步的，等完再回头查一遍 ①②（字体 / 图片到了可能又触发新的提交），
 * 都还成立才两帧 rAF 让提交 + 布局落定后举旗。
 * 2026-11-14 以前只等 ① + 两帧：开发服务器慢、碰巧盖住；对着打包产物跑，十来格截到的是只有外壳和加载标的样子。
 */
function settledNow(): boolean {
  const root = document.getElementById('design-lab-root')
  return designLabHoldCount() === 0 && root !== null && pendingSuspenseBoundaryCount(root) === 0
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()))
}

/** 产品自己给一张图的加载时限也是 8 秒（deferredNodeMediaQueue.ts），再等不会等出来。 */
const PICTURE_LIMIT_MS = 8_000

function failLab(error: unknown) {
  Object.defineProperty(window, '__designLabReady', { configurable: true, get() { throw error } })
}

async function markReady(childrenReady = () => true, signal?: AbortSignal): Promise<void> {
  // 走查会把页面的时钟换成假的，这里要的是真过去了多久：渲染时间轴不归假时钟管。
  const realNow = () => Number(document.timeline.currentTime)
  let pictureDeadline: number | null = null
  for (;;) {
    if (signal?.aborted) return
    if (!settledNow() || !childrenReady()) {
      await nextFrame()
      continue
    }
    await nextFrame()
    await document.fonts.ready
    const missing = await missingPictures()
    if (missing.length > 0) {
      pictureDeadline ??= realNow() + PICTURE_LIMIT_MS
      if (realNow() < pictureDeadline) continue
      const message = `等了 8 秒还有图没画出来，不能截图：${missing.join('、')}`
      throw new Error(message)
    }
    if (!settledNow()) continue
    await nextFrame()
    await nextFrame()
    if (settledNow() && (await missingPictures()).length === 0 && childrenReady()) break
  }
  if (signal?.aborted || Object.getOwnPropertyDescriptor(window, '__designLabReady')?.get) return
  ;(window as unknown as { __designLabReady?: boolean }).__designLabReady = true
}

// 动画类的第四样：CSS 动画 / 过渡由截图那一步的 animations:'disabled' 快进到终点，
// framer-motion 是脚本逐帧驱动的，那一招管不到它（开屏动画那一格截到的是卡片缩放到一半）。
// 用 framer-motion 自带的测试开关让它直接落到终态——框架给的现成办法，不数毫秒。
MotionGlobalConfig.skipAnimations = true

// 让走查能从**活页面**读到注册表，而不是只信 `labStates.mjs` 的源码正则。
// 两边对不上 = 解析器漂了，走查当场红——这是那把正则唯一的活性证据。
;(window as unknown as { __designLabStates?: readonly string[] }).__designLabStates =
  screen.states.map((state) => state.id)

const container = document.getElementById('design-lab-root')
if (!container) throw new Error('design lab root missing')
// The standalone fixture stage is an explicit active host, including frame-only previews.
declareLabCanvasInputHost(container)
// 刻意不套 StrictMode：它会 mount→cleanup→mount 双跑一遍 effect，把实验室灌进
// projection store 的夹具在第二次挂载前清掉，面板于是渲染成空态——一张骗人的「面板是空的」基线。
// StrictMode 的价值是逼出副作用不纯，那属于生产壳的测试，不属于这台取景台。
const initialBridge = window.nomiDesktop
function mountCell(container: HTMLElement) {
  // 实验室**永远显式钉死**明暗档：App 的默认是「天黑自动暗」（按本地时间），
  // 画面要是跟着钟走，同一份代码上午、晚上拍出两张图。默认浅色，`?scheme=dark` 手动看暗色。
  // 状态自己也能钉（`LabState.scheme`）——暗色 token 只定义在 `:root[data-mantine-color-scheme]` 上，
  // 「暗色板」那一格必须由这里翻，组件内部翻不动（翻不动的后果是一张浅色的「暗色」基线）。
  persistColorScheme(forcedScheme === 'dark' ? 'dark' : (selectedState.scheme ?? 'light'))
  primeNomiColorScheme()
  const root = createRoot(container)
  root.render(
    <NomiColorSchemeProvider>
      <NomiAppProviders>
        <DesignLabApp />
      </NomiAppProviders>
    </NomiColorSchemeProvider>,
  )
  return root
}

// 字体先到再挂载：有的格子一挂上就点开菜单，菜单按那一刻的按钮位置落定；字体晚到，按钮挪了、菜单还在原处。
await Promise.all(['Inter Variable', 'Fraunces Variable'].map((family) => document.fonts.load(`1em "${family}"`)))
let root = mountCell(container)
if (frameMode && params.get('orphan') === '1') {
  // 夹具有的自己钉语言，有的会点击并记住「以后再说」。第二轮要重新挂载并重新等 SingleState，
  // 仅改 i18n 会留下上一轮的交互状态，也会绕过夹具自己的语言选择。
  const lab = window as Window & { __designLabReady?: boolean; __designLabSetLocale?: (locale: AppLocale) => void }
  lab.__designLabSetLocale = (locale) => {
    lab.__designLabReady = false
    root.unmount()
    // 例如导入进度在卸载后仍记得已结束的节点，必须释放项目态才会接受同一节点的新进度。
    releaseWorkbenchProjectRuntimeState()
    window.nomiDesktop = initialBridge
    localStorage.clear()
    sessionStorage.clear()
    setAppLocale(locale)
    root = mountCell(container)
  }
}
