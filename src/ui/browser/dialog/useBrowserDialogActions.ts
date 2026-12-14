import React from 'react'
import { useTranslation } from 'react-i18next'
import { withProjectAction } from '../../../workbench/project/projectCanvasReadSurface'
import {
  type DesktopBrowserAssetOverlayCaptureRequest,
  type DesktopBrowserAssetOverlayDockMode,
  type DesktopBrowserChromeMenuItem,
  type DesktopBrowserPromptCaptureEvent,
  type DesktopBrowserTextPromptSaveEvent,
} from '../../../desktop/bridge'
import type { DesktopBrowserSurface } from '../../../desktop/bridgeBrowserTypes'
import { notify } from '../../notificationPolicy'
import { browserUrlDisplayTitle, normalizeBrowserInput } from '../browserUrl'
import {
  type BrowserAssetPromptCaptureRequest,
  type BrowserAssetRemoteImportInput,
} from '../popover/NomiBrowserAssetPopover'
import { BROWSER_PROMPT_EXTRACTION_MODE_LABEL_KEYS, type BrowserPromptExtractionMode } from '../prompt/browserPromptExtraction'
import type { NomiBrowserAsset } from '../assets/browserAssetData'
import { addUserPrompt } from '../../../workbench/api/promptLibraryApi'
import { browserAssetFromDesktopAsset } from '../popover/browserAssetPopoverUtils'
import { runBrowserPromptExtractionToLibrary } from '../prompt/browserPromptExtractionRunner'
import type { FloatingWindowBoundsRect } from '../window/useResizableFloatingWindow'
import {
  PROMPT_MODE_PICKER_ESTIMATED_HEIGHT,
  PROMPT_MODE_PICKER_MARGIN,
  PROMPT_MODE_PICKER_WIDTH,
  TAB_CONTEXT_MENU_WIDTH,
  TAB_LIMIT,
  canDownloadFromBrowserView,
  clampNumber,
  clampTabContextMenuPosition,
  createBlankTab,
  createTabId,
  promptCaptureRequestFromBrowserEvent,
  sameBoundsRect,
  writeBookmarks,
  type BrowserBookmark,
  type BrowserBookmarkContextMenu,
  type BrowserPromptModePickerState,
  type BrowserTab,
  type BrowserTabContextMenu,
} from './NomiBrowserDialogModel'

type UseBrowserDialogActionsArgs = {
  activeTab: BrowserTab | null
  activeTabIdRef: React.MutableRefObject<string>
  addressEditingRef: React.MutableRefObject<boolean>
  addressValue: string
  bookmarks: BrowserBookmark[]
  browserBridge: DesktopBrowserSurface | undefined
  openNativeAssetPopover: (captureRequest?: DesktopBrowserAssetOverlayCaptureRequest) => boolean
  setActiveTabId: React.Dispatch<React.SetStateAction<string>>
  setAddressValue: React.Dispatch<React.SetStateAction<string>>
  setBookmarkContextMenu: React.Dispatch<React.SetStateAction<BrowserBookmarkContextMenu | null>>
  setBookmarks: React.Dispatch<React.SetStateAction<BrowserBookmark[]>>
  setBrowserAssetPopoverDockMode: React.Dispatch<React.SetStateAction<DesktopBrowserAssetOverlayDockMode>>
  setBrowserAssetPopoverOpen: (value: boolean) => void
  setBrowserAssetPopoverRect: React.Dispatch<React.SetStateAction<FloatingWindowBoundsRect | null>>
  setBrowserResourceCaptureEnabled: React.Dispatch<React.SetStateAction<boolean>>
  setLastError: (value: string | null) => void
  setMaterialSitesOpen: (value: boolean) => void
  setPromptModePicker: React.Dispatch<React.SetStateAction<BrowserPromptModePickerState | null>>
  setTabContextMenu: React.Dispatch<React.SetStateAction<BrowserTabContextMenu | null>>
  setTabs: React.Dispatch<React.SetStateAction<BrowserTab[]>>
  tabsRef: React.MutableRefObject<BrowserTab[]>
}

