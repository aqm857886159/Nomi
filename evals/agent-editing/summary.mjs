import { gate } from './fixture.mjs'
import { phases } from './timing.mjs'

// Three runs of the twelve gate tasks per model slot. A slot passes at 33 of 36 with no run stopped by the breaker.
export const runsPerTask = 3
export const needed = 33

const by = (rows, key) => Object.entries(Object.groupBy(rows, key))
const slot = row => [row.provider, row.modelKey ?? 'offline', row.mode].filter(Boolean).join('/')
const count = (rows, test) => rows.filter(test).length

export function summarize(rows) {
  return by(rows, slot).map(([name, all]) => {
    // A run that was cut off has no verdict: it is neither right nor wrong, and the slot then has too few runs to judge.
    const runs = all.filter(row => gate.includes(row.id) && !row.unfinished)
    const complete = gate.every(id => count(runs, row => row.id === id) === runsPerTask) && !all.some(row => gate.includes(row.id) && row.unfinished)
    const right = count(runs, row => row.right), stopped = count(runs, row => row.stopped)
    return { slot: name, runs: runs.length, right, refusals: runs.reduce((n, row) => n + (row.refusals ?? 0), 0), stopped,
      unfinished: count(all, row => row.unfinished && gate.includes(row.id)), otherUnfinished: count(all, row => row.unfinished && !gate.includes(row.id)),
      verdict: !complete ? 'incomplete' : right >= needed && !stopped ? 'pass' : 'fail',
      tasks: by(all, row => row.id).map(([id, mine]) => ({ id, runs: count(mine, row => !row.unfinished), unfinished: count(mine, row => row.unfinished),
        passed: count(mine, row => row.passed), right: count(mine, row => row.right) })) }
  })
}

const verdicts = { pass: '达标', fail: '没达标', incomplete: '遍数不够：没跑满 ' + gate.length * runsPerTask + ' 次，不下结论' }
const model = row => row.modelKey ? row.provider + '/' + row.modelKey : 'offline'
const seconds = ms => (ms / 1000).toFixed(1)
const median = sorted => (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2

// Each trial's wait per phase, then the middle and the slowest trial of each model. A trial without a number still ran.
function timingRows(rows) {
  return by(rows, model).flatMap(([name, mine]) => phases.map(([key, label]) => {
    const values = mine.map(row => row.timing?.[key]).filter(Number.isFinite).sort((a, b) => a - b)
    return [name, label, values.length ? seconds(median(values)) : '没有', values.length ? seconds(values.at(-1)) : '没有',
      values.length, mine.length - values.length]
  }))
}

// How much of the input came from the vendor's cache. The first request of a trial and the later ones are kept apart:
// only the later ones show whether a turn pays again for what it already sent.
const hitRate = items => {
  const total = key => items.reduce((n, item) => n + (item[key] ?? 0), 0)
  return total('prompt') ? Math.round(total('cached') / total('prompt') * 100) + '%（' + items.length + ' 次请求）' : '没有用量记录'
}
function cacheRows(rows) {
  return by(rows, model).map(([name, mine]) => {
    const trials = mine.map(row => row.usage ?? [])
    return [name, hitRate(trials.flat()), hitRate(trials.flatMap(usage => usage.slice(0, 1))), hitRate(trials.flatMap(usage => usage.slice(1))),
      mine.reduce((n, row) => n + (row.badCacheCounts ?? 0), 0)]
  })
}

// A cut run that the evaluation went past leaves no error behind, and a later finished run resets the exit code.
// So the whole run decides it here: an earlier failure code stays, and any unfinished run is one.
export const exitCode = (rows, current) => current || (rows.some(row => row.unfinished) ? 1 : 0)

const table = (head, rows) => [head, head.map(() => '---'), ...rows].map(cells => '| ' + cells.join(' | ') + ' |').join('\n')

export function markdown(rows) {
  const slots = summarize(rows)
  return ['# 改时间轴写得对不对', '',
    '一次写对：改时间轴从头到尾没被拒过，成片时间轴也对；没动手不算。达标：' + gate.length * runsPerTask + ' 次里至少对 ' + needed + ' 次，而且没有一次连错到被停。', '',
    table(['模型位', '跑了', '一次写对', '被拒次数', '连错到被停', '达标题没跑完', '其他题没跑完', '结论'], slots.map(s => [s.slot, s.runs, s.right, s.refusals, s.stopped, s.unfinished, s.otherUnfinished, verdicts[s.verdict]])), '',
    table(['模型位', '题', '算进达标线', '跑了', '判过', '一次写对', '没跑完'], slots.flatMap(s => s.tasks.map(t =>
      [s.slot, t.id, gate.includes(t.id) ? '是' : '否', t.runs, t.passed, t.id.startsWith('N') ? '不适用' : t.right, t.unfinished]))), '',
    '## 输入命中缓存', '',
    table(['模型', '全部请求', '每题第 1 次请求', '之后各次请求', '命中数不可信（按全价算）'], cacheRows(rows)), '',
    '## 等的时间花在哪', '',
    '每题各段加总，再按模型取中位数和最慢的一题，单位秒。「等点确认」由评测脚本代点，不代表真人要等多久。「没有」= 轨迹里缺这个数，题照算。', '',
    table(['模型', '哪一段', '中位数', '最慢', '有数的题', '没有的题'], timingRows(rows)), ''].join('\n')
}
