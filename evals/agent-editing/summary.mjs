import { editOf, gate, isTimelineTool } from './fixture.mjs'
import { phases } from './timing.mjs'

// Why a tool refused, from the code in its own message. A code on neither list is unexplained, and counts as our bug.
export const causes = [['args', '写错参数'], ['state', '片子状态变了'], ['vendor', '供应商'], ['unclear', '说不清']]
const stateCodes = /^(move_overlap|place_occupied|ripple_(overlap|inside_clip|before_zero)|source_window_overlap|clip_audio_fade_overlap|(clip|track|text_clip)_not_found|clip_id_duplicate|(text|split)_id_conflict|\w*(stale|revision)\w*)$/
const argCodes = /^(tool_arguments_invalid|wrong_verb|unknown_tool|task_reference_required|track_type_mismatch|split_out_of_range|\w+_(invalid|required|unsupported)|source_window_out_of_range)$/
function causeOf(text) {
  const code = /\(([a-z][a-z0-9_]{2,})\)/.exec(text.split('\n', 1)[0])?.[1]
  if (code && stateCodes.test(code)) return { cause: 'state', code }
  if ((code && argCodes.test(code)) || /^Validation failed for tool/.test(text)) return { cause: 'args', code }
  return { cause: code === 'generation_provider_unavailable' ? 'vendor' : 'unclear', code }
}

// The kinds of edit each task calls for. Anything else means the wrong tool was picked, even if it was undone later.
// Tasks without a row have no such number.
const allowed = { T01: ['place'], T02: ['trim', 'split', 'remove'], T03: ['move'], T03b: ['move'], T04: ['remove', 'move'], T04b: ['remove', 'move'],
  T05: ['replace', 'remove', 'place'], T07: ['transition'], T08: ['text'], T09: ['place', 'trim', 'clip-audio'],
  T10: ['aspect', 'clip-framing'], T12: ['aspect', 'trim', 'place', 'text', 'clip-audio', 'clip-framing'],
  T19: ['place'], N02: [],
  T20: ['remove', 'move', 'transition', 'text'], T21: ['place', 'trim', 'clip-audio'], T22: ['text'], T23: ['split'],
  T24: ['place-voiceovers', 'place'], T25: ['trim', 'replace-clip-audio', 'clip-audio', 'place'] }
export const wrongTools = (calls, id) => allowed[id] ? calls.filter(call =>
  ['generate', 'export_video'].includes(call.name) || editOf(call)?.some(({ kind }) => !allowed[id].includes(kind))).length : null

// What a trial did on the way, for finding causes. None of it changes a verdict.
export function processFacts(calls, id) {
  const failed = calls.filter(call => call.isError).map(call => ({ tool: call.name, ...causeOf(call.resultText ?? '') }))
  const done = call => call.hasResult && !call.isError
  const lastEdit = calls.findLastIndex(call => isTimelineTool(call.name) && call.args?.validateOnly !== true && done(call))
  return { calls: calls.length, asked: calls.filter(call => call.name === 'ask_user').length, wrongTools: wrongTools(calls, id),
    errors: Object.fromEntries(causes.map(([key]) => [key, failed.filter(item => item.cause === key).length])),
    unclear: failed.filter(item => item.cause === 'unclear').map(item => item.tool + '（' + (item.code ?? '无错误码') + '）'),
    // preview_timeline is the one tool that shows the model the composed picture. No edit, nothing to check.
    looked: lastEdit < 0 ? null : calls.slice(lastEdit + 1).some(call => call.name === 'preview_timeline' && done(call)) }
}

// Three runs of the twelve gate tasks per model slot. A slot passes at 33 of 36 with no run stopped by the breaker.
export const runsPerTask = 3
export const needed = 33

const by = (rows, key) => Object.entries(Object.groupBy(rows, key))
const slot = row => [row.provider, row.modelKey ?? 'offline', row.mode].filter(Boolean).join('/')
const count = (rows, test) => rows.filter(test).length
// Only tasks that say which tools fit have this number.
const wrongTotal = rows => {
  const known = rows.map(row => row.process?.wrongTools).filter(Number.isFinite)
  return known.length ? known.reduce((n, value) => n + value, 0) : '没有'
}

