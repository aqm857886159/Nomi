// 概念门保留结构化 findings。日期、归属和严重度只由 datedDebts 判定。
import { assessDebt, exceptionDebt } from './lib/datedDebts.mjs'

export function evaluateExceptionDeadlines({ concepts, today, debtContext }) {
  const findings = []
  const dueSoon = []
  for (const concept of concepts ?? []) {
    for (const deadline of concept.exception_deadlines ?? []) {
      const due = assessDebt(exceptionDebt(concept, deadline), today, debtContext)
      if (due.error) findings.push({
        rule: due.state === 'invalid' ? 'registry-invalid' : 'exception-expired',
        concept: concept.name,
        message: due.error,
      })
      if (due.warning) dueSoon.push(due.warning)
    }
  }
  return { findings, dueSoon }
}
