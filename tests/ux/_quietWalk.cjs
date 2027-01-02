// 主进程走查仪表：隔离走查默认不把窗口、焦点或桌面出口交给用户的 Mac。
// 这个文件只由 tests/ux/_launchApp.mjs 在 App 主入口前注入；不进产品构建。
const Module = module.require('node:module')
const electron = module.require('electron')

const OFFSCREEN = [-32000, -32000]
// Electron 45 在 Linux 上将全透明主窗的渲染降至约 1 帧/秒，即使页面可见。
// GitHub 托管的 Linux 走查独占 Xvfb，保留屏外停靠和鼠标穿透即可。开发机仍须全透明。
const QUIET_OPACITY = process.platform === 'linux' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' ? 1 : 0
const ALLOW_FOREGROUND = process.env.NOMI_WALK_FOREGROUND_OK === '1'
const state = globalThis.__nomiQuietWalk ?? { events: [], startedAt: new Date().toISOString() }
globalThis.__nomiQuietWalk = state

function record(type, args = []) {
  state.events.push({ type, args: args.map((value) => {
    if (value === undefined) return null
    if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
    try { return JSON.parse(JSON.stringify(value)) } catch { return String(value) }
  }), at: new Date().toISOString() })
}

function patchMethod(target, key, value) {
  try {
    Object.defineProperty(target, key, { configurable: true, writable: true, value })
    return true
  } catch {
    try { target[key] = value; return target[key] === value } catch { return false }
  }
}

function keepOffscreen(win) {
  if (ALLOW_FOREGROUND || !win || win.isDestroyed?.()) return () => undefined
  try { win.setFocusable(false) } catch { /* destroyed during startup */ }
  let parking = false
  const park = () => {
    if (parking || win.isDestroyed?.()) return
    parking = true
    try {
      const position = win.getPosition?.() ?? []
      if (position[0] !== OFFSCREEN[0] || position[1] !== OFFSCREEN[1]) win.setPosition(OFFSCREEN[0], OFFSCREEN[1])
    } catch { /* destroyed during teardown */ }
    finally { parking = false }
  }
  park()
  for (const event of ['show', 'moved', 'resized', 'ready-to-show']) win.on?.(event, park)
  return park
}

function patchWindow(win) {
  if (!win || win.__nomiQuietWalkPatched) return win
  Object.defineProperty(win, '__nomiQuietWalkPatched', { configurable: true, value: true })
  const native = (key) => (typeof win[key] === 'function' ? win[key].bind(win) : () => undefined)
  // 走查不许真全屏，放行了前台的也一样：全屏会占走用户整块屏幕，安静窗口在 macOS 上还退不出来（2026-12-23 占了约 9 分钟）。
  // Electron 进系统全屏第一步就看这个开关；页面的 requestFullscreen 不受影响，照常进退，只在窗口里铺满。
  // 要等窗口建完再关：「窗口已建」事件在构造半路就发，发完 Electron 才按建窗选项把这个开关写回打开（InitWithArgs → InitFromOptions）。
  const setFullScreenable = native('setFullScreenable')
  setImmediate(() => { if (!win.isDestroyed()) setFullScreenable(false) })
  patchMethod(win, 'setFullScreenable', (...args) => { record('window.setFullScreenable', args); return undefined })
  if (ALLOW_FOREGROUND) return win
  const showInactive = native('showInactive')
  const setOpacity = native('setOpacity')
  const setIgnoreMouseEvents = native('setIgnoreMouseEvents')
  const setContentSize = native('setContentSize')
  const setSize = native('setSize')
  const setBounds = native('setBounds')
  patchMethod(win, 'show', (...args) => { record('window.show', args); return showInactive(...args) })
  patchMethod(win, 'focus', (...args) => { record('window.focus', args); return undefined })
  patchMethod(win, 'moveTop', (...args) => { record('window.moveTop', args); return undefined })
  // 屏外坐标在 macOS 上不算数：系统把窗口夹回主屏左缘留一条（真机实测 40px 宽），showInactive 还把它排到别的窗口上面。
  // 所以窗口全透明、鼠标穿透——用户看不见也点不着；App 自己改这两样只记录（应用内浏览器的浮层会切鼠标穿透）。
  patchMethod(win, 'setOpacity', (...args) => { record('window.setOpacity', args); return undefined })
  patchMethod(win, 'setIgnoreMouseEvents', (...args) => { record('window.setIgnoreMouseEvents', args); return undefined })
  try { setOpacity(QUIET_OPACITY); setIgnoreMouseEvents(true) } catch { /* destroyed during startup */ }
  const park = keepOffscreen(win)
  // macOS 上缩窄再扩宽（setContentSize / setSize）后窗口左缘会停在窄窗时的钳位位置（如 x=-660），
  // 扩宽后右半边裸露进主屏，Playwright 截图时触发指针回扯打断悬停；setBounds / center 同理。
  // 在静默走查共用层统一把改尺寸 / 重定位后的窗口重新停回屏外 OFFSCREEN，所有走查一次受益。
  if (typeof win.setContentSize === 'function') {
    patchMethod(win, 'setContentSize', (...args) => {
      const result = setContentSize(...args)
      park()
      return result
    })
  }
  if (typeof win.setSize === 'function') {
    patchMethod(win, 'setSize', (...args) => {
      const result = setSize(...args)
      park()
      return result
    })
  }
  if (typeof win.setBounds === 'function') {
    patchMethod(win, 'setBounds', (bounds, ...rest) => {
      const next = bounds && typeof bounds === 'object' ? { ...bounds, x: OFFSCREEN[0], y: OFFSCREEN[1] } : bounds
      const result = setBounds(next, ...rest)
      park()
      return result
    })
  }
  if (typeof win.center === 'function') {
    patchMethod(win, 'center', (...args) => {
      record('window.center', args)
      park()
      return undefined
    })
  }
  return win
}

