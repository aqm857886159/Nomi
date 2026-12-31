import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { DesignModal } from '../../../design'
import { useCanvasGestureScheme } from '../../../utils/canvasGesturePreference'
import { canvasControlsHelpSections } from '../../../workbench/generationCanvas/components/canvasControlsHelpModel'
import { DIRECTOR_HELP_SECTIONS, DIRECTOR_HOTKEYS, formatHotkey } from '../../../workbench/generationCanvas/nodes/director/model/hotkeys'
import { isTimelineShortcutsHelpKey, TIMELINE_SHORTCUT_ROWS, timelineKeyLabel } from '../../../workbench/timeline/timelineShortcuts'
import type { WorkspaceMode } from '../../../workbench/workbenchStore'

type ShellShortcutsDialogProps = {
  opened: boolean
  workspaceMode: WorkspaceMode | 'director' | null
  withinPortal?: boolean
  onClose: () => void
}

function ShortcutRow({ label, children, ...attributes }: React.HTMLAttributes<HTMLDivElement> & { label: string }): JSX.Element {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2" {...attributes}>
      <span className="min-w-0 text-caption text-nomi-ink-60">{label}</span>
      <kbd className="justify-self-end whitespace-nowrap rounded-nomi-sm border border-nomi-line bg-nomi-ink-05 px-1.5 py-1 text-caption font-medium leading-none text-nomi-ink">
        {children}
      </kbd>
    </div>
  )
}

function CanvasShortcuts(): JSX.Element {
  const { t } = useTranslation()
  const scheme = useCanvasGestureScheme()
  const platform = typeof navigator === 'undefined' ? '' : navigator.platform
  const canvasSections = React.useMemo(() => canvasControlsHelpSections(scheme, platform), [platform, scheme])
  return (
    <section className="space-y-2.5" data-shortcuts-section="canvas">
      <h3 className="m-0 text-caption font-semibold text-nomi-ink-60">{t('appShell.help.shortcutsSectionCanvas')}</h3>
      <div className="columns-1 gap-4 [@container_(min-width:32rem)]:columns-2" data-canvas-controls-help="true">
        {canvasSections.map((section) => (
          <div key={section.id} className="mb-3 grid break-inside-avoid content-start gap-1.5">
            <h4 className="m-0 text-micro font-semibold text-nomi-ink-40">
              {t(`generationCommon.canvas.controlsHelp.sections.${section.id}`)}
            </h4>
            <div className="grid gap-1">
              {section.rows.map((row) => (
                <ShortcutRow
                  key={`${row.shortcutKey}-${row.actionKey}`}
                  data-canvas-controls-help-row={row.shortcutKey}
                  label={t(`generationCommon.canvas.controlsHelp.actions.${row.actionKey}`)}
                >
                  {t(`generationCommon.canvas.controlsHelp.shortcuts.${row.shortcutKey}`, row.shortcutValues)}
                </ShortcutRow>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

function EditingShortcuts(): JSX.Element {
  const { t } = useTranslation()
  return (
    <section className="space-y-2.5" data-shortcuts-section="editing">
      <h3 className="m-0 text-caption font-semibold text-nomi-ink-60">{t('appShell.help.shortcutsSectionEditing')}</h3>
      <div className="grid grid-cols-1 gap-x-6 gap-y-1.5 [@container_(min-width:32rem)]:grid-cols-2" data-editing-shortcuts-help="true">
        {TIMELINE_SHORTCUT_ROWS.map((row) => (
          <ShortcutRow key={row} data-editing-shortcut-row={row} label={t(`timelineEditor.shortcuts.rows.${row}`)}>
            {timelineKeyLabel(row)}
          </ShortcutRow>
        ))}
      </div>
    </section>
  )
}

function DirectorShortcuts(): JSX.Element {
  const { t } = useTranslation()
  return (
    <section className="space-y-2.5" data-shortcuts-section="director" data-testid="director-help-dialog">
      <h3 className="m-0 text-caption font-semibold text-nomi-ink-60">{t('director.node.title')}</h3>
      <p className="text-caption text-nomi-ink-60">{t('director.help.scopeHint')}</p>
      <div className="grid grid-cols-1 gap-x-6 gap-y-4 [@container_(min-width:32rem)]:grid-cols-2">
        {DIRECTOR_HELP_SECTIONS.map((section) => (
          <div key={section.title} className="grid min-w-0 content-start gap-1.5">
            <h4 className="m-0 text-micro font-semibold text-nomi-ink-40">{t(section.title)}</h4>
            {section.rows.map((row) => (
              <ShortcutRow key={row.labelKey} label={t(row.labelKey)}>
                {'id' in row ? formatHotkey(DIRECTOR_HOTKEYS[row.id]) : row.keys}
              </ShortcutRow>
            ))}
          </div>
        ))}
      </div>
      <p className="text-micro text-nomi-ink-40">{t('director.help.roam.speed')}</p>
    </section>
  )
}

// 同一张表由入口就地挂载。关闭的保活面板不需要订阅画布偏好或格式化整张表。
const allShortcuts = { title: 'appShell.help.shortcuts', sections: [CanvasShortcuts, EditingShortcuts, DirectorShortcuts] } as const
const contexts = {
  creation: allShortcuts,
  storyboard: allShortcuts,
  preview: { title: 'timelineEditor.shortcuts.title', sections: [EditingShortcuts, CanvasShortcuts, DirectorShortcuts] },
  generation: { title: 'generationCommon.canvas.controlsHelp.aria', sections: allShortcuts.sections },
  director: { title: 'director.help.title', sections: [DirectorShortcuts, CanvasShortcuts, EditingShortcuts] },
} as const

export function ShellShortcutsDialog({ opened, workspaceMode, withinPortal = true, onClose }: ShellShortcutsDialogProps): JSX.Element {
  const { t } = useTranslation()
  const { title, sections } = contexts[workspaceMode ?? 'creation']
  return (
    <DesignModal
      opened={opened}
      onClose={onClose}
      title={t(title)}
      withinPortal={withinPortal}
      centered
      size="lg"
      padding="md"
      initialFocus="dialog"
      onKeyDown={(event) => {
        if (workspaceMode !== 'preview' || event.defaultPrevented || !isTimelineShortcutsHelpKey(event)) return
        event.preventDefault()
        onClose()
      }}
      closeButtonProps={{ 'aria-label': t('common.close') }}
    >
      <div className="[container-type:inline-size] space-y-5" data-shell-shortcuts-dialog="true">
        {sections.map((Section, index) => (
          <React.Fragment key={index}>
            {index > 0 ? <div className="border-t border-nomi-line-soft" /> : null}
            <Section />
          </React.Fragment>
        ))}
      </div>
    </DesignModal>
  )
}
