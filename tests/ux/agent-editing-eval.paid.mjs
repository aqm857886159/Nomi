#!/usr/bin/env node
// 真模型剪辑评测的付费入口。Key 由隔离副本里的 App 自己解开，跑的人不用填，也看不到。
//
//   NOMI_PAID_REHEARSAL=no-key node tests/ux/agent-editing-eval.paid.mjs
//   NOMI_SPEND_OK=1 node tests/ux/agent-editing-eval.paid.mjs --rates <当天价目.json>
// 不带 --stage 就是 3 次的小样。参数、价目格式和怎么看结果见 evals/agent-editing/README.md。
import { openPaidWalk } from './_paidRun.mjs'
import { assertNoKeyLeft, door } from '../../evals/agent-editing/paid.mjs'

door.open = (models, deps) => openPaidWalk('agent-editing-eval.paid.mjs', 'agent-editing-eval', models, deps)
try {
  try { await import('../../evals/agent-editing/run.mjs') }
  finally { assertNoKeyLeft() }
  process.exitCode = 0
} catch (error) {
  console.error(error.stack)
  process.exitCode ||= 1
}
