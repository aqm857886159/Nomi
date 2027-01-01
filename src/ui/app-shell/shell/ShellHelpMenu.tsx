import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconHelp, IconKeyboard, IconMessage, IconPlayerPlayFilled, IconSparkles } from '../../../vendor/tablerIcons'
import { AnchoredPopover, ICON_TIERS, WorkbenchButton } from '../../../design'
import { cn } from '../../../utils/cn'
import { useGenerationViewStore } from '../../../workbench/generation/list/generationViewStore'
import { useGenerationPageLayerTenants } from '../../../workbench/generation/pageLayerContext'
import type { WorkspaceMode } from '../../../workbench/workbenchStore'
import { openWhatsNew } from '../updateStore'
import { useUpdater } from '../useUpdater'
import { BAR_ICON_BUTTON } from './barIconButton'
import { BarTooltip } from './BarTooltip'
import {
  dispatchOpenHelpTutorial,
  HELP_TUTORIALS,
  helpShortcutsContextKey,
  type HelpTutorialId,
} from './ShellHelpTutorials'
import { ShellShortcutsDialog } from './ShellShortcutsDialog'

type ShellHelpMenuProps = {
  workspaceMode: WorkspaceMode | null
}

function shortVersionLabel(rawVersion: string | undefined): string {
  if (!rawVersion) return ''
  const parts = rawVersion.split('.')
  if (parts.length >= 2 && parts[2] === '0') return `${parts[0]}.${parts[1]}`
  return rawVersion
}

/**
 * 顶栏右上唯一「？」帮助菜单（图 35 · HelpMenu.board.json）：
 * 首页与项目内三页同住此处；六条真画面「再看一遍」教程 + 快捷键（按当前页优先）+ 这一版更新了什么 + 告诉我们一件事。
 */
