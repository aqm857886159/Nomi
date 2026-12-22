import { gate } from './fixture.mjs'

// Three runs of the twelve gate tasks per model slot. A slot passes at 33 of 36 with no run stopped by the breaker.
export const runsPerTask = 3
export const needed = 33

const by = (rows, key) => Object.entries(Object.groupBy(rows, key))
const slot = row => [row.provider, row.modelKey ?? 'offline', row.mode].filter(Boolean).join('/')
const count = (rows, test) => rows.filter(test).length

export function summarize(rows) {
  return by(rows, slot).map(([name, all]) => {
    const runs = all.filter(row => gate.includes(row.id))
    const complete = gate.every(id => count(runs, row => row.id === id) === runsPerTask)
    const right = count(runs, row => row.right), stopped = count(runs, row => row.stopped)
    return { slot: name, runs: runs.length, right, refusals: runs.reduce((n, row) => n + (row.refusals ?? 0), 0), stopped,
      verdict: !complete ? 'incomplete' : right >= needed && !stopped ? 'pass' : 'fail',
      tasks: by(all, row => row.id).map(([id, mine]) => ({ id, runs: mine.length, passed: count(mine, row => row.passed), right: count(mine, row => row.right) })) }
  })
}

const verdicts = { pass: '达标', fail: '没达标', incomplete: '没跑满 ' + gate.length * runsPerTask + ' 次，不下结论' }
const table = (head, rows) => [head, head.map(() => '---'), ...rows].map(cells => '| ' + cells.join(' | ') + ' |').join('\n')

export function markdown(rows) {
  const slots = summarize(rows)
  return ['# 改时间轴写得对不对', '',
    '一次写对：改时间轴从头到尾没被拒过，成片时间轴也对；没动手不算。达标：' + gate.length * runsPerTask + ' 次里至少对 ' + needed + ' 次，而且没有一次连错到被停。', '',
    table(['模型位', '跑了', '一次写对', '被拒次数', '连错到被停', '结论'], slots.map(s => [s.slot, s.runs, s.right, s.refusals, s.stopped, verdicts[s.verdict]])), '',
    table(['模型位', '题', '算进达标线', '跑了', '判过', '一次写对'], slots.flatMap(s => s.tasks.map(t =>
      [s.slot, t.id, gate.includes(t.id) ? '是' : '否', t.runs, t.passed, t.id.startsWith('N') ? '不适用' : t.right]))), ''].join('\n')
}