const NativeBrowserWindow = electron.BrowserWindow
function QuietBrowserWindow(options = {}) {
  const requestedShow = options.show !== false
  const win = new NativeBrowserWindow(ALLOW_FOREGROUND
    ? options
    : { ...options, show: false, x: OFFSCREEN[0], y: OFFSCREEN[1], focusable: false, opacity: QUIET_OPACITY })
  patchWindow(win)
  if (!ALLOW_FOREGROUND && requestedShow) {
    const showInactive = typeof win.showInactive === 'function' ? win.showInactive.bind(win) : () => undefined
    showInactive()
  }
  return win
}
QuietBrowserWindow.prototype = NativeBrowserWindow.prototype
Object.setPrototypeOf(QuietBrowserWindow, NativeBrowserWindow)

function quietDock(dock) {
  if (!dock || ALLOW_FOREGROUND) return dock
  return new Proxy(dock, {
    get(target, key) {
      if (key === 'bounce' || key === 'show' || key === 'hide') return (...args) => { record(`dock.${String(key)}`, args); return undefined }
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

const app = electron.app
const quietApp = new Proxy(app, {
  get(target, key) {
    if (key === 'focus' && !ALLOW_FOREGROUND) return (...args) => { record('app.focus', args); return undefined }
    // 激活策略归仪表管（下面那两步）：App 自己改只记录，不然 prohibited 那一段会被它提前结束。
    if (key === 'setActivationPolicy' && !ALLOW_FOREGROUND && process.platform === 'darwin') return (...args) => { record('app.setActivationPolicy.requested', args); return undefined }
    if (key === 'dock') return quietDock(target.dock)
    const value = Reflect.get(target, key, target)
    return typeof value === 'function' ? value.bind(target) : value
  },
})

// macOS 的「启动即激活」：走查从 Agent 的进程链起（Claude 桌面版 → Claude Code → … → node → Electron），LaunchServices
// 把父 App 推断成 Claude，Claude 在最前时系统放行 AppKit 原生的启动激活——主进程这边一个聚焦调用都没有，JS 拦不到。
// 能管的只有「这个 App 许不许被激活」：will-finish-launching（AppKit 的 applicationWillFinishLaunching，早于启动激活）
// 切 prohibited（BackgroundOnly：不进 Dock，系统不许激活它），ready 切回 accessory（UIElement：窗口照常上屏，不进 Dock / Cmd-Tab）。
// 见 docs/engineering/direction-checks/2026-10-27-walk-quiet-r3.md。
function setActivationPolicy(policy) {
  try { app.setActivationPolicy(policy); record('app.setActivationPolicy', [policy]) } catch (error) { record('app.setActivationPolicy.error', [policy, String(error?.message ?? error)]) }
}
if (!ALLOW_FOREGROUND && process.platform === 'darwin') {
  app.once('will-finish-launching', () => setActivationPolicy('prohibited'))
  app.once('ready', () => setActivationPolicy('accessory'))
}

app.on?.('browser-window-created', (_event, win) => patchWindow(win))

const shell = electron.shell
const quietShell = new Proxy(shell, {
  get(target, key) {
    // 不可改写的属性必须返回原值，不能再 bind 出另一个函数。
    if (key === 'trashItem') return Reflect.get(target, key, target)
    if (key === 'openExternal' || key === 'openPath' || key === 'showItemInFolder') return (...args) => {
      record(`shell.${String(key)}`, args)
      return key === 'openPath' || key === 'openExternal' ? Promise.resolve('') : undefined
    }
    const value = Reflect.get(target, key, target)
    return typeof value === 'function' ? value.bind(target) : value
  },
})

const dialog = electron.dialog
for (const key of ['showOpenDialog', 'showOpenDialogSync', 'showSaveDialog', 'showSaveDialogSync', 'showMessageBox', 'showMessageBoxSync', 'showCertificateTrustDialog']) {
  if (typeof dialog?.[key] !== 'function') continue
  patchMethod(dialog, key, (...args) => {
    record(`dialog.${key}`, args)
    throw new Error('走查要先替身这个对话框')
  })
}
if (typeof dialog?.showErrorBox === 'function') {
  patchMethod(dialog, 'showErrorBox', (...args) => {
    record('dialog.showErrorBox', args)
    console.error(`[quiet-walk] dialog.showErrorBox ${args.map(String).join(' | ')}`)
  })
}

const NativeNotification = electron.Notification
if (NativeNotification?.prototype && typeof NativeNotification.prototype.show === 'function') {
  patchMethod(NativeNotification.prototype, 'show', function (...args) {
    record('notification.show', args)
    return undefined
  })
}
const quietNotification = new Proxy(NativeNotification, {
  construct(target, args) {
    const instance = Reflect.construct(target, args)
    if (typeof instance?.show === 'function') patchMethod(instance, 'show', (...showArgs) => { record('notification.show', showArgs); return undefined })
    return instance
  },
})

const quietElectron = new Proxy(electron, {
  get(target, key) {
    if (key === 'BrowserWindow') return QuietBrowserWindow
    if (key === 'app') return quietApp
    if (key === 'shell') return quietShell
    if (key === 'Notification') return quietNotification
    return Reflect.get(target, key, target)
  },
})

const originalLoad = Module._load
Module._load = function loadQuietWalk(request, ...rest) {
  const loaded = originalLoad.call(this, request, ...rest)
  return request === 'electron' ? quietElectron : loaded
}

module.exports = { OFFSCREEN, state }
