import React from 'react'
import { useDismiss, useFloating, useInteractions } from '@floating-ui/react'

/**
 * Global Portal layer contract.
 *
 * Portals are siblings under document.body, so React ownership does not determine which
 * surface is on top. Keep the ordered tiers here and make every global overlay consume them.
 *
 * `shellChrome` is the floor of the scale: the shell's own top bar / rail (Mantine AppShell, wired in
 * theme/nomiTheme.ts). Every other tier sits above it. A hand-written number on any `position: fixed` layer,
 * or any hand-written number >= this floor, bypasses the scale (2026-10-27: the splash wrote `z-[60]`, the
 * AppShell header kept Mantine's default 100, and the header was painted over the splash's skip button);
 * `pnpm run check:tokens` class 9 (scripts/lib/overlayZScan.mjs) enforces it. Numbers below the floor on
 * non-fixed elements are component-local stacking and are not part of the scale.
 */
export const NOMI_OVERLAY_Z_INDEX = {
  shellChrome: 100,
  floatingPanel: 4000,
  applicationModal: 9000,
  dialog: 9100,
  popover: 9200,
  confirmation: 9300,
  feedback: 2147483647,
} as const

export type NomiOverlayLayer = keyof typeof NOMI_OVERLAY_Z_INDEX

/** camelCase 层名 → kebab（`applicationModal` → `application-modal`）。CSS 变量名与 Tailwind 类名共用。 */
function overlayLayerToken(layer: NomiOverlayLayer): string {
  return layer.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`)
}

export function overlayZIndexCssVar(layer: NomiOverlayLayer): string {
  return `--nomi-z-${overlayLayerToken(layer)}`
}

/**
 * `:root` 上的镜像（由 tailwind.config.ts 的 addBase 注入）。
 *
 * 为什么要它：Tailwind 默认 `zIndex` 刻度只到 50，而本仓的层级契约是 4000–9300，
 * className 侧**没有合法出口**——于是画布里五处浮层只能硬写 `z-[9999]`/`z-[10000]`，
 * 结果全部压过 `dialog: 9100` 的花钱确认卡（2026-09-07 实测）。这不是懒，是没得选。
 * 数字仍只有 `NOMI_OVERLAY_Z_INDEX` 一份，CSS 变量与 Tailwind 刻度都从它派生（禁止两处各写一遍）。
 */
export const NOMI_OVERLAY_Z_INDEX_CSS_VARS: Record<string, string> = Object.fromEntries(
  (Object.keys(NOMI_OVERLAY_Z_INDEX) as NomiOverlayLayer[]).map((layer) => [
    overlayZIndexCssVar(layer),
    String(NOMI_OVERLAY_Z_INDEX[layer]),
  ]),
)

/** Tailwind `theme.extend.zIndex`：`z-dialog` / `z-confirmation` / `z-floating-panel` … */
export const NOMI_OVERLAY_Z_INDEX_TAILWIND_SCALE: Record<string, string> = Object.fromEntries(
  (Object.keys(NOMI_OVERLAY_Z_INDEX) as NomiOverlayLayer[]).map((layer) => [
    overlayLayerToken(layer),
    `var(${overlayZIndexCssVar(layer)})`,
  ]),
)

function highestLayerZIndex(element: Element): number {
  let current: Element | null = element
  let highest = 0
  while (current) {
    const value = Number.parseInt(window.getComputedStyle(current).zIndex || '0', 10)
    if (Number.isFinite(value)) highest = Math.max(highest, value)
    current = current.parentElement
  }
  return highest
}

const OPEN_ESCAPE_POPUP_SELECTOR = [
  '[role="listbox"]',
  '[role="menu"]',
  '[data-nomi-escape-layer="true"]',
].join(', ')

const ESCAPE_OWNING_TARGET_SELECTOR = [
  '[data-mantine-stop-propagation="true"]',
  '[data-nomi-escape-owner="true"]',
].join(', ')

export type SettingsEscapeOwnership = {
  dialogAbove: boolean
  openPopup: boolean
  targetOwnsEscape: boolean
  targetWasRemoved: boolean
}

export function shouldYieldSettingsEscape(ownership: SettingsEscapeOwnership): boolean {
  return ownership.dialogAbove || ownership.openPopup || ownership.targetOwnsEscape || ownership.targetWasRemoved
}

function isVisiblyOpen(element: HTMLElement): boolean {
  if (element.hidden || element.getClientRects().length === 0) return false
  const style = window.getComputedStyle(element)
  return style.display !== 'none' && style.visibility !== 'hidden'
}

function isPopupAtOrAboveDialog(candidate: HTMLElement, dialog: HTMLElement): boolean {
  if (dialog.contains(candidate)) return true
  const candidateLayer = highestLayerZIndex(candidate)
  const ownLayer = highestLayerZIndex(dialog)
  if (candidateLayer !== ownLayer) return candidateLayer > ownLayer
  return Boolean(dialog.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_FOLLOWING)
}

/** Settings owns Escape only when no later Portal dialog is visually above it. */
export function hasOpenDialogAbove(dialog: HTMLElement): boolean {
  const ownLayer = highestLayerZIndex(dialog)
  return [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].some((candidate) => {
    if (candidate === dialog || candidate.getClientRects().length === 0) return false
    const candidateLayer = highestLayerZIndex(candidate)
    if (candidateLayer !== ownLayer) return candidateLayer > ownLayer
    return Boolean(dialog.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_FOLLOWING)
  })
}

// React 捕获时记住编辑器和菜单，避免目标处理按键、卸载后误关设置。失焦时由栈顶派发器直接在冒泡期判断。
export function useSettingsEscape(ref: React.RefObject<HTMLElement | null>, onEscape: (dialog: HTMLElement) => void) {
  const delegated = React.useRef(new WeakSet<KeyboardEvent>())
  const activeDialog = () => ref.current?.closest<HTMLElement>('[role="dialog"]')
  const shouldYield = (dialog: HTMLElement, target: EventTarget | null): boolean => shouldYieldSettingsEscape({
    dialogAbove: hasOpenDialogAbove(dialog),
    targetOwnsEscape: target instanceof Element && Boolean(target.closest(ESCAPE_OWNING_TARGET_SELECTOR)),
    targetWasRemoved: target instanceof Node && !target.isConnected,
    openPopup: [...document.querySelectorAll<HTMLElement>(OPEN_ESCAPE_POPUP_SELECTOR)].some(
      (candidate) => isVisiblyOpen(candidate) && isPopupAtOrAboveDialog(candidate, dialog),
    ),
  })
  return {
    onKeyDownCapture(event: React.KeyboardEvent) {
      if (event.key !== 'Escape') return
      const dialog = activeDialog()
      if (dialog && shouldYield(dialog, event.target)) delegated.current.add(event.nativeEvent)
    },
    onEscapeBubble(event: KeyboardEvent) {
      const dialog = activeDialog()
      if (!dialog || delegated.current.has(event) || shouldYield(dialog, event.target)) return
      event.stopPropagation()
      event.preventDefault()
      onEscape(dialog)
    },
  }
}

// Mantine 在挂载时就插入 portal，文档顺序不代表归属。展开的触发器或 aria-controls 才能认出自己的下拉。
function ownsOpenPopup(surface: HTMLElement, popup: HTMLElement): boolean {
  if (surface.contains(popup)) return true
  if (surface.querySelector('[aria-expanded="true"]')) return true
  const id = popup.id
  return Boolean(id && surface.querySelector(`[aria-controls="${CSS.escape(id)}"]`))
}

/** Portal 菜单不在浮层 DOM 里。点自己的菜单或更高的弹层时，不能先卸载浮层、丢掉选项提交。 */
export function isInsidePopupAbove(surface: HTMLElement, target: EventTarget | null): boolean {
  const element = target instanceof Element ? target : null
  if (!element) return false
  const popup = element.closest<HTMLElement>(OPEN_ESCAPE_POPUP_SELECTOR)
  return popup !== null && (ownsOpenPopup(surface, popup) || isPopupAtOrAboveDialog(popup, surface))
}

/** 有没有一层「我自己弹出来的」下拉/菜单正开着——开着就该由它先吃掉 Escape。 */
export function hasOpenPopupAbove(surface: HTMLElement): boolean {
  return [...document.querySelectorAll<HTMLElement>(OPEN_ESCAPE_POPUP_SELECTOR)].some(
    (candidate) => isVisiblyOpen(candidate)
      && candidate !== surface
      && !surface.contains(candidate)
      && (ownsOpenPopup(surface, candidate) || isPopupAtOrAboveDialog(candidate, surface)),
  )
}

type BoundaryElementTarget = HTMLElement | null | React.RefObject<HTMLElement | null>

function resolveBoundaryElement(target: BoundaryElementTarget | undefined): HTMLElement | null {
  if (!target) return null
  if ('current' in target) return target.current
  return target
}

export type UseFloatingOutsideDismissOptions = {
  open: boolean
  onDismiss: () => void
  floating?: BoundaryElementTarget
  reference?: BoundaryElementTarget
  /**
   * 额外属于当前浮层逻辑边界的目标（如附加触发钮、更高层 Portal 弹层或挂载前空帧保护）；
   * 返回 true 代表「点在自己身上」，本次按下不收起。
   */
  isInside?: (target: EventTarget | null, event: MouseEvent) => boolean
}

export type FloatingOutsideDismissBinding = {
  setFloating: (node: HTMLElement | null) => void
  setReference: (node: HTMLElement | null) => void
  getFloatingProps: ReturnType<typeof useInteractions>['getFloatingProps']
  getReferenceProps: ReturnType<typeof useInteractions>['getReferenceProps']
}

/**
 * 浮层「点外面就收」共用交互契约（底层由 `@floating-ui/react` 的 `useFloating` + `useDismiss` 承担）。
 *
 * 固定 `outsidePressEvent: 'pointerdown'` + `capture.outsidePress: true`：
 * 画布平移面 `d3-zoom` 在 `mousedown` 上 `stopImmediatePropagation`，节点卡片在冒泡 `pointerdown` 上 `stopPropagation`，
 * 捕获阶段 `pointerdown` 在它们之前结算；Escape 仍归各浮层自己的层级规则（`escapeKey: false`）。
 */
export function useFloatingOutsideDismiss({
  open,
  onDismiss,
  floating,
  reference,
  isInside,
}: UseFloatingOutsideDismissOptions): FloatingOutsideDismissBinding {
  const onDismissRef = React.useRef(onDismiss)
  onDismissRef.current = onDismiss

  const { refs, context } = useFloating({
    open,
    onOpenChange: (nextOpen, _event, reason) => {
      if (!nextOpen && reason === 'outside-press') {
        onDismissRef.current()
      }
    },
  })

  const { setFloating, setReference } = refs
  React.useLayoutEffect(() => {
    if (!open) {
      setFloating(null)
      setReference(null)
      return
    }
    setFloating(resolveBoundaryElement(floating))
    setReference(resolveBoundaryElement(reference))
  }, [open, floating, reference, setFloating, setReference])

  const dismiss = useDismiss(context, {
    enabled: open,
    escapeKey: false,
    referencePress: false,
    outsidePressEvent: 'pointerdown',
    capture: { outsidePress: true },
    outsidePress: (event) => {
      const target = event.target
      const floatingEl = resolveBoundaryElement(floating)
      const referenceEl = resolveBoundaryElement(reference)
      if (target instanceof Node && (floatingEl?.contains(target) || referenceEl?.contains(target))) {
        return false
      }
      if (isInside?.(target, event)) {
        return false
      }
      return true
    },
  })

  const { getFloatingProps, getReferenceProps } = useInteractions([dismiss])
  return { setFloating, setReference, getFloatingProps, getReferenceProps }
}
