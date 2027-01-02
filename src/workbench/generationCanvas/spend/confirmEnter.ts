import type { KeyboardEvent } from 'react'
import { isImeComposing } from '../../../design/textEntry'

function isPlainConfirmKey(event: KeyboardEvent): boolean {
  return !event.repeat
    && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
    && !isImeComposing(event)
}

/**
 * 「按回车 = 点头花钱」的唯一判据：只认新按下的一下单独的回车。
 *
 * ⌘ 回车发出去、手还没松，确认就弹出来了，接着到的是同一下的连发。按住不放的、带修饰键的、输入法选字的，
 * 都是上一个动作的尾巴，不是点头。画布 / 分镜的确认框和 Agent 面板的付费条都问这里，不各写一份。
 */
export function isConfirmEnter(event: KeyboardEvent): boolean {
  return event.key === 'Enter' && isPlainConfirmKey(event)
}

/**
 * 确认或付费按钮也会被回车 / 空格原生触发。连按、带修饰键（如切输入法 Shift/Ctrl/Alt/⌘+空格）
 * 和输入法选字都不算新的确认，全仓共用这一个守卫。
 */
export function guardConfirmButtonKey(event: KeyboardEvent): void {
  if ((event.key === 'Enter' || event.key === ' ') && !isPlainConfirmKey(event)) event.preventDefault()
}
