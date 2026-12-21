/**
 * 模态输入层：现在有哪些模态开着、各自盖住哪一块。这件事的唯一 owner。
 *
 * 为什么要有它：工作区面（画布、时间轴、列表、预览）的快捷键都挂在 window / document 上，而键盘事件永远打到焦点元素、
 * 再冒泡到 window。确认框的按钮拿着焦点时按 Delete，画布照样收到、照样删。原生 `inert` 和 `<dialog>.showModal()` 都拦不住
 * window 级监听（Electron 43 实测，docs/plan/2026-10-31-modal-input-priority.md 先查别人第 2 条），只能在监听的共享边界上判断。
 *
 * 开关只来自宿主：持有 opened 状态的组件调 useModalInputLayer 登记，关闭或卸载时撤销。不查 DOM，不看 class、role、z-index，
 * 所以这一层随宿主生灭，不会残留。谁在读：workbench/shortcutSurface.ts 的 workspaceInputSurfaceIsActive，那是唯一一条「层级优先」规则。
 *
 * covers：这一层盖住哪一块。null = 整窗。灯箱只盖画布那一格，旁边的时间轴和 Agent 面板还露着、还能用，所以传那一格的元素。
 *
 * 关掉这层的那个事件派发完之前，这层还算数：Mantine 在 window 捕获期关弹层，React 紧接着在微任务里提交，同一个 Esc 再走到
 * 下面的灯箱和画布时层已经摘了。不留这一拍，按一下 Esc 就会关两层，还顺手取消后面的画框工具。
 *
 * 被盖住的那一格「点不点得动」（inert）也从这里读：useRegionCoveredByModalInputLayer。宿主在渲染里算一次、写在 JSX 上，
 * 灯箱自己不碰 inert（2026-12-17：灯箱打开时记下、关闭时写回，从列表开、在画布关，把画布写死成点不动）。
 */
import React from 'react'

type ModalInputLayer = {
  readonly covers: Element | null
  readonly handlers: ModalInputLayerHandlers | undefined
  /** false = 非模态 Esc 登记（不拦工作区快捷键、不写 inert、不打断手势），只参与栈顶 Escape 派发。 */
  readonly blocksInput: boolean
  /** 关掉它的那个事件；还在派发时这层继续算数。 */
  closedDuring: Event | null
}
export type ModalInputLayerHandlers = {
  /** 这一层此刻能不能接键（例如画布格灯箱：切到预览页时宿主不在前台，让路，不吞别的页的 Esc）。不传 = 始终能接。 */
  canHandle?: (event?: KeyboardEvent) => boolean
  /** 按 Escape 时调用：只在自己是栈顶层且可接键时由本模块统一派发，并 preventDefault + stopPropagation。 */
  onEscape?: (event: KeyboardEvent) => void
  /** ← / → 翻页。视频保留原生快进、快退。 */
  onArrow?: (delta: -1 | 1, event: KeyboardEvent) => void
}
export type ModalInputLayerHandle = {
  /** 这一层是不是最上面那层（灯箱自己的非 Esc 逻辑或兼容读口：上面还叠着确认框时让路）。 */
  isTop: () => boolean
  /** 幂等：重复关不会多摘一层。 */
  close: () => void
}

let layers: ModalInputLayer[] = []
const openedListeners = new Set<(covers: Element | null) => void>()
const changeListeners = new Set<() => void>()
let installed: { target: Document; capture: boolean } | null = null

function notifyLayersChanged(): void { for (const listener of [...changeListeners]) listener() }
function subscribeLayersChanged(listener: () => void): () => void { changeListeners.add(listener); return () => { changeListeners.delete(listener) } }

/** 正在派发的事件：派发器自己记的（React 定更新优先级读的也是它），提交发生在派发途中的微任务里，所以这时还读得到。 */
const dispatchingEvent = (): Event | null => (typeof window === 'undefined' ? null : window.event ?? null)

// 只判断按键是否属于控件。弹层是否打开、谁在上面始终看登记表。
const KEYBOARD_CONTROL_SELECTOR = [
  'input', 'textarea', 'select', '[contenteditable]:not([contenteditable="false"])', '[role="textbox"]',
  '[role="combobox"]', '[role="menu"]', '[role="listbox"]',
  '[aria-haspopup]:not([aria-haspopup="dialog"]):not([aria-haspopup="false"])[aria-expanded="true"]',
  '[data-nomi-select-dropdown]', '[data-mantine-stop-propagation="true"]',
].join(',')

