import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { DesignModal } from '../../design'
import { useModalInputLayer } from '../../design/modalInputLayer'
import { isTimelineShortcutsHelpKey, TIMELINE_SHORTCUT_ROWS, timelineKeyLabel } from './timelineShortcuts'

/**
 * 快捷键面板。原来是 `TimelinePanel.tsx` 里 `shortcutsOpen ? … : null` 的一段内联 JSX；
 * 抽成组件是为了让**设计实验室**能单独取景它（`screens/editing/`），而不是为了复用——
 * 它今天只有一个调用者，抽出去的同时那段内联 JSX 已删（P1：不留并行版）。
 *
 * 行和键名都从 `timelineShortcuts.ts` 那张表生成。外壳用 DesignModal；dialog 的可访问名称保持：
 * 走查 `tests/ux/editing-real-user-pass.walk.mjs` 第 8 步按 `getByRole('dialog', { name: '快捷键' })`
 * 和面板上写的键位逐条对账，改这里的措辞会当场把那条走查判红。
 */
export function TimelineShortcutsDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const { t } = useTranslation()
  // 快捷键说明框自己不支持 Esc 曾经格外反讽：它就是那张教键盘的卡。
  // Esc 经 modalInputLayer 唯一派发器关闭；开着时时间轴的面收不到键，所以「再按一下 ? 关掉」仍归它自己。
  const isTopLayer = useModalInputLayer(true, null, { onEscape: onClose })
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!isTopLayer() || event.defaultPrevented || !isTimelineShortcutsHelpKey(event)) return
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isTopLayer, onClose])
  return (
    <DesignModal opened onClose={onClose} title={t('timelineEditor.shortcuts.title')} centered size={320} zIndex={40}
      withinPortal={false} closeOnEscape={false} trapFocus={false} returnFocus={false}
      closeButtonProps={{ 'aria-label': t('common.close') }}
    >
      <div className="grid max-h-[60vh] grid-cols-[1fr_auto] gap-x-3 gap-y-2 overflow-auto text-micro">
        {TIMELINE_SHORTCUT_ROWS.map((row) => (
          <React.Fragment key={row}><span>{t(`timelineEditor.shortcuts.rows.${row}`)}</span><kbd>{timelineKeyLabel(row)}</kbd></React.Fragment>
        ))}
      </div>
    </DesignModal>
  )
}
