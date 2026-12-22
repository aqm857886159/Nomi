/**
 * 模态输入层：现在有哪些模态开着、各自盖住哪一块。这件事的唯一 owner。
 *
 * 为什么要有它：工作区面（画布、时间轴、列表、预览）的快捷键都挂在 window / document 上，而键盘事件永远打到焦点元素、
 * 再冒泡到 window。确认框的按钮拿着焦点时按 Delete，画布照样收到、照样删。原生 `inert` 和 `<dialog>.showModal()` 都拦不住
 * window 级监听（Electron 43 实测，docs/plan/2026-10-31-modal-input-priority.md 先查别人第 2 条），只能在监听的共享边界上判断。
 *
 * 开关只来自宿主：持有 opened 状态的组件调 useModalInputLayer 登记，关闭或卸载时撤销。不查 DOM class/role，
 * 同组层按宿主显式传入的 priority（对齐视觉 zIndex）升序排列、再按打开顺序，所以栈顶与视觉叠放顺序恒一致。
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
  /** 视觉层级（如 zIndex）：保证栈顶顺序与 DOM 叠放顺序一致，避免双模态 Escape 死锁。 */
  readonly priority: number
  /** 关掉它的那个事件；还在派发时这层继续算数。 */
  closedDuring: Event | null
}
export type ModalInputLayerHandlers = {
  canHandle?: (event?: KeyboardEvent) => boolean
  onEscape?: (event: KeyboardEvent) => void
  onEscapeCapture?: (event: KeyboardEvent) => void
  onEscapeBubble?: (event: KeyboardEvent) => void
  onArrow?: (delta: -1 | 1, event: KeyboardEvent) => void
  priority?: number
}
export type ModalInputLayerRegistration = ModalInputLayerHandlers & { priority: number }
export type ModalInputLayerHandle = { isTop: () => boolean; close: () => void }

let layers: ModalInputLayer[] = []
const openedListeners = new Set<(covers: Element | null) => void>()
const changeListeners = new Set<() => void>()
let listenersInstalled = false

function notifyLayersChanged(): void { for (const listener of [...changeListeners]) listener() }
function subscribeLayersChanged(listener: () => void): () => void { changeListeners.add(listener); return () => { changeListeners.delete(listener) } }

/** 正在派发的事件：派发器自己记的（React 定更新优先级读的也是它），提交发生在派发途中的微任务里，所以这时还读得到。 */
const dispatchingEvent = (): Event | null => (typeof window === 'undefined' ? null : window.event ?? null)