export function summarize(rows) {
  return by(rows, slot).map(([name, all]) => {
    // A run that was cut off has no verdict: it is neither right nor wrong, and the slot then has too few runs to judge.
    const runs = all.filter(row => gate.includes(row.id) && !row.unfinished)
    const complete = gate.every(id => count(runs, row => row.id === id) === runsPerTask) && !all.some(row => gate.includes(row.id) && row.unfinished)
    const right = count(runs, row => row.right), stopped = count(runs, row => row.stopped)
    return { slot: name, runs: runs.length, right, refusals: runs.reduce((n, row) => n + (row.refusals ?? 0), 0), stopped, wrongTools: wrongTotal(all),
      unfinished: count(all, row => row.unfinished && gate.includes(row.id)), otherUnfinished: count(all, row => row.unfinished && !gate.includes(row.id)),
      verdict: !complete ? 'incomplete' : right >= needed && !stopped ? 'pass' : 'fail',
      // Reported beside the line, never part of it: how many tasks can be done at all, and how many every time.
      anyRight: by(runs, row => row.id).filter(([, mine]) => mine.some(row => row.right)).length,
      allRight: by(runs, row => row.id).filter(([, mine]) => mine.length === runsPerTask && mine.every(row => row.right)).length,
      tasks: by(all, row => row.id).map(([id, mine]) => ({ id, runs: count(mine, row => !row.unfinished), unfinished: count(mine, row => row.unfinished),
        passed: count(mine, row => row.passed), right: count(mine, row => row.right) })) }
  })
}

const verdicts = { pass: '达标', fail: '没达标', incomplete: '遍数不够：没跑满 ' + gate.length * runsPerTask + ' 次，不下结论' }
const model = row => row.modelKey ? row.provider + '/' + row.modelKey : 'offline'
const seconds = ms => (ms / 1000).toFixed(1)
export const median = sorted => (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2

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

function processRows(rows) {
  return by(rows, row => model(row) + '\t' + row.id).map(([key, mine]) => {
    const known = mine.filter(row => row.process), sum = read => known.length ? known.reduce((n, row) => n + read(row), 0) : '没有'
    const looked = known.filter(row => row.process.looked !== null)
    return [...key.split('\t'), mine.length, sum(row => row.process.calls), sum(row => row.process.asked),
      mine.reduce((n, row) => n + (row.cards?.length ?? 0), 0), wrongTotal(mine), ...causes.map(([cause]) => sum(row => row.process.errors[cause])),
      !known.length ? '没有' : !looked.length ? '没改动' : looked.filter(row => row.process.looked).length + '/' + looked.length,
      mine.length - known.length]
  })
}

export function markdown(rows) {
  const slots = summarize(rows)
  const unclear = rows.flatMap(row => (row.process?.unclear ?? []).map(item => '- ' + model(row) + ' ' + row.id + '：' + item))
  return ['# 改时间轴写得对不对', '',
    ...(unclear.length ? ['**说不清原因的工具报错（当我们的 bug 查）**', '', ...unclear, ''] : []),
    '一次写对：改时间轴从头到尾没被拒过，成片时间轴也对；没动手不算。达标：' + gate.length * runsPerTask + ' 次里至少对 ' + needed + ' 次，而且没有一次连错到被停。', '',
    table(['模型位', '跑了', '一次写对', '至少一遍对的题', '三遍都对的题', '被拒次数', '连错到被停', '选错工具', '达标题没跑完', '其他题没跑完', '结论'], slots.map(s => [s.slot, s.runs, s.right, s.anyRight + '/' + gate.length, s.allRight + '/' + gate.length, s.refusals, s.stopped, s.wrongTools, s.unfinished, s.otherUnfinished, verdicts[s.verdict]])), '',
    table(['模型位', '题', '算进达标线', '跑了', '判过', '一次写对', '没跑完'], slots.flatMap(s => s.tasks.map(t =>
      [s.slot, t.id, gate.includes(t.id) ? '是' : '否', t.runs, t.passed, t.id.startsWith('N') ? '不适用' : t.right, t.unfinished]))), '',
    '## 过程（只报不判）', '',
    '次数是该题各遍相加。「交前看过画面」= 最后一次改动之后用 preview_timeline 看过的遍数 / 有改动的遍数。「选错工具」= 做了这道题用不着的那种改动，后来撤掉也算；没列出该用哪种的题没有这个数。「没有」= 存档里没有这个数。', '',
    table(['模型', '题', '遍数', '调用工具', '提问', '确认卡', '选错工具', ...causes.map(([, label]) => label), '交前看过画面', '缺过程记录的遍数'], processRows(rows)), '',
    '## 输入命中缓存', '',
    table(['模型', '全部请求', '每题第 1 次请求', '之后各次请求', '命中数不可信（按全价算）'], cacheRows(rows)), '',
    '## 等的时间花在哪', '',
    '每题各段加总，再按模型取中位数和最慢的一题，单位秒。「等点确认」由评测脚本代点，不代表真人要等多久。「没有」= 轨迹里缺这个数，题照算。', '',
    table(['模型', '哪一段', '中位数', '最慢', '有数的题', '没有的题'], timingRows(rows)), ''].join('\n')
}