function topLayer(event?: KeyboardEvent): ModalInputLayer | undefined {
  const stack = liveLayers()
  for (let i = stack.length - 1; i >= 0; i--) {
    const layer = stack[i]
    if (!layer.blocksInput && stack.at(-1)?.blocksInput) return
    // 失活的宿主让路。正在关闭、或没有对应回调的层（Mantine）仍隔开下层。
    if (layer.closedDuring || layer.handlers?.canHandle?.(event) !== false) return layer
  }
}

function handleModalLayerKeydown(event: KeyboardEvent): void {
  const { key, target } = event
  if (key !== 'Escape' && key !== 'ArrowLeft' && key !== 'ArrowRight') return
  if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return
  const top = topLayer(event)
  if (!top?.handlers || top.closedDuring) return
  if (top.blocksInput && target instanceof Element && target.closest(KEYBOARD_CONTROL_SELECTOR)) return
  if (key !== 'Escape' && target instanceof HTMLMediaElement) return
  const { onEscape, onArrow } = top.handlers
  if (key === 'Escape' ? !onEscape : !onArrow) return
  event.preventDefault()
  event.stopPropagation()
  if (key === 'Escape') onEscape?.(event)
  else onArrow?.(key === 'ArrowLeft' ? -1 : 1, event)
}

// 模态先于焦点宿主和 React portal 的祖先接键。只剩非模态时仍等控件冒泡后再处理。
function syncKeydownListener(): void {
  if (typeof document === 'undefined') return
  const top = layers.filter((layer) => !layer.closedDuring).at(-1)
  if (installed?.target === document && installed.capture === top?.blocksInput) return
  installed?.target.removeEventListener('keydown', handleModalLayerKeydown, installed.capture)
  installed = top ? { target: document, capture: top.blocksInput } : null
  if (installed) document.addEventListener('keydown', handleModalLayerKeydown, installed.capture)
}

function liveLayers(): readonly ModalInputLayer[] {
  if (layers.length === 0) return layers
  const event = dispatchingEvent()
  layers = layers.filter((layer) => !layer.closedDuring || layer.closedDuring === event)
  return layers
}

function pushLayer(
  covers: Element | null,
  handlers: ModalInputLayerHandlers | undefined,
  blocksInput: boolean,
): ModalInputLayerHandle {
  const layer: ModalInputLayer = { covers, handlers, blocksInput, closedDuring: null }
  // 稳定排序保留各自的打开顺序。父组件的 layout effect 晚于子组件也不能把宫格压到灯箱上。
  layers = [...liveLayers(), layer].sort((a, b) => Number(a.blocksInput) - Number(b.blocksInput))
  syncKeydownListener()
  if (blocksInput) {
    for (const listener of [...openedListeners]) listener(covers)
  }
  notifyLayersChanged()
  let closed = false
  return {
    isTop: () => topLayer() === layer,
    close: () => {
      if (closed) return
      closed = true
      layer.closedDuring = dispatchingEvent()
      if (!layer.closedDuring) layers = layers.filter((candidate) => candidate !== layer)
      syncKeydownListener()
      notifyLayersChanged()
    },
  }
}

const layerCovers = (layer: ModalInputLayer, target: Element | null): boolean => !layer.covers || Boolean(target && layer.covers.contains(target))

export function openModalInputLayer(
  covers: Element | null = null,
  handlers?: ModalInputLayerHandlers,
): ModalInputLayerHandle {
  return pushLayer(covers, handlers, true)
}

/**
 * 登记一个非模态的 Escape / 方向键处理层（如挂在节点下的裁剪条、版本宫格、右键菜单、参数浮层）。
 * 它不盖住工作区快捷键、不让宿主写 inert、不打断正在进行的手势，但和模态层共用同一个栈与唯一
 * document keydown 派发器：上面叠着模态时 Esc 只关模态；它自己关掉的那一拍也受 closedDuring 保护。
 */
export function openModalEscapeHandler(handlers: ModalInputLayerHandlers): ModalInputLayerHandle {
  return pushLayer(null, handlers, false)
}

/** 这个元素现在是不是被某个开着的模态盖住了。 */
export function modalInputLayerCovers(element: Element): boolean {
  return liveLayers().some((layer) => layer.blocksInput && layerCovers(layer, element))
}

