/* eslint-disable react-refresh/only-export-components */
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import i18n from '../../../i18n'
import { IconBrowser, IconBrush, IconDots, IconPalette, IconWorld } from '../../../vendor/tablerIcons'
import { WorkbenchIconButton, WorkbenchMenu, WORKBENCH_MENU_TRIGGER_OPEN_CLASS } from '../../../design'
import type { DesktopBrowserAssetOverlayCaptureRequest, DesktopBrowserPromptCaptureEvent, DesktopBrowserResourceCaptureEvent, DesktopBrowserViewBounds } from '../../../desktop/bridge'
import { cn } from '../../../utils/cn'
import { BROWSER_PROMPT_EXTRACTION_MODE_LABEL_KEYS, type BrowserPromptExtractionMode } from '../prompt/browserPromptExtraction'
import type { BrowserAssetPromptCaptureRequest } from '../popover/NomiBrowserAssetPopover'
import type { FloatingWindowBoundsRect } from '../window/useResizableFloatingWindow'

export type NomiBrowserDialogProps = {
  opened: boolean
  onClose: () => void
}

export type BrowserTab = {
  id: string
  viewId: number | null
  title: string
  url: string
  favicon?: string
  canGoBack: boolean
  canGoForward: boolean
  loading: boolean
}

export type BrowserBookmark = {
  id: string
  title: string
  url: string
  favicon?: string
  createdAt: number
}

export type BrowserTabContextMenu = {
  tabId: string
  x: number
  y: number
}

export type BrowserBookmarkContextMenu = {
  bookmarkId: string
  x: number
  y: number
}

export type BrowserPromptModePickerState = {
  x: number
  y: number
  tab: BrowserTab
}

