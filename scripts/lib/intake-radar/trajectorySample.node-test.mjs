import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildIntakeReport } from './aggregate.mjs'

const reportOf = (events, sampleLimit = 0) => buildIntakeReport({ feedbackRecords: [], newFeedbackKeys: [], newEventKeys: ['events/test'],
  eventRecords: [{ key: 'events/test', record: { payload: { events } } }], sampleLimit })
const event = props => ({ eventName: 'agent.trajectory.submitted', version: '0.25.4', props: { model: 'model-x', result: 'success', ...props } })

test('最长连错按同回合、相邻、同工具计算；普通失败与参数拒绝分开；重试证据缺失单列分母', () => {
  const failed = tool => ({ tool, result: 'failure', code: 'laneTool.tool_timed_out' })
  const rejected = { tool: 'B', errorKind: 'arg_rejected' }
  const { trajectories: [row] } = reportOf([
    event({ steps: [failed('A'), failed('A'), rejected, { tool: 'B', result: 'success' }, rejected], retryCount: 2 }),
    event({ steps: [rejected], result: 'failure', retryCount: 1 }),
    event({ steps: [] }), event({ steps: [], retryCount: 0 }),
  ])
  assert.deepEqual([row.calls, row.rejected, row.maxConsecutiveFailures], [6, 3, 2])
  assert.deepEqual([row.turns, row.successes, row.firstTry, row.firstTryKnown], [4, 3, 1, 3])
})

test('回合取样保留可读的正常对话，隐藏凭据、联系方式、未同意的正文、工具参数值', () => {
  const events = [
    event({ steps: [{ tool: 'draft', arguments: { password: 'private-argument' } }], prompt: '请检查分镜', response: 'Bearer sensitive-secret-1234567' }),
    event({ steps: [], prompt: 'fixture@example.org', response: '/Users/sensitive-name/private-file' }),
    event({ steps: [], contentIncluded: false, prompt: 'private-dialogue' }),
  ]
  const report = reportOf(events, 3)
  assert.equal(report.samples.length, 3)
  assert.equal(report.samples[0].input, '请检查分镜')
  assert.doesNotMatch(JSON.stringify(report), /sensitive-secret|private-argument|example\.org|sensitive-name|private-dialogue/)
  assert.equal(reportOf(events, 1).samples.length, 1)
  assert.equal(reportOf(events).samples, undefined)
})

test('注册身份严格成对，缺字段、原始报错、错配 class 和缺会话号均不会捏造归因或会话', () => {
  const props = { task: 'export', result: 'failure' }
  const report = reportOf([
    { class: 'vendor', code: 'generation.auth' }, { errorType: 'network', message: 'HTTP 401' },
    { class: 'account', code: 'constructor.name' }, { class: 'user', code: 'laneTool.tool_arguments_invalid' },
  ].map(fields => ({ eventName: 'task.settled', props: { ...props, ...fields } })))
  const { attributed, failures, ranking } = report.settlements
  assert.deepEqual([attributed, failures], [1, 4])
  assert.ok(ranking.every(r => r.sessions === 0 && r.missingSession === 1))
  assert.equal(ranking.find(r => r.code === 'generation.auth').status, '分类不符')
  assert.equal(ranking.find(r => r.code === 'constructor.name').status, '未登记')
})
