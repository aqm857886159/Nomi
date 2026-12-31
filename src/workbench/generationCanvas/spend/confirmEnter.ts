import type { KeyboardEvent } from 'react'
import { isPromptCompositionKey } from '../../assets/promptSuggestionMenu'

/**
 * 「按回车 = 点头花钱」的唯一判据：只认新按下的一下单独的回车。
 *
 * ⌘ 回车发出去、手还没松，确认就弹出来了，接着到的是同一下的连发。按住不放的、带修饰键的、输入法选字的，
 * 都是上一个动作的尾巴，不是点头。画布 / 分镜的确认框和 Agent 面板的付费条都问这里，不各写一份。
 */
export function isConfirmEnter(event: KeyboardEvent): boolean {
  return event.key === 'Enter' && !event.repeat
    && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
    && !isPromptCompositionKey(event.nativeEvent)
}

/** 确认按钮也会被空格原生触发。连按和输入法选字都不算新的操作。 */
export function guardConfirmButtonKey(event: KeyboardEvent): void {
  if (event.key === 'Enter' && !isConfirmEnter(event)) event.preventDefault()
  if (event.key === ' ' && (event.repeat || isPromptCompositionKey(event.nativeEvent))) event.preventDefault()
}
