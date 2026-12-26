import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconLayoutDashboard } from '@tabler/icons-react'
import { WorkbenchButton, WorkbenchMenu, type WorkbenchMenuNode } from '../../design'
import { useShownForm } from '../../ui/app-shell/shell/agentFormStore'
import { useWorkbenchStore } from '../workbenchStore'
import { editingLayoutNow } from './editingPanelLayoutSlice'
import { EDITING_PANEL_PRESETS, editingLayoutPreset, type EditingPanelPreset, type EditingPanelVisibility } from './panelLayout'

// 顶栏「布局」菜单：左右两张卡的开关、几种现成的摆法、恢复默认。
const PANELS = ['source', 'rightCard'] as const satisfies ReadonlyArray<keyof EditingPanelVisibility>

export default function EditingLayoutMenu(): JSX.Element {
  const { t } = useTranslation()
  // 勾着哪几个看此刻：右边那张卡开没开跟这台机器走，不是项目里存的。
  useShownForm('preview')
  const now = editingLayoutNow({ editingPanelLayout: useWorkbenchStore((state) => state.editingPanelLayout) })
  const toggle = useWorkbenchStore((state) => state.toggleEditingPanel)
  const setPreset = useWorkbenchStore((state) => state.setEditingPanelPreset)
  const reset = useWorkbenchStore((state) => state.resetEditingPanelLayout)
  const targetLayout = () => useWorkbenchStore.getState().editingPanelHistory.activate()
  const items: WorkbenchMenuNode[] = [
    { kind: 'group', id: 'panels', label: t('timelinePreview.previewLayout.panelsTitle'), items: PANELS.map((panel) => ({
      // 开关能连着点几个，点了不收菜单。
      kind: 'checkbox', id: panel, closeOnSelect: false, label: t(`timelinePreview.previewLayout.panels.${panel}`), checked: now.visibility[panel], onCheckedChange: () => { targetLayout(); toggle(panel) },
    })) },
    { kind: 'separator', id: 'presets-line' },
    { kind: 'radio', id: 'presets', label: t('timelinePreview.previewLayout.presetsTitle'), value: editingLayoutPreset(now) ?? '', onValueChange: (preset) => { targetLayout(); setPreset(preset as EditingPanelPreset) },
      options: (Object.keys(EDITING_PANEL_PRESETS) as EditingPanelPreset[]).map((preset) => ({ id: preset, value: preset, label: t(`timelinePreview.previewLayout.presets.${preset}`) })) },
    { id: 'reset', label: t('timelinePreview.previewLayout.reset'), onSelect: () => { targetLayout(); reset() } },
  ]
  return (
    <WorkbenchMenu
      align="end" className="w-56" ariaLabel={t('timelinePreview.previewLayout.title')} items={items}
      trigger={(
        <WorkbenchButton
          className="app-no-drag inline-flex h-8 items-center gap-1 rounded-nomi-sm border-0 bg-transparent px-1.5 text-body-sm text-nomi-ink-60 hover:bg-nomi-ink-05 hover:text-nomi-ink data-[state=open]:bg-nomi-ink-10 data-[state=open]:text-nomi-ink"
          iconTier="bar" chevron aria-label={t('timelinePreview.previewLayout.title')}
        >
          <IconLayoutDashboard />
          <span className="max-[1440px]:hidden">{t('timelinePreview.previewLayout.title')}</span>
        </WorkbenchButton>
      )}
    />
  )
}