export function ShellHelpMenu({ workspaceMode }: ShellHelpMenuProps): JSX.Element {
  const { t } = useTranslation()
  const updater = useUpdater()
  const [open, setOpen] = React.useState(false)
  const [shortcutsOpen, setShortcutsOpen] = React.useState(false)
  const anchorRef = React.useRef<HTMLSpanElement | null>(null)
  const triggerRef = React.useRef<HTMLButtonElement | null>(null)
  const close = React.useCallback(() => setOpen(false), [])
  // 切到列表或其他页后，导演台会保活，此时仍按顶栏所在页显示。
  const canvasVisible = useGenerationViewStore((state) => state.view === 'canvas')
  const directorOpen = useGenerationPageLayerTenants((state) => Object.values(state.open).some((layer) => layer.director))
  const inDirector = workspaceMode === 'generation' && canvasVisible && directorOpen
  const surfaceKey = inDirector ? 'director.node.title' : helpShortcutsContextKey(workspaceMode)
  const fullVersion = updater.appInfo?.version ?? ''
  const versionLabel = shortVersionLabel(fullVersion)

  const handleTutorial = (id: HelpTutorialId): void => {
    setOpen(false)
    dispatchOpenHelpTutorial(id)
  }

  // 弹层接管焦点前先交还给常驻问号，避免 Mantine 记住即将卸载的菜单项。
  const closeForDialog = (): void => {
    triggerRef.current?.focus({ preventScroll: true })
    close()
  }

  const handleShortcuts = (): void => {
    closeForDialog()
    setShortcutsOpen(true)
  }

  const handleWhatsNew = (): void => {
    closeForDialog()
    openWhatsNew(fullVersion || '0.0.0')
  }

  const handleFeedback = (): void => {
    closeForDialog()
    window.dispatchEvent(new CustomEvent('nomi-open-feedback-share', { detail: { entry: 'topbar-help' } }))
  }

  const footerActions: readonly {
    id: 'shortcuts' | 'whats-new' | 'feedback'
    attr: 'data-shell-help-shortcuts' | 'data-shell-help-whats-new' | 'data-shell-help-feedback'
    icon: JSX.Element
    label: string
    trailing?: string
    onSelect: () => void
  }[] = [
    {
      id: 'shortcuts',
      attr: 'data-shell-help-shortcuts',
      icon: <IconKeyboard aria-hidden="true" />,
      label: t('appShell.help.shortcuts'),
      ...(surfaceKey ? { trailing: t(surfaceKey) } : {}),
      onSelect: handleShortcuts,
    },
    {
      id: 'whats-new',
      attr: 'data-shell-help-whats-new',
      icon: <IconSparkles aria-hidden="true" />,
      label: t('appShell.help.whatsNew'),
      ...(versionLabel ? { trailing: versionLabel } : {}),
      onSelect: handleWhatsNew,
    },
    {
      id: 'feedback',
      attr: 'data-shell-help-feedback',
      icon: <IconMessage aria-hidden="true" />,
      label: t('appShell.help.tellUs'),
      onSelect: handleFeedback,
    },
  ]

  const rowClass = cn(
    'flex h-[38px] w-full justify-start gap-2.5 rounded-nomi-sm border-0 bg-transparent px-2.5',
    'text-body-sm font-normal text-nomi-ink hover:bg-nomi-ink-05 active:bg-nomi-ink-10',
    '[&_.mantine-Button-inner]:w-full [&_.mantine-Button-label]:w-full',
  )

  return (
    <>
      <BarTooltip label={t('appShell.help.title')}>
        <span ref={anchorRef} className="inline-flex">
          <WorkbenchButton
            ref={triggerRef}
            type="button"
            size="sm"
            iconTier="tool"
            className={cn(
              BAR_ICON_BUTTON,
              open && 'bg-nomi-ink-05 text-nomi-ink',
            )}
            aria-label={t('appShell.help.title')}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-pressed={open}
            data-shell-help="true"
            data-board="topbar.help-button"
            onClick={() => setOpen((value) => !value)}
          >
            <IconHelp aria-hidden="true" />
          </WorkbenchButton>
        </span>
      </BarTooltip>

      {open ? (
        <AnchoredPopover anchorRef={anchorRef} side="bottom" align="end" gap={6} onClose={close}>
          <div
            role="dialog"
            aria-label={t('appShell.help.title')}
            data-shell-help-menu="true"
            data-topbar-popup
            className={cn(
              'w-[min(372px,calc(100vw-16px))] max-h-[calc(100vh-56px)] overflow-y-auto',
              'rounded-nomi-lg bg-nomi-paper p-3.5 text-nomi-ink shadow-nomi-lg ring-1 ring-nomi-line-soft',
            )}
          >
            <div className="mb-2 text-caption font-semibold text-nomi-ink-60">{t('appShell.help.seeItAgain')}</div>
            <div className="grid grid-cols-3 gap-2.5" data-shell-help-tutorials="true" data-board="help-menu.tutorials-grid">
              {HELP_TUTORIALS.map((item) => {
                const label = t(item.labelKey)
                return (
                  <WorkbenchButton
                    key={item.id}
                    type="button"
                    size="sm"
                    variant="text"
                    data-shell-help-tutorial={item.id}
                    aria-label={label}
                    onClick={() => handleTutorial(item.id)}
                    className="!block !h-auto w-full !rounded-nomi !border-0 !bg-transparent !p-0 text-left hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink [&_.mantine-Button-inner]:!block [&_.mantine-Button-inner]:!h-auto [&_.mantine-Button-inner]:!w-full [&_.mantine-Button-label]:!block [&_.mantine-Button-label]:!h-auto [&_.mantine-Button-label]:!w-full [&_.mantine-Button-label]:!overflow-visible"
                  >
                    <span className="relative block h-[138px] w-full overflow-hidden rounded-nomi bg-nomi-ink-05">
                      <img src={item.thumb} alt="" draggable={false} className="block size-full object-cover" />
                      <span className="pointer-events-none absolute inset-0 grid place-items-center bg-black/15 text-nomi-media-ink">
                        <IconPlayerPlayFilled size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />
                      </span>
                    </span>
                    <span className="mt-1.5 block truncate text-caption font-normal leading-[18px] text-nomi-ink">{label}</span>
                  </WorkbenchButton>
                )
              })}
            </div>

            <div
              role="menu"
              aria-label={t('appShell.help.title')}
              className="-mx-3.5 mt-3.5 border-t border-nomi-line-soft px-1.5 pt-1.5"
              data-shell-help-footer="true"
              data-board="help-menu.footer-actions"
            >
              {footerActions.map((action) => (
                <WorkbenchButton
                  key={action.id}
                  type="button"
                  role="menuitem"
                  size="sm"
                  iconTier="tool"
                  variant="text"
                  className={rowClass}
                  {...{ [action.attr]: 'true' }}
                  onClick={action.onSelect}
                >
                  {action.icon}
                  <span className="min-w-0 flex-1 truncate text-left">{action.label}</span>
                  {action.trailing ? (
                    <span className={cn('shrink-0 text-caption text-nomi-ink-40', action.id === 'whats-new' && 'tabular-nums')}>
                      {action.trailing}
                    </span>
                  ) : null}
                </WorkbenchButton>
              ))}
            </div>
          </div>
        </AnchoredPopover>
      ) : null}

      {/* Mantine 的 useFocusReturn 需要看到打开和关闭两次状态变化。 */}
      <ShellShortcutsDialog
        opened={shortcutsOpen}
        workspaceMode={inDirector ? 'director' : workspaceMode}
        onClose={() => setShortcutsOpen(false)}
      />
    </>
  )
}
