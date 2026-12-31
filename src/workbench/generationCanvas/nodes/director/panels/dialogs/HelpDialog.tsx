/**
 * [INPUT]: ShellShortcutsDialog
 * [OUTPUT]: HelpDialog 保留精修视图和设置的本地开关。
 * [POS]: 导演台独立挂载时也能打开统一快捷键表。
 */
import React, { type JSX } from 'react'
import { ShellShortcutsDialog } from '../../../../../../ui/app-shell/shell/ShellShortcutsDialog'

export function HelpDialog({ open, onClose }: { open: boolean; onClose: () => void }): JSX.Element {
  return <ShellShortcutsDialog opened={open} workspaceMode="director" onClose={onClose} />
}
