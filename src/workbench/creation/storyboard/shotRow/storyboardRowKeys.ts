import type { KeyboardEvent } from 'react'
import { hasPrimaryModifier } from '../../../../design/platformShortcut'
import { isShortcutTextTarget } from '../../../shortcutSurface'

/**
 * 行级 Enter 快捷键（「回车 = 去改提示词」）**不许抢走已经聚焦的控件的那一下**。
 *
 * 2026-09-17 实测到的坑：原来的名单只列了文本录入类（`input, textarea, select, contenteditable`），
 * 于是**行内每一颗按钮**——「生成」、行尾 ⋯、画面格那排动作钮——用键盘 Tab 过去之后按 Enter，
 * 都会被这一行 `preventDefault()` 吃掉，焦点直接跳去提示词框。鼠标用户完全看不到这个问题，
 * 键盘用户则是「这颗钮按不动」。
 *
 * 判据改成「这一下 Enter 本来就属于某个控件吗」，而不是「是不是在打字」——
 * 按钮、链接、combobox 的 Enter 都是它们自己的。行自己是个 `div`，不在这张名单里，
 * 所以焦点真落在行上时快捷键照旧。
 */
const ENTER_BELONGS_TO_CONTROL =
  'input, textarea, select, button, a[href], [contenteditable="true"], [role="button"], [role="combobox"], [role="option"], [role="switch"]'

type RowKeyActions = {
  /** 这一行现在能开的生成；锁定、缺参考、忙着时为空，快捷键也就开不出来。 */
  generate: (() => void) | undefined
  move: ((direction: -1 | 1) => void) | undefined
  focus: ((direction: -1 | 1) => void) | undefined
}

/** 弹出菜单经 portal 冒上来的键不是行的；组字中的键归输入法。 */
function ownsKey(event: KeyboardEvent<HTMLElement>): boolean {
  return event.target instanceof Node && event.currentTarget.contains(event.target) && !event.nativeEvent.isComposing
}

/** 分镜行的全部快捷键。 */
export function storyboardRowKeys({ generate, move, focus }: RowKeyActions) {
  return {
    // ⌘/Ctrl+回车归行：在捕获阶段先认下，提示词编辑器就不会同时插一个换行。
    onKeyDownCapture(event: KeyboardEvent<HTMLElement>): void {
      if (!hasPrimaryModifier(event) || event.key !== 'Enter' || !ownsKey(event)) return
      event.preventDefault()
      event.stopPropagation()
      generate?.()
    },
    onKeyDown(event: KeyboardEvent<HTMLElement>): void {
      if (!ownsKey(event)) return
      const arrow = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0
      if (arrow !== 0) {
        // 在框里打字时上下键（含 Alt）归文字；控件自己用掉的（下拉触发钮）也不再挪行。
        if (event.defaultPrevented || isShortcutTextTarget(event.target)) return
        if (event.altKey) {
          event.preventDefault()
          move?.(arrow)
        } else focus?.(arrow)
      } else if (event.key === 'Enter' && !(event.target instanceof HTMLElement && event.target.closest(ENTER_BELONGS_TO_CONTROL))) {
        event.preventDefault()
        const box = event.currentTarget.querySelector<HTMLElement>('[data-prompt-box="true"] [contenteditable="true"]')
        box?.focus()
      }
    },
  }
}