/**
 * 这一块此刻有没有被一层「点名盖住某一格」的模态盖着：给那一格的宿主算 inert 用，宿主写在 JSX 上，全仓只此一处来源。
 *
 * 只认点名了区域的层（covers 非空，今天是画布格上的三个灯箱）：它们 portal 进那一格、没有焦点陷阱，下面的东西得由宿主变成不可交互。
 * 整窗层（covers = null）是自带遮罩和焦点陷阱的弹层，不靠宿主 inert，这里不算。
 * 层一关就不算，不等上面那一拍：那一拍是让同一个按键别再落到下面；inert 要在关的那一刻摘，关闭只通知这一次。
 */
export function useRegionCoveredByModalInputLayer(region: Element | null): boolean {
  const covered = (): boolean => Boolean(region) && layers.some((layer) => layer.blocksInput && !layer.closedDuring && layer.covers !== null && layerCovers(layer, region))
  return React.useSyncExternalStore(subscribeLayersChanged, covered, covered)
}

/** 响应式覆盖判定（整窗层或区域层盖住 target 即为真；target 为 null 仍响应整窗层），供需要解绑监听的原语用。 */
export function useModalInputLayerCovers(target: Element | null): boolean {
  const covered = (): boolean => layers.some((layer) => layer.blocksInput && !layer.closedDuring && layerCovers(layer, target))
  return React.useSyncExternalStore(subscribeLayersChanged, covered, covered)
}

/** 有新层打开的那一刻（层已经在栈里）：给「盖住了就打断手势」用。 */
export function onModalInputLayerOpened(listener: (covers: Element | null) => void): () => void {
  openedListeners.add(listener)
  return () => { openedListeners.delete(listener) }
}

/**
 * 宿主登记：opened 为真时这一层在栈里。返回的函数引用稳定，回答「我是不是最上面那层」。
 * 用 layout effect：提交的同一拍生效，弹层画出来之后的第一个按键就不会漏下去。
 *
 * handlers（可选）：登记本层的 onEscape / onArrow / canHandle，由本模块唯一的 document keydown 监听
 * 统一派给栈顶层。引用保存在 ref 里，调用方传内联闭包也不会导致 effect 重跑、监听抖动或重抢焦点。
 *
 * 点名盖住一格的层还管还焦点：那一格的宿主按 useRegionCoveredByModalInputLayer 写 inert，格里原来有焦点的元素（打开它的那个按钮）
 * 随之失焦。层一关就还回去——只在焦点掉到了 body 时还，不抢用户已经挪走的焦点；放进微任务，等宿主重渲摘掉 inert 之后，
 * 不然焦点打在还 inert 的原处又落回 body。三个灯箱都走这里，不各写一份。整窗层自带焦点陷阱和归还，这里不管。
 */
export function useModalInputLayer(
  opened: boolean,
  covers: Element | null = null,
  handlers?: ModalInputLayerHandlers,
): () => boolean {
  const handleRef = React.useRef<ModalInputLayerHandle | null>(null)
  const handlersRef = React.useRef<ModalInputLayerHandlers | undefined>(handlers)
  handlersRef.current = handlers
  React.useLayoutEffect(() => {
    if (!opened) return undefined
    const returnFocusTo = covers && document.activeElement instanceof HTMLElement ? document.activeElement : null
    const dispatchedHandlers: ModalInputLayerHandlers = {
      get canHandle() { return handlersRef.current?.canHandle },
      get onEscape() { return handlersRef.current?.onEscape },
      get onArrow() { return handlersRef.current?.onArrow },
    }
    const handle = openModalInputLayer(covers, dispatchedHandlers)
    handleRef.current = handle
    return () => {
      handle.close()
      if (handleRef.current === handle) handleRef.current = null
      if (returnFocusTo) {
        queueMicrotask(() => {
          const active = document.activeElement
          if (!active || active === document.body) returnFocusTo.focus()
        })
      }
    }
  }, [opened, covers])
  return React.useCallback(() => handleRef.current?.isTop() ?? false, [])
}

/**
 * 非模态宿主登记 Escape / 方向键处理（引用存在 ref 里，内联回调不会重跑 effect）。
 * 不阻断工作区快捷键、不写 inert、不打断手势；只在自己位于栈顶时由本模块唯一监听派发。
 */
export function useModalEscapeHandler(active: boolean, handlers: ModalInputLayerHandlers): void {
  const handlersRef = React.useRef<ModalInputLayerHandlers>(handlers)
  handlersRef.current = handlers
  React.useLayoutEffect(() => {
    if (!active) return undefined
    const handle = openModalEscapeHandler({
      get canHandle() { return handlersRef.current.canHandle },
      get onEscape() { return handlersRef.current.onEscape },
      get onArrow() { return handlersRef.current.onArrow },
    })
    return () => { handle.close() }
  }, [active])
}