export type UseBrowserDialogActionsReturn = {
  closeAllTabs: () => void
  closeTab: (tabId: string) => void
  createTab: (input?: string) => Promise<void>
  handleAddressBlur: () => void
  handleAddressChange: (event: React.ChangeEvent<HTMLInputElement>) => void
  handleAddressFocus: () => void
  handleBrowserAssetPopoverOpenChange: (nextOpen: boolean) => void
  handleBrowserAssetPopoverRectChange: (nextRect: FloatingWindowBoundsRect | null) => void
  importBrowserAssetToAssetPopover: (input: BrowserAssetRemoteImportInput) => Promise<NomiBrowserAsset>
  navigateActiveTab: () => void
  openBookmarkContextMenu: (bookmark: BrowserBookmark, event: React.MouseEvent<HTMLButtonElement>) => void
  openBrowserScreenshotPromptModePicker: (event: React.MouseEvent<HTMLButtonElement>) => void
  openTabContextMenu: (tab: BrowserTab, event: React.MouseEvent<HTMLDivElement>) => void
  removeBookmark: (bookmarkId: string) => void
  renameBookmark: (bookmark: BrowserBookmark) => void
  editingBookmark: { id: string; title: string } | null
  setEditingBookmark: React.Dispatch<React.SetStateAction<{ id: string; title: string } | null>>
  commitBookmarkRename: () => void
  browserFeedback: string
  runBrowserScreenshotPrompt: (mode: BrowserPromptExtractionMode, tabSnapshot: BrowserTab) => void
  saveBookmark: (tab: BrowserTab | null) => void
  toggleBrowserResourceCapture: () => void
}

