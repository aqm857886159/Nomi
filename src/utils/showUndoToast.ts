/** Shared Undo UI. The caller owns the operation and its commit deadline. */
import { createElement, useEffect, useState } from 'react'
import { useToastStore } from '../ui/toast'
import i18n from '../i18n'

export type UndoToastOptions = {
  message: string
  onUndo: () => void
  durationMs?: number
  /** Absolute deadline for operations whose timer continues while the toast is hovered. */
  countdownUntil?: number
  /**
   * 这次撤销现在还成立吗？返回 false = 这笔编辑已经被别的途径撤掉了，
   * 此时点「撤销」会撤到**别人头上**，所以整个动作作废（连 toast 一起收掉）。
   *
   * 不给就是「永远可撤」——只适用于撤销目标不会被外部改动的场景。
   */
  isUndoable?: () => boolean
  /**
   * 订阅「撤销目标可能失效」的变化源，用于在失效时**主动收掉这张 toast**。
   * 返回退订函数。只在配了 `isUndoable` 时有意义。
   *
   * 为什么需要它：只在点击时拦，会留下一个点了没反应的哑巴按钮——
   * 用户看到的是「撤销坏了」。失效就让它消失，才是诚实的界面。
   * 收掉与退订都由 toast 所有者（ToastValidity）负责，这里只交出这两个函数。
   */
  watchUndoable?: (recheck: () => void) => () => void
}

const DEFAULT_DURATION_MS = 5000
let undoOperationSequence = 0

function UndoCountdown({ message, until }: { message: string; until: number }) {
  const [now, setNow] = useState(Date.now)
  const seconds = Math.max(0, Math.ceil((until - now) / 1000))
  useEffect(() => {
    if (!seconds) return
    const tick = setTimeout(() => setNow(Date.now()), until - (seconds - 1) * 1000 - Date.now())
    return () => clearTimeout(tick)
  }, [until, seconds])
  return `${message} (${seconds}s)`
}

export function showUndoToast({
  message,
  onUndo,
  durationMs = DEFAULT_DURATION_MS,
  countdownUntil,
  isUndoable,
  watchUndoable,
}: UndoToastOptions): void {
  let consumed = false

  // 判定本身抛了 = 证不出「撤的是自己那笔」= 按不可撤处理。
  // 宁可少撤一次，也不能误撤别人的成果。
  const stillUndoable = (): boolean => {
    if (!isUndoable) return true
    try { return isUndoable() } catch { return false }
  }

  const id = useToastStore.getState().push({
    id: `undo:${++undoOperationSequence}`,
    reason: 'undo-operation',
    message: countdownUntil === undefined ? message : createElement(UndoCountdown, { message, until: countdownUntil }),
    type: 'success',
    ttl: durationMs,
    actionLabel: i18n.t('common.undo'),
    // 「前提失效就撤回这条提示」由 toast 所有者统一负责：失效了它收掉提示、连同那个撤不动的按钮，
    // 提示到点 / 被关时它退订。这里只交出两件事：怎么问「还能撤吗」、谁会告诉我「可能变了」。
    ...(isUndoable && watchUndoable ? { validWhile: { isValid: stillUndoable, subscribe: watchUndoable } } : {}),
    onAction: () => {
      if (consumed) return
      // 过期判定放在**点击那一刻**：toast 挂在屏上期间世界会变，
      // 弹出时可撤不代表 8 秒后还可撤。这里失败就静默作废，
      // 绝不退化成「无条件弹一层撤销栈」——那正是会误伤别人成果的写法。
      if (!stillUndoable()) {
        consumed = true
        useToastStore.getState().remove(id)
        return
      }
      consumed = true
      try { onUndo() } catch { /* swallow undo failures, toast UI 已消失 */ }
    },
  })
}
