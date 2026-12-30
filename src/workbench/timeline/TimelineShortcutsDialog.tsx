import React, { type JSX } from 'react'
import { ShellShortcutsDialog } from '../../ui/app-shell/shell/ShellShortcutsDialog'

/** 时间轴菜单与 ? 仍由 TimelinePanel 打开。实验室可在当前容器内展示同一张表。 */
export function TimelineShortcutsDialog({ opened = true, withinPortal = true, onClose }: { opened?: boolean; withinPortal?: boolean; onClose: () => void }): JSX.Element {
  return <ShellShortcutsDialog opened={opened} workspaceMode="preview" withinPortal={withinPortal} onClose={onClose} />
}
