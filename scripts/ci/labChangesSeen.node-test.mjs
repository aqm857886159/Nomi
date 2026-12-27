import assert from 'node:assert/strict'
import test from 'node:test'
import { labChangesVerdict, recheck, recheckDecision } from './labChangesSeen.mjs'

const mark = '0123456789ab'
const ok = (input) => labChangesVerdict({ mark, body: '', ...input }).ok

test('没变就过；变了要写这一批的图号', () => {
  assert.equal(ok({ changed: '0', mark: '' }), true)
  assert.equal(ok({ changed: '3' }), false)
  assert.equal(ok({ changed: '3', body: `改了按钮。\n\n图看过 ${mark}` }), true)
  assert.equal(ok({ changed: '3', body: `- 图看过：\`${mark}\`` }), true)
  assert.match(labChangesVerdict({ changed: '3', mark, body: '' }).reason, new RegExp(`3 格.*图看过 ${mark}`))
})

test('别的批次、只写图号、写在注释里、图号被截断或拉长，都不算看过', () => {
  for (const body of ['图看过 ffffffffffff', mark, `<!-- 图看过 ${mark} -->`, `<!-- 图看过 ${mark}`, '图看过 0123456789a', `图看过 ${mark}c`, '图看过']) {
    assert.equal(ok({ changed: '1', body }), false, body)
  }
  assert.equal(ok({ changed: '1', body: `图看过 ffffffffffff\n图看过 ${mark}` }), true)
})

test('读不到结果一律拦，不当成没变', () => {
  for (const changed of ['', undefined, 'null', '-1']) assert.equal(ok({ changed, body: `图看过 ${mark}` }), false, String(changed))
  for (const missing of ['', undefined]) assert.equal(ok({ changed: '2', mark: missing, body: '图看过' }), false)
})

const job = (name, conclusion, status = 'completed') => ({ id: name.length, name, status, conclusion })
const red = job('Quality Gate', 'failure')

test('只有别的都过了、就差汇总红着，才重跑汇总', () => {
  const decide = (...jobs) => recheckDecision(jobs, 'Quality Gate').action
  assert.equal(decide(red, job('Unit (1)', 'success'), job('Mac Package', 'skipped')), 'rerun')
  assert.equal(decide(red, job('Unit (1)', 'failure')), 'stop')
  assert.equal(decide(red, job('Unit (1)', 'cancelled')), 'stop')
  assert.equal(decide(red, job('Unit (1)', null, 'in_progress')), 'stop')
  assert.equal(decide(job('Quality Gate', 'success'), job('Unit (1)', 'success')), 'stop')
  assert.equal(decide(job('Quality Gate', null, 'in_progress'), job('Unit (1)', 'success')), 'wait')
  assert.equal(decide(job('Unit (1)', 'success')), 'stop')
})

function github({ body, polls }) {
  const calls = []
  return {
    calls,
    gh: (route, method = 'GET') => {
      calls.push(`${method} ${route.replace('repos/o/r', '')}`)
      if (method === 'POST') return undefined
      if (route.includes('/pulls/')) return { body, head: { sha: 'abc' } }
      if (route.includes('/workflows/')) return { workflow_runs: [{ id: 7, name: 'Quality Gate' }] }
      return { jobs: polls.length > 1 ? polls.shift() : polls[0] }
    },
  }
}
const env = { GITHUB_REPOSITORY: 'o/r', NOMI_PR_NUMBER: '9' }

test('正文补上图号后只重跑汇总那一个作业；没写图号连运行都不查', async () => {
  const unit = job('Unit (1)', 'success')
  const written = github({ body: `图看过 ${mark}`, polls: [[job('Quality Gate', null, 'in_progress'), unit], [red, unit]] })
  const waits = []
  await recheck({ env, gh: written.gh, sleep: async (ms) => waits.push(ms) })
  assert.deepEqual(waits, [10_000])
  assert.equal(written.calls.at(-1), `POST /actions/jobs/${red.id}/rerun`)
  assert.equal(written.calls.filter((call) => call.startsWith('POST')).length, 1)

  const silent = github({ body: '改了文案', polls: [[red]] })
  await recheck({ env, gh: silent.gh })
  assert.deepEqual(silent.calls, ['GET /pulls/9'])
})
