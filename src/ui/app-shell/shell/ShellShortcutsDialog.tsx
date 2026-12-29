import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { DesignModal } from '../../../design'
import { useCanvasGestureScheme } from '../../../utils/canvasGesturePreference'
import { canvasControlsHelpSections } from '../../../workbench/generationCanvas/components/canvasControlsHelpModel'
import { isTimelineShortcutsHelpKey, TIMELINE_SHORTCUT_ROWS, timelineKeyLabel } from '../../../workbench/timeline/timelineShortcuts'
import type { WorkspaceMode } from '../../../workbench/workbenchStore'

type ShellShortcutsDialogProps = {
  opened: boolean
  workspaceMode: WorkspaceMode | null
  onClose: () => void
}

/**
 * 顶栏右上「？」里的统一快捷键弹窗：
 * 停在剪辑页先列剪辑快捷键，停在画布页先列画布快捷键，其余页面并列展示两块；
 * 键位全部复用 `canvasControlsHelpSections` 与 `TIMELINE_SHORTCUT_ROWS` 单一真源，不另抄第二份。
 */
export function ShellShortcutsDialog({ opened, workspaceMode, onClose }: ShellShortcutsDialogProps): JSX.Element {
  const { t } = useTranslation()
  const scheme = useCanvasGestureScheme()
  const platform = typeof navigator === 'undefined' ? '' : navigator.platform
  const canvasSections = React.useMemo(() => canvasControlsHelpSections(scheme, platform), [platform, scheme])
  const title = workspaceMode === 'generation'
    ? t('generationCommon.canvas.controlsHelp.aria')
    : workspaceMode === 'preview'
      ? t('timelineEditor.shortcuts.title')
      : t('appShell.help.shortcuts')

  const canvasBlock = (
    <section className="space-y-2.5" data-shortcuts-section="canvas">
      <h3 className="m-0 text-caption font-semibold text-nomi-ink-60">{t('appShell.help.shortcutsSectionCanvas')}</h3>
      <div className="columns-1 gap-4 sm:columns-2" data-canvas-controls-help="true">
        {canvasSections.map((section) => (
          <div key={section.id} className="mb-3 grid break-inside-avoid content-start gap-1.5">
            <h4 className="m-0 text-micro font-semibold text-nomi-ink-40">
              {t(`generationCommon.canvas.controlsHelp.sections.${section.id}`)}
            </h4>
            <div className="grid gap-1">
              {section.rows.map((row) => (
                <div
                  key={`${row.shortcutKey}-${row.actionKey}`}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2"
                  data-canvas-controls-help-row={row.shortcutKey}
                >
                  <span className="min-w-0 text-caption text-nomi-ink-60">
                    {t(`generationCommon.canvas.controlsHelp.actions.${row.actionKey}`)}
                  </span>
                  <kbd className="justify-self-end whitespace-nowrap rounded-nomi-sm border border-nomi-line bg-nomi-ink-05 px-1.5 py-1 text-caption font-medium leading-none text-nomi-ink">
                    {t(`generationCommon.canvas.controlsHelp.shortcuts.${row.shortcutKey}`, row.shortcutValues)}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  )

  const editingBlock = (
    <section className="space-y-2.5" data-shortcuts-section="editing">
      <h3 className="m-0 text-caption font-semibold text-nomi-ink-60">{t('appShell.help.shortcutsSectionEditing')}</h3>
      <div className="grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2" data-editing-shortcuts-help="true">
        {TIMELINE_SHORTCUT_ROWS.map((row) => (
          <div key={row} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2" data-editing-shortcut-row={row}>
            <span className="min-w-0 text-caption text-nomi-ink-60">{t(`timelineEditor.shortcuts.rows.${row}`)}</span>
            <kbd className="justify-self-end whitespace-nowrap rounded-nomi-sm border border-nomi-line bg-nomi-ink-05 px-1.5 py-1 text-caption font-medium leading-none text-nomi-ink">
              {timelineKeyLabel(row)}
            </kbd>
          </div>
        ))}
      </div>
    </section>
  )

  const blocks = workspaceMode === 'preview'
    ? [editingBlock, canvasBlock]
    : [canvasBlock, editingBlock]

  return (
    <DesignModal
      opened={opened}
      onClose={onClose}
      title={title}
      centered
      size="lg"
      padding="md"
      innerScroll
      initialFocus="dialog"
      onKeyDown={(event) => {
        if (workspaceMode !== 'preview' || event.defaultPrevented || !isTimelineShortcutsHelpKey(event)) return
        event.preventDefault()
        onClose()
      }}
      closeButtonProps={{ 'aria-label': t('common.close') }}
    >
      <div className="space-y-5" data-shell-shortcuts-dialog="true">
        {blocks.map((block, index) => (
          <React.Fragment key={index}>
            {index > 0 ? <div className="border-t border-nomi-line-soft" /> : null}
            {block}
          </React.Fragment>
        ))}
      </div>
    </DesignModal>
  )
}
