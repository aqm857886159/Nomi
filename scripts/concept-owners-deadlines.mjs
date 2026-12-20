// 概念门保留结构化 findings。日期和严重度只由 datedDebts 判定。
import { assessDebt, debtOf } from './lib/datedDebts.mjs'

export function evaluateExceptionDeadlines({ concepts, today }) {
  const findings = []
  const dueSoon = []
  for (const concept of concepts ?? []) {
    for (const deadline of concept.exception_deadlines ?? []) {
      const due = assessDebt(debtOf.exception(concept, deadline), today)
      if (due.error) findings.push({
        rule: 'registry-invalid',
        concept: concept.name,
        message: due.error,
      })
      if (due.warning) dueSoon.push(due.warning)
    }
  }
  return { findings, dueSoon }
}