export type ViewportRect = {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export type BrowserCaptureFlyoutRect = {
  left: number
  top: number
  width: number
  height: number
}

export type BrowserCaptureFlyout = {
  id: string
  url: string
  mediaType: 'image' | 'video'
  sourceRect: BrowserCaptureFlyoutRect
  targetRect: BrowserCaptureFlyoutRect
}

export const TAB_LIMIT = 30
const BOOKMARKS_STORAGE_KEY = 'nomi.browser.bookmarks.v1'
const CAPTURE_FLYOUT_MAX_WIDTH = 220
const CAPTURE_FLYOUT_MAX_HEIGHT = 160
const CAPTURE_FLYOUT_TARGET_WIDTH = 96
export const BROWSER_VIEW_POPOVER_GAP = 10
const BROWSER_ASSET_POPOVER_FALLBACK_WIDTH = 520
const BROWSER_ASSET_POPOVER_FALLBACK_HEIGHT = 620
const BROWSER_ASSET_POPOVER_FALLBACK_MARGIN = 18
export const PROMPT_MODE_PICKER_WIDTH = 224
export const PROMPT_MODE_PICKER_MARGIN = 8
export const PROMPT_MODE_PICKER_ESTIMATED_HEIGHT = 142
export const USE_NATIVE_BROWSER_ASSET_OVERLAY = true

const DEFAULT_BOOKMARKS: BrowserBookmark[] = [
  {
    id: 'default-nomi',
    title: i18n.t('browserAssets.sites.nomiOfficial'),
    url: 'http://nomiaqm.com/',
    createdAt: 1,
  },
]

export const MATERIAL_SITE_SHORTCUTS = [
  { name: 'pinterest', url: 'https://www.pinterest.com/' },
  { name: 'film-grab', url: 'https://film-grab.com/' },
  { name: 'genery', url: 'https://genery.io/' },
  { name: 'behance', url: 'https://www.behance.net/' },
] as const

// 创作参考类快捷站点——空态页网格。8 张卡是最舒服的 4×2 密度：太少显得空，太多变站点堆。
// label/labelKey：拉丁站名直接显示；小红书等需本地化的走 labelKey。hintKey 恒为 i18n 键，渲染处 t()。
export type BrowserStartShortcut = {
  label: string
  labelKey?: string
  url: string
  hintKey: string
}
export const BROWSER_START_SHORTCUTS: readonly BrowserStartShortcut[] = [
  { label: 'Pinterest', url: 'https://www.pinterest.com/', hintKey: 'browserAssets.sites.pinterestHint' },
  { label: 'Behance', url: 'https://www.behance.net/', hintKey: 'browserAssets.sites.behanceHint' },
  { label: 'Dribbble', url: 'https://dribbble.com/', hintKey: 'browserAssets.sites.dribbbleHint' },
  { label: 'ArtStation', url: 'https://www.artstation.com/', hintKey: 'browserAssets.sites.artstationHint' },
  { label: 'Xiaohongshu', labelKey: 'browserAssets.sites.xiaohongshu', url: 'https://www.xiaohongshu.com/', hintKey: 'browserAssets.sites.xiaohongshuHint' },
  { label: 'YouTube', url: 'https://www.youtube.com/', hintKey: 'browserAssets.sites.youtubeHint' },
  { label: 'Film Grab', url: 'https://film-grab.com/', hintKey: 'browserAssets.sites.filmGrabHint' },
  { label: 'X', url: 'https://x.com/', hintKey: 'browserAssets.sites.xHint' },
]

export const TOOL_BUTTON_CLASS = cn(
  'inline-grid size-8 shrink-0 place-items-center rounded-nomi-sm border-0 bg-transparent',
  'cursor-pointer text-nomi-ink-60 transition-[background,color] duration-nomi-fast ease-nomi-fast',
  'hover:bg-nomi-ink-05 hover:text-nomi-ink disabled:cursor-default disabled:text-nomi-ink-20 disabled:hover:bg-transparent',
)

export const TAB_CONTEXT_MENU_WIDTH = 176
const TAB_CONTEXT_MENU_MARGIN = 8
export const TAB_CONTEXT_MENU_ITEM_CLASS = cn(
  'flex h-9 w-full items-center gap-2 rounded-nomi-sm border-0 bg-transparent px-2.5 text-left',
  'cursor-pointer text-body-sm text-nomi-ink transition-[background,color] duration-nomi-fast ease-nomi-fast',
  'hover:bg-nomi-ink-05 disabled:cursor-default disabled:text-nomi-ink-30 disabled:hover:bg-transparent',
)

/** 浏览器浮窗贴在 40px 合一顶栏下沿（项目内与项目库同一条，10-08 外壳重设计）。 */
const BROWSER_DIALOG_TOP_ANCHOR_SELECTORS = ['[data-shell-topbar]']

export function createTabId(): string {
  return `browser-tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function createBlankTab(): BrowserTab {
  return {
    id: createTabId(),
    viewId: null,
    title: i18n.t('browserAssets.newTab'),
    url: '',
    canGoBack: false,
    canGoForward: false,
    loading: false,
  }
}

export function readBookmarks(): BrowserBookmark[] {
  if (typeof window === 'undefined') return DEFAULT_BOOKMARKS
  try {
    const raw = window.localStorage.getItem(BOOKMARKS_STORAGE_KEY)
    if (!raw) return DEFAULT_BOOKMARKS
    const parsed = JSON.parse(raw) as BrowserBookmark[]
    if (!Array.isArray(parsed)) return DEFAULT_BOOKMARKS
    return parsed.filter(
      (bookmark) => bookmark && typeof bookmark.url === 'string' && typeof bookmark.title === 'string',
    )
  } catch {
    return DEFAULT_BOOKMARKS
  }
}

export function writeBookmarks(bookmarks: BrowserBookmark[]): void {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(bookmarks))
}

export function clampTabContextMenuPosition(x: number, y: number, itemCount: number): { x: number; y: number } {
  if (typeof window === 'undefined') return { x, y }
  const estimatedHeight = tabContextMenuEstimatedHeight(itemCount)
  return {
    x: Math.min(
      Math.max(TAB_CONTEXT_MENU_MARGIN, x),
      window.innerWidth - TAB_CONTEXT_MENU_WIDTH - TAB_CONTEXT_MENU_MARGIN,
    ),
    y: Math.min(Math.max(TAB_CONTEXT_MENU_MARGIN, y), window.innerHeight - estimatedHeight - TAB_CONTEXT_MENU_MARGIN),
  }
}

function tabContextMenuEstimatedHeight(itemCount: number): number {
  return itemCount * 36 + 16 + (itemCount > 2 ? 9 : 0)
}

export function toViewportRect(rect: DOMRect): ViewportRect {
  return {
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
  }
}

export function browserBoundsFromRect(rect: ViewportRect): DesktopBrowserViewBounds {
  return {
    x: Math.round(rect.left),
    y: Math.round(rect.top),
    width: Math.max(0, Math.round(rect.width)),
    height: Math.max(0, Math.round(rect.height)),
  }
}

export function sameBrowserViewBounds(
  left: DesktopBrowserViewBounds | null | undefined,
  right: DesktopBrowserViewBounds | null | undefined,
): boolean {
  if (left === right) return true
  if (!left || !right) return false
  return (
    left.x === right.x &&
    left.y === right.y &&
    left.width === right.width &&
    left.height === right.height
  )
}

export function clampNumber(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.min(Math.max(value, min), max)
}

export function viewportRectFromEdges(left: number, top: number, right: number, bottom: number): ViewportRect | null {
  const width = Math.max(0, right - left)
  const height = Math.max(0, bottom - top)
  if (width < 1 || height < 1) return null
  return { left, top, right, bottom, width, height }
}

function intersectViewportRects(
  left: ViewportRect,
  right: Pick<ViewportRect, 'left' | 'top' | 'right' | 'bottom'>,
): ViewportRect | null {
  return viewportRectFromEdges(
    Math.max(left.left, right.left),
    Math.max(left.top, right.top),
    Math.min(left.right, right.right),
    Math.min(left.bottom, right.bottom),
  )
}

export function createFallbackAssetPopoverRect(containerRect: ViewportRect): FloatingWindowBoundsRect {
  const width = Math.min(
    BROWSER_ASSET_POPOVER_FALLBACK_WIDTH,
    Math.max(1, containerRect.width - BROWSER_ASSET_POPOVER_FALLBACK_MARGIN * 2),
  )
  const height = Math.min(
    BROWSER_ASSET_POPOVER_FALLBACK_HEIGHT,
    Math.max(1, containerRect.height - BROWSER_ASSET_POPOVER_FALLBACK_MARGIN * 2),
  )
  const left = clampNumber(
    containerRect.right - width - BROWSER_ASSET_POPOVER_FALLBACK_MARGIN,
    containerRect.left,
    containerRect.right - width,
  )
  const top = clampNumber(
    containerRect.top + BROWSER_ASSET_POPOVER_FALLBACK_MARGIN,
    containerRect.top,
    containerRect.bottom - height,
  )
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
  }
}

export function browserViewRectAroundPopover(
  containerRect: ViewportRect,
  popoverRect: FloatingWindowBoundsRect | null,
  gap = BROWSER_VIEW_POPOVER_GAP,
): ViewportRect | null {
  if (!popoverRect) return containerRect
  const intersection = intersectViewportRects(containerRect, popoverRect)
  if (!intersection) return containerRect

  const candidates = [
    viewportRectFromEdges(containerRect.left, containerRect.top, intersection.left - gap, containerRect.bottom),
    viewportRectFromEdges(intersection.right + gap, containerRect.top, containerRect.right, containerRect.bottom),
    viewportRectFromEdges(containerRect.left, containerRect.top, containerRect.right, intersection.top - gap),
    viewportRectFromEdges(containerRect.left, intersection.bottom + gap, containerRect.right, containerRect.bottom),
  ].filter((rect): rect is ViewportRect => Boolean(rect))

  if (candidates.length === 0) return null
  return candidates.reduce((best, candidate) =>
    candidate.width * candidate.height > best.width * best.height ? candidate : best,
  )
}

export function measureBrowserDialogTopOffset(): number {
  if (typeof document === 'undefined') return 0
  for (const selector of BROWSER_DIALOG_TOP_ANCHOR_SELECTORS) {
    const node = document.querySelector(selector)
    if (!(node instanceof HTMLElement)) continue
    const rect = node.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) return Math.max(0, Math.round(rect.bottom))
  }
  return 0
}

export function fitCaptureFlyoutSourceRect(rect: BrowserCaptureFlyoutRect): BrowserCaptureFlyoutRect {
  const width = Math.max(24, rect.width)
  const height = Math.max(24, rect.height)
  const scale = Math.min(1, CAPTURE_FLYOUT_MAX_WIDTH / width, CAPTURE_FLYOUT_MAX_HEIGHT / height)
  const nextWidth = Math.round(width * scale)
  const nextHeight = Math.round(height * scale)
  return {
    left: Math.round(rect.left + (width - nextWidth) / 2),
    top: Math.round(rect.top + (height - nextHeight) / 2),
    width: nextWidth,
    height: nextHeight,
  }
}

export function fallbackCaptureFlyoutSourceRect(node: HTMLElement | null): BrowserCaptureFlyoutRect | null {
  if (!node) return null
  const rect = node.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null
  const width = Math.min(120, Math.max(72, rect.width * 0.18))
  const height = Math.round(width * 0.64)
  return {
    left: Math.round(rect.left + rect.width / 2 - width / 2),
    top: Math.round(rect.top + rect.height / 2 - height / 2),
    width: Math.round(width),
    height,
  }
}

export function captureFlyoutTargetRectFromPopover(rect: FloatingWindowBoundsRect | null): BrowserCaptureFlyoutRect | null {
  if (!rect || rect.width <= 0 || rect.height <= 0) return null
  const width = Math.round(clampNumber(CAPTURE_FLYOUT_TARGET_WIDTH, 52, Math.max(52, rect.width - 32)))
  const height = Math.round(width * 0.64)
  const left = Math.round(rect.left + clampNumber(rect.width * 0.08, 12, 28))
  const preferredTop = rect.top + clampNumber(rect.height * 0.3, 94, 132)
  const top = Math.round(clampNumber(preferredTop, rect.top + 64, rect.bottom - height - 14))
  return { left, top, width, height }
}

export function sameBoundsRect(left: FloatingWindowBoundsRect | null, right: FloatingWindowBoundsRect | null): boolean {
  if (left === right) return true
  if (!left || !right) return false
  return (
    Math.round(left.left) === Math.round(right.left) &&
    Math.round(left.top) === Math.round(right.top) &&
    Math.round(left.right) === Math.round(right.right) &&
    Math.round(left.bottom) === Math.round(right.bottom) &&
    Math.round(left.width) === Math.round(right.width) &&
    Math.round(left.height) === Math.round(right.height)
  )
}

export function canDownloadFromBrowserView(url: string): boolean {
  return /^(https?:\/\/|blob:)/i.test(url)
}

export function TabFavicon({ tab }: { tab: BrowserTab }): JSX.Element {
  // 应用 CSP img-src 只放行 https:/data:/blob:——http favicon 一律不发起请求，直接回退。
  const loadable = Boolean(tab.favicon && /^(https:|data:|blob:)/i.test(tab.favicon))
  const [broken, setBroken] = React.useState(false)
  // 换标签页/换 URL 时重置失败态，让新 favicon 有机会加载。
  React.useEffect(() => { setBroken(false) }, [tab.favicon])
  if (loadable && !broken) {
    return (
      <img
        src={tab.favicon}
        alt=""
        className="size-4 rounded-nomi-sm"
        draggable={false}
        // favicon 常 404/被拦——加载失败必须回退世界图标，否则显示成裂图(用户 2026-07-13 抓出)。
        onError={() => setBroken(true)}
      />
    )
  }
  if (!tab.url) return <IconBrowser size={15} stroke={1.7} aria-hidden="true" />
  return <IconWorld size={15} stroke={1.7} aria-hidden="true" />
}

export function overlayCaptureRequestFromBrowserEvent(
  event: Extract<DesktopBrowserResourceCaptureEvent, { ok: true }>,
): DesktopBrowserAssetOverlayCaptureRequest {
  return {
    requestId: `browser-capture-${event.viewId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    url: event.url,
    mediaType: event.mediaType,
    title: event.title || event.pageTitle || undefined,
    fileName: event.fileName || undefined,
    sourceRect: event.sourceRect,
  }
}

export function promptCaptureRequestFromBrowserEvent(
  event: Extract<DesktopBrowserPromptCaptureEvent, { ok: true }>,
): BrowserAssetPromptCaptureRequest {
  return {
    requestId: `browser-prompt-image-${event.viewId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    sourceType: 'image',
    extractionMode: event.extractionMode === 'style' ? 'style' : 'replicate',
    viewId: event.viewId,
    sourceUrl: event.url,
    title: event.title || event.pageTitle || i18n.t('browserAssets.imagePromptCategory'),
    fileName: event.fileName || undefined,
    pageUrl: event.pageUrl || undefined,
    pageTitle: event.pageTitle || undefined,
    referenceImages: [
      {
        url: event.url,
        title: event.title || event.pageTitle || undefined,
        sourceUrl: event.url,
      },
    ],
  }
}

export function PromptModeOption({
  mode,
  onSelect,
}: {
  mode: BrowserPromptExtractionMode
  onSelect: (mode: BrowserPromptExtractionMode) => void
}): JSX.Element {
  const styleMode = mode === 'style'
  const Icon = styleMode ? IconPalette : IconBrush
  return (
    <button
      type="button"
      className="flex w-full cursor-pointer items-start gap-2 rounded-nomi-sm border-0 bg-transparent p-2 text-left text-caption text-nomi-ink-80 transition-colors hover:bg-nomi-ink-05 hover:text-nomi-ink"
      role="menuitem"
      onClick={() => onSelect(mode)}
    >
      <span
        className={cn(
          'mt-0.5 grid size-7 shrink-0 place-items-center rounded-pill',
          styleMode ? 'bg-nomi-accent-soft text-nomi-accent' : 'bg-nomi-ink-05 text-nomi-ink-60',
        )}
      >
        <Icon size={15} stroke={1.8} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold leading-[1.25] text-nomi-ink">
          {i18n.t(BROWSER_PROMPT_EXTRACTION_MODE_LABEL_KEYS[mode])}
        </span>
        <span className="mt-0.5 block text-micro leading-snug text-nomi-ink-40">
          {styleMode
            ? i18n.t('browserAssets.extraction.styleDescription')
            : i18n.t('browserAssets.extraction.replicateDescription')}
        </span>
      </span>
    </button>
  )
}

export type BrowserBookmarkOverflowMenuProps = {
  bookmarks: readonly BrowserBookmark[]
  onOpenChange?: (open: boolean) => void
  onOpenBookmark: (url: string) => void
  onRenameBookmark?: (bookmark: BrowserBookmark) => void
  onRemoveBookmark?: (bookmarkId: string) => void
}

export function BrowserBookmarkOverflowMenu({
  bookmarks,
  onOpenChange,
  onOpenBookmark,
  onRenameBookmark,
  onRemoveBookmark,
}: BrowserBookmarkOverflowMenuProps): React.ReactElement | null {
  const { t } = useTranslation()
  if (bookmarks.length === 0) return null
  return (
    <WorkbenchMenu
      align="end"
      ariaLabel={t('browserAssets.moreBookmarks')}
      onOpenChange={onOpenChange}
      className="w-[280px]"
      trigger={
        <WorkbenchIconButton
          icon={<IconDots aria-hidden="true" />}
          label={t('browserAssets.moreBookmarks')}
          size="sm"
          className={cn('shrink-0', WORKBENCH_MENU_TRIGGER_OPEN_CLASS)}
        />
      }
      items={() => bookmarks.map((bookmark) => ({
        kind: 'group' as const,
        id: bookmark.id,
        label: bookmark.title,
        labelClassName: 'truncate',
        items: [
          {
            id: `open-${bookmark.id}`,
            label: t('browserAssets.open'),
            onSelect: () => onOpenBookmark(bookmark.url),
          },
          {
            id: `rename-${bookmark.id}`,
            label: t('browserAssets.rename'),
            disabled: !onRenameBookmark,
            onSelect: () => onRenameBookmark?.(bookmark),
          },
          {
            id: `remove-${bookmark.id}`,
            label: t('browserAssets.delete'),
            danger: true,
            disabled: !onRemoveBookmark,
            onSelect: () => onRemoveBookmark?.(bookmark.id),
          },
        ],
      }))}
    />
  )
}