// 只判断按键是否属于控件。弹层是否打开、谁在上面始终看登记表。
const KEYBOARD_CONTROL_SELECTOR = [
  'input', 'textarea', 'select', '[contenteditable]:not([contenteditable="false"])', '[role="textbox"]',
  '[role="combobox"]', '[role="menu"]', '[role="listbox"]', '[aria-haspopup]:not([aria-haspopup="dialog"]):not([aria-haspopup="false"])[aria-expanded="true"]',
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

function activeKeydownTop(event: KeyboardEvent): ModalInputLayer | undefined {
  if (event.key !== 'Escape' && event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return
  const top = topLayer(event)
  return top?.handlers && !top.closedDuring ? top : undefined
}

function dispatchStandardKey(top: ModalInputLayer, event: KeyboardEvent): void {
  const { key, target } = event
  if (top.blocksInput && target instanceof Element && target.closest(KEYBOARD_CONTROL_SELECTOR)) return
  if (key !== 'Escape' && target instanceof HTMLMediaElement) return
  const handlers = top.handlers
  if (!handlers || (key === 'Escape' ? !handlers.onEscape : !handlers.onArrow)) return
  event.preventDefault()
  event.stopPropagation()
  if (key === 'Escape') handlers.onEscape?.(event)
  else handlers.onArrow?.(key === 'ArrowLeft' ? -1 : 1, event)
}

function handleModalLayerKeydown(event: KeyboardEvent, phase: 'capture' | 'bubble'): void {
  if (phase === 'capture' && !layers.some((layer) => !layer.closedDuring && (layer.handlers?.onEscapeCapture || (layer.blocksInput && !layer.handlers?.onEscapeBubble)))) return
  const top = activeKeydownTop(event)
  if (!top) return
  if (phase === 'capture') {
    if (event.key === 'Escape' && top.handlers?.onEscapeCapture) top.handlers.onEscapeCapture(event)
    // 冒泡型设置页与非模态层物理上只在冒泡期派发，绝不在捕获期抢键。
    if (!top.blocksInput || top.handlers?.onEscapeBubble) return
    dispatchStandardKey(top, event)
    return
  }
  if (event.key === 'Escape' && top.handlers?.onEscapeBubble) return top.handlers.onEscapeBubble(event)
  if (!top.blocksInput) dispatchStandardKey(top, event)
}
const handleCaptureKeydown = (event: KeyboardEvent): void => handleModalLayerKeydown(event, 'capture')
const handleBubbleKeydown = (event: KeyboardEvent): void => handleModalLayerKeydown(event, 'bubble')

// 有层才挂一对捕获/冒泡监听：快照恒在原生 document 捕获期，冒泡回调恒在冒泡期。
function syncKeydownListener(): void {
  if (typeof document === 'undefined') return
  const needed = layers.some((layer) => !layer.closedDuring)
  if (needed === listenersInstalled) return
  listenersInstalled = needed
  if (needed) { document.addEventListener('keydown', handleCaptureKeydown, true); document.addEventListener('keydown', handleBubbleKeydown, false) }
  else { document.removeEventListener('keydown', handleCaptureKeydown, true); document.removeEventListener('keydown', handleBubbleKeydown, false) }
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
  const layer: ModalInputLayer = { covers, handlers, blocksInput, priority: handlers?.priority ?? 0, closedDuring: null }
  // 稳定排序：非模态 < 模态，同组按视觉优先级升序、再按打开顺序（杜绝 zIndex 与栈顶倒挂死锁）。
  layers = [...liveLayers(), layer].sort((a, b) => Number(a.blocksInput) - Number(b.blocksInput) || a.priority - b.priority)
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

export function openModalInputLayer(covers: Element | null = null, handlers?: ModalInputLayerHandlers): ModalInputLayerHandle {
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

// 内联回调始终读最新值，重渲染不重新入栈、不重抢焦点。
function useLayerHandlers(handlers?: ModalInputLayerHandlers): ModalInputLayerHandlers {
  const ref = React.useRef(handlers)
  ref.current = handlers
  return React.useMemo(() => ({
    get canHandle() { return ref.current?.canHandle },
    get onEscape() { return ref.current?.onEscape },
    get onEscapeCapture() { return ref.current?.onEscapeCapture },
    get onEscapeBubble() { return ref.current?.onEscapeBubble },
    get onArrow() { return ref.current?.onArrow },
    get priority() { return ref.current?.priority },
  }), [])
}

/** layout effect 保证第一拍就登记；priority 必填以对齐视觉 zIndex，杜绝栈顶与叠放顺序倒挂。 */
export function useModalInputLayer(opened: boolean, covers: Element | null, handlers: ModalInputLayerRegistration): () => boolean {
  const handleRef = React.useRef<ModalInputLayerHandle | null>(null)
  const dispatchedHandlers = useLayerHandlers(handlers)
  React.useLayoutEffect(() => {
    if (!opened) return undefined
    const returnFocusTo = covers && document.activeElement instanceof HTMLElement ? document.activeElement : null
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
  }, [opened, covers, dispatchedHandlers])
  return React.useCallback(() => handleRef.current?.isTop() ?? false, [])
}

/** 非模态仅参与栈顶按键派发，不拦工作区快捷键、不写 inert、不打断手势。 */
export function useModalEscapeHandler(active: boolean, handlers: ModalInputLayerHandlers): void {
  const dispatchedHandlers = useLayerHandlers(handlers)
  React.useLayoutEffect(() => {
    if (active) return openModalEscapeHandler(dispatchedHandlers).close
  }, [active, dispatchedHandlers])
}