export function useBrowserDialogActions({
  activeTab,
  activeTabIdRef,
  addressEditingRef,
  addressValue,
  bookmarks,
  browserBridge,
  openNativeAssetPopover,
  setActiveTabId,
  setAddressValue,
  setBookmarkContextMenu,
  setBookmarks,
  setBrowserAssetPopoverDockMode,
  setBrowserAssetPopoverOpen,
  setBrowserAssetPopoverRect,
  setBrowserResourceCaptureEnabled,
  setLastError,
  setMaterialSitesOpen,
  setPromptModePicker,
  setTabContextMenu,
  setTabs,
  tabsRef,
}: UseBrowserDialogActionsArgs): UseBrowserDialogActionsReturn {
  const { t } = useTranslation()
  const [editingBookmark, setEditingBookmark] = React.useState<{ id: string; title: string } | null>(null)
  const [feedbackByTab, setFeedbackByTab] = React.useState<Record<string, string>>({})
  const presentTabFeedback = React.useCallback((tabId: string, message: string) => {
    notify({ identity: `browser-tab:${tabId}`, reason: 'prompt-library', level: 'inline', message,
      present: (value) => setFeedbackByTab((current) => ({ ...current, [tabId]: value })),
    })
  }, [])
  const listenerDepsRef = React.useRef({ t, setLastError, presentTabFeedback })
  listenerDepsRef.current = { t, setLastError, presentTabFeedback }
  const createTab = React.useCallback(
    async (input?: string): Promise<void> => {
      if (tabsRef.current.length >= TAB_LIMIT) {
        setLastError(t('browserAssets.tabLimit', { count: TAB_LIMIT }))
        return
      }
      const tabId = createTabId()
      const url = input ? normalizeBrowserInput(input) : ''
      let viewId: number | null = null
      if (url) {
        try {
          if (browserBridge) {
            const result = await browserBridge.createView({
              tabId,
            })
            viewId = result.viewId
            browserBridge.navigate({ viewId, url })
          }
          setLastError(null)
        } catch (error) {
          setLastError(error instanceof Error ? error.message : t('browserAssets.viewCreateFailed'))
        }
      }
      const tab: BrowserTab = {
        id: tabId,
        viewId,
        title: url ? browserUrlDisplayTitle(url) : t('browserAssets.newTab'),
        url,
        canGoBack: false,
        canGoForward: false,
        loading: Boolean(viewId),
      }
      setTabs((current) => [...current, tab])
      setActiveTabId(tab.id)
      setAddressValue(url)
    },
    [browserBridge, setActiveTabId, setAddressValue, setLastError, setTabs, t, tabsRef],
  )

  const navigateTab = React.useCallback(
    async (tabId: string, input: string): Promise<void> => {
      if (tabsRef.current.length >= TAB_LIMIT) {
        const target = tabsRef.current.find((tab) => tab.id === tabId)
        if (!target) return
      }
      const url = normalizeBrowserInput(input)
      const tab = tabsRef.current.find((item) => item.id === tabId)
      if (!tab) return
      let viewId = tab.viewId
      try {
        if (browserBridge && viewId === null) {
          const result = await browserBridge.createView({
            tabId,
          })
          viewId = result.viewId
        }
        if (browserBridge && viewId !== null) {
          browserBridge.navigate({ viewId, url })
        }
        setLastError(null)
      } catch (error) {
        setLastError(error instanceof Error ? error.message : '浏览器视图创建失败')
      }
      setTabs((current) =>
        current.map((item) =>
          item.id === tabId
            ? {
                ...item,
                viewId,
                title: browserUrlDisplayTitle(url),
                url,
                loading: Boolean(viewId),
              }
            : item,
        ),
      )
      setActiveTabId(tabId)
      setAddressValue(url)
    },
    [browserBridge, setActiveTabId, setAddressValue, setLastError, setTabs, tabsRef],
  )

  const navigateActiveTab = React.useCallback((): void => {
    addressEditingRef.current = false
    const tab = tabsRef.current.find((item) => item.id === activeTabIdRef.current)
    if (!tab) {
      createTab(addressValue)
      return
    }
    void navigateTab(tab.id, addressValue)
  }, [activeTabIdRef, addressEditingRef, addressValue, createTab, navigateTab, tabsRef])

  const handleAddressFocus = React.useCallback((): void => {
    addressEditingRef.current = true
  }, [addressEditingRef])

  const handleAddressBlur = React.useCallback((): void => {
    addressEditingRef.current = false
  }, [addressEditingRef])

  const handleAddressChange = React.useCallback((event: React.ChangeEvent<HTMLInputElement>): void => {
    addressEditingRef.current = true
    setAddressValue(event.currentTarget.value)
  }, [addressEditingRef, setAddressValue])

  const closeTab = React.useCallback(
    (tabId: string): void => {
      const current = tabsRef.current
      const index = current.findIndex((tab) => tab.id === tabId)
      const closing = current[index]
      if (!closing) return
      if (closing.viewId !== null) browserBridge?.destroyView({ viewId: closing.viewId })
      const next = current.filter((tab) => tab.id !== tabId)
      const normalizedNext = next.length > 0 ? next : [createBlankTab()]
      setTabs(normalizedNext)
      if (activeTabIdRef.current === tabId) {
        const replacement = normalizedNext[Math.max(0, index - 1)] ?? normalizedNext[0]
        setActiveTabId(replacement.id)
        setAddressValue(replacement.url)
      }
    },
    [activeTabIdRef, browserBridge, setActiveTabId, setAddressValue, setTabs, tabsRef],
  )

  const closeAllTabs = React.useCallback((): void => {
    tabsRef.current.forEach((tab) => {
      if (tab.viewId !== null) browserBridge?.destroyView({ viewId: tab.viewId })
    })
    const blankTab = createBlankTab()
    setTabs([blankTab])
    setActiveTabId(blankTab.id)
    setAddressValue('')
    setTabContextMenu(null)
  }, [browserBridge, setActiveTabId, setAddressValue, setTabContextMenu, setTabs, tabsRef])

  const saveBookmark = React.useCallback((tab: BrowserTab | null): void => {
    if (!tab) return
    setBookmarks((current) => {
      if (current.some((bookmark) => bookmark.url === tab.url)) return current
      const next = [
        ...current,
        {
          id: `bookmark-${Date.now()}`,
          title: tab.title || browserUrlDisplayTitle(tab.url),
          url: tab.url,
          favicon: tab.favicon,
          createdAt: Date.now(),
        },
      ]
      writeBookmarks(next)
      return next
    })
  }, [setBookmarks])

  const removeBookmark = React.useCallback((bookmarkId: string): void => {
    setBookmarks((current) => {
      const next = current.filter((bookmark) => bookmark.id !== bookmarkId)
      writeBookmarks(next)
      return next
    })
  }, [setBookmarks])

  const renameBookmark = React.useCallback((bookmark: BrowserBookmark): void => {
    setEditingBookmark({ id: bookmark.id, title: bookmark.title })
  }, [])
  const commitBookmarkRename = React.useCallback((): void => {
    if (!editingBookmark) return
    const title = editingBookmark.title.trim()
    if (title) setBookmarks((current) => {
      const next = current.map((item) => item.id === editingBookmark.id ? { ...item, title } : item)
      writeBookmarks(next)
      return next
    })
    setEditingBookmark(null)
  }, [editingBookmark, setBookmarks])

  const openBookmarkContextMenu = React.useCallback(
    (bookmark: BrowserBookmark, event: React.MouseEvent<HTMLButtonElement>): void => {
      event.preventDefault()
      event.stopPropagation()
      const position = clampTabContextMenuPosition(event.clientX, event.clientY, 2)
      setPromptModePicker(null)
      setMaterialSitesOpen(false)
      setTabContextMenu(null)
      setBookmarkContextMenu({
        bookmarkId: bookmark.id,
        x: position.x,
        y: position.y,
      })
    },
    [setBookmarkContextMenu, setMaterialSitesOpen, setPromptModePicker, setTabContextMenu],
  )

  const openTabContextMenu = React.useCallback((tab: BrowserTab, event: React.MouseEvent<HTMLDivElement>): void => {
    event.preventDefault()
    event.stopPropagation()
    const itemCount = tabsRef.current.length > 1 ? 3 : 2
    const position = clampTabContextMenuPosition(event.clientX, event.clientY, itemCount)
    setPromptModePicker(null)
    setMaterialSitesOpen(false)
    setBookmarkContextMenu(null)
    const bookmarked = Boolean(tab.url && bookmarks.some((bookmark) => bookmark.url === tab.url))
    const items: DesktopBrowserChromeMenuItem[] = [
      {
        id: 'bookmark',
        label: bookmarked ? t('browserAssets.bookmarked') : t('browserAssets.bookmark'),
        enabled: Boolean(tab.url && !bookmarked),
      },
      { id: 'close-tab', label: t('browserAssets.closeTab') },
      ...(tabsRef.current.length > 1
        ? [
            { type: 'separator' as const },
            { id: 'close-all', label: t('browserAssets.closeAllTabs') },
          ]
        : []),
    ]
    if (browserBridge?.showChromeMenu) {
      setTabContextMenu(null)
      void (async () => {
        const result = await browserBridge.showChromeMenu?.({
          x: position.x,
          y: position.y,
          width: TAB_CONTEXT_MENU_WIDTH,
          items,
        })
        if (result?.id === 'bookmark') saveBookmark(tab)
        if (result?.id === 'close-tab') closeTab(tab.id)
        if (result?.id === 'close-all') closeAllTabs()
      })()
      return
    }
    setTabContextMenu({
      tabId: tab.id,
      x: position.x,
      y: position.y,
    })
  }, [bookmarks, browserBridge, closeAllTabs, closeTab, saveBookmark, setBookmarkContextMenu, setMaterialSitesOpen, setPromptModePicker, setTabContextMenu, t, tabsRef])

  // 素材面收敛 2026-07-22：提取不再进素材盒弹层跑，浏览器侧直接驱动，产物只此一家=主提示词库。
  const startBrowserPromptExtraction = React.useCallback(
    (request: BrowserAssetPromptCaptureRequest): void => {
      listenerDepsRef.current.setLastError(null)
      const tabId = activeTabIdRef.current
      // 发起提取的这一刻签发项目；没打开项目时提取照样能进主提示词库（null = 不属于任何项目）。
      const project = withProjectAction((issued) => issued) ?? null
      void runBrowserPromptExtractionToLibrary(request, (message) => listenerDepsRef.current.presentTabFeedback(tabId, message), project)
    },
    [activeTabIdRef],
  )

  React.useEffect(() => {
    if (!browserBridge?.onPromptCapture) return undefined
    return browserBridge.onPromptCapture((event: DesktopBrowserPromptCaptureEvent) => {
      if (event.tabId !== activeTabIdRef.current) return
      const { t: translate, setLastError: updateError } = listenerDepsRef.current
      if (!event.ok) {
        updateError(event.reason === 'empty' ? translate('browserAssets.promptImageMissing') : event.message || translate('browserAssets.promptEntryFailed'))
        return
      }
      startBrowserPromptExtraction(promptCaptureRequestFromBrowserEvent(event))
    })
  }, [activeTabIdRef, browserBridge, startBrowserPromptExtraction])

  React.useEffect(() => {
    if (!browserBridge?.onTextPromptSave) return undefined
    return browserBridge.onTextPromptSave((event: DesktopBrowserTextPromptSaveEvent) => {
      if (event.tabId !== activeTabIdRef.current) return
      const { t: translate, setLastError: updateError, presentTabFeedback: showFeedback } = listenerDepsRef.current
      if (!event.ok) {
        updateError(event.message || translate('browserAssets.saveSelectionFailed'))
        return
      }
      void addUserPrompt({
        title: event.pageTitle,
        prompt: event.prompt,
        promptType: event.promptType === 'video' ? 'video' : 'image',
        tags: ['网页选中文字'],
      })
        .then(() => showFeedback(event.tabId, translate('browserAssets.savedToPromptLibraryToast')))
        .catch((error) => showFeedback(event.tabId, translate('browserAssets.saveToPromptLibraryFailed', { error: error instanceof Error ? error.message : String(error) })))
    })
  }, [activeTabIdRef, browserBridge])

  const runBrowserScreenshotPrompt = React.useCallback(
    (mode: BrowserPromptExtractionMode, tabSnapshot: BrowserTab): void => {
      const viewId = tabSnapshot.viewId
      if (!viewId) {
        setLastError(t('browserAssets.openPageBeforeScreenshot'))
        return
      }
      setPromptModePicker(null)
      void (async () => {
        browserBridge?.assetOverlay?.close()
        setBrowserAssetPopoverOpen(false)
        setBrowserAssetPopoverRect(null)
        setBrowserAssetPopoverDockMode(null)
        setBrowserResourceCaptureEnabled(false)
        await new Promise((resolve) => window.setTimeout(resolve, 80))
        const selection = await browserBridge?.selectPromptScreenshot?.({ viewId })
        if (!selection) {
          setLastError(t('browserAssets.screenshotUnsupported'))
          return
        }
        if (!selection.ok) {
          if (selection.reason === 'error') setLastError(selection.message || t('browserAssets.screenshotFailed'))
          return
        }
        setLastError(null)
        startBrowserPromptExtraction({
          requestId: `browser-prompt-screenshot-${viewId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          sourceType: 'screenshot',
          extractionMode: mode,
          viewId,
          title: tabSnapshot.title || (mode === 'style' ? t('browserAssets.selectedStyle') : t('browserAssets.selectedPrompt')),
          fileName: `browser-selection-${Date.now()}.png`,
          pageUrl: tabSnapshot.url || undefined,
          pageTitle: tabSnapshot.title || undefined,
          sourceRect: selection.rect,
        })
      })()
    },
    [browserBridge, setBrowserAssetPopoverDockMode, setBrowserAssetPopoverOpen, setBrowserAssetPopoverRect, setBrowserResourceCaptureEnabled, setLastError, setPromptModePicker, startBrowserPromptExtraction, t],
  )

  const openBrowserScreenshotPromptModePicker = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>): void => {
      if (!activeTab?.viewId) {
        setLastError(t('browserAssets.openPageBeforeScreenshot'))
        return
      }
      const rect = event.currentTarget.getBoundingClientRect()
      const x = Math.round(
        clampNumber(
          rect.right - PROMPT_MODE_PICKER_WIDTH,
          PROMPT_MODE_PICKER_MARGIN,
          Math.max(PROMPT_MODE_PICKER_MARGIN, window.innerWidth - PROMPT_MODE_PICKER_WIDTH - PROMPT_MODE_PICKER_MARGIN),
        ),
      )
      const y = Math.round(
        clampNumber(
          rect.bottom + PROMPT_MODE_PICKER_MARGIN,
          PROMPT_MODE_PICKER_MARGIN,
          Math.max(PROMPT_MODE_PICKER_MARGIN, window.innerHeight - PROMPT_MODE_PICKER_ESTIMATED_HEIGHT - PROMPT_MODE_PICKER_MARGIN),
        ),
      )
      setLastError(null)
      setTabContextMenu(null)
      if (browserBridge?.showChromeMenu) {
        setPromptModePicker(null)
        void (async () => {
          const result = await browserBridge.showChromeMenu?.({
            x,
            y,
            width: PROMPT_MODE_PICKER_WIDTH,
            items: [
              {
                id: 'replicate',
                label: t(BROWSER_PROMPT_EXTRACTION_MODE_LABEL_KEYS.replicate),
                description: t('browserAssets.extraction.replicateDescription'),
              },
              {
                id: 'style',
                label: t(BROWSER_PROMPT_EXTRACTION_MODE_LABEL_KEYS.style),
                description: t('browserAssets.extraction.styleDescription'),
              },
            ],
          })
          if (result?.id === 'replicate' || result?.id === 'style') {
            runBrowserScreenshotPrompt(result.id, activeTab)
          }
        })()
        return
      }
      setPromptModePicker({
        x,
        y,
        tab: activeTab,
      })
    },
    [activeTab, browserBridge, runBrowserScreenshotPrompt, setLastError, setPromptModePicker, setTabContextMenu, t],
  )

  // 开合的唯一门：native overlay 模式下必须真的叫 openNativeAssetPopover/close，
  // 只翻 React 状态弹层永远不会出现（工具条素材盒按钮点不开的根因，2026-07-13 用户抓出）。
  const handleBrowserAssetPopoverOpenChange = React.useCallback((nextOpen: boolean): void => {
    if (nextOpen && openNativeAssetPopover()) return
    if (!nextOpen) browserBridge?.assetOverlay?.close()
    setBrowserAssetPopoverOpen(nextOpen)
    if (!nextOpen) {
      setBrowserAssetPopoverRect(null)
      setBrowserAssetPopoverDockMode(null)
      setBrowserResourceCaptureEnabled(false)
    }
  }, [browserBridge, openNativeAssetPopover, setBrowserAssetPopoverDockMode, setBrowserAssetPopoverOpen, setBrowserAssetPopoverRect, setBrowserResourceCaptureEnabled])

  const handleBrowserAssetPopoverRectChange = React.useCallback((nextRect: FloatingWindowBoundsRect | null): void => {
    setBrowserAssetPopoverRect((current) => (sameBoundsRect(current, nextRect) ? current : nextRect))
  }, [setBrowserAssetPopoverRect])

  const toggleBrowserResourceCapture = React.useCallback((): void => {
    if (!activeTab?.viewId || !browserBridge?.setResourceCapture) {
      setLastError(t('browserAssets.openPageBeforeCapture'))
      return
    }
    setLastError(null)
    if (openNativeAssetPopover()) return
    setBrowserAssetPopoverOpen(true)
    setBrowserResourceCaptureEnabled((enabled) => !enabled)
  }, [activeTab?.viewId, browserBridge, openNativeAssetPopover, setBrowserAssetPopoverOpen, setBrowserResourceCaptureEnabled, setLastError, t])

  const importBrowserAssetToAssetPopover = React.useCallback(
    async (input: BrowserAssetRemoteImportInput): Promise<NomiBrowserAsset> => {
      const tab = tabsRef.current.find((item) => item.id === activeTabIdRef.current)
      const fallbackTitle = input.title || input.fileName || (input.mediaType === 'video' ? t('browserAssets.webVideo') : t('browserAssets.webImage'))
      if (!tab?.viewId || !browserBridge?.importMedia || !canDownloadFromBrowserView(input.url)) {
        throw new Error(t('browserAssets.sourceSessionExpired'))
      }
      const asset = await browserBridge.importMedia({
        // 项目由主进程按本窗口已提交的项目面签发，渲染层不报 projectId。
        viewId: tab.viewId,
        url: input.url,
        fileName: input.fileName,
        title: input.title,
        mediaType: input.mediaType,
      })
      const mapped = browserAssetFromDesktopAsset(asset, fallbackTitle)
      if (!mapped) throw new Error('导入的素材无法识别为图片或视频')
      return mapped
    },
    [activeTabIdRef, browserBridge, t, tabsRef],
  )


  return {
    closeAllTabs,
    closeTab,
    createTab,
    handleAddressBlur,
    handleAddressChange,
    handleAddressFocus,
    handleBrowserAssetPopoverOpenChange,
    handleBrowserAssetPopoverRectChange,
    importBrowserAssetToAssetPopover,
    navigateActiveTab,
    openBookmarkContextMenu,
    openBrowserScreenshotPromptModePicker,
    openTabContextMenu,
    removeBookmark,
    renameBookmark,
    editingBookmark, setEditingBookmark, commitBookmarkRename,
    browserFeedback: feedbackByTab[activeTab?.id ?? ''] ?? '',
    runBrowserScreenshotPrompt,
    saveBookmark,
    toggleBrowserResourceCapture,
  }
}
