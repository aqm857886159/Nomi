// 概念登记里例外的到期判定（从 concept-owners-lib.mjs 拆出：那边是存量超线文件，只减不增）。
// 纯函数：输入登记的概念与「今天」，输出 findings（过期，判红）与 dueSoon（14 天内到期，只警告）。
import { describeDue, DUE_SOON_TAG, dueStatus } from './lib/datedDebts.mjs'

/**
 * 例外登记的到期日是门岗承诺，不是备注；到期后的每次合同检查都必须红（findings）。
 * 14 天内到期的进 dueSoon（只警告、不判红）——到期判定只认 scripts/lib/datedDebts.mjs 的 dueStatus 一处。
 */
export function evaluateExceptionDeadlines({ concepts, today }) {
  const findings = []
  const dueSoon = []
  for (const concept of concepts ?? []) {
    for (const deadline of concept.exception_deadlines ?? []) {
      const due = dueStatus(deadline.due, today)
      if (due.state === 'expired') {
        findings.push({
          rule: 'exception-expired',
          concept: concept.name,
          message: `例外 ${deadline.id} 已于 ${deadline.due} 到期（今天 ${today}）：${deadline.reason}`,
        })
      } else if (due.state === 'due-soon') {
        dueSoon.push(`${DUE_SOON_TAG} 概念例外「${concept.name}」#${deadline.id}：${describeDue(deadline.due, due.daysLeft)}，过期即红（${deadline.reason}）`)
      }
    }
  }
  return { findings, dueSoon }
}
