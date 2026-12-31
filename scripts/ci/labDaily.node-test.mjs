import assert from 'node:assert/strict'
import test from 'node:test'
import { dailyHealth, dailyPage, nextRound } from './labDaily.mjs'

const at = (beijing) => Date.parse(`2026-12-28T${beijing}:00+08:00`)
const run = (beijing, conclusion, head_sha, day = '2026-12-28') =>
  ({ created_at: `${day}T${beijing}:00+08:00`, status: conclusion ? 'completed' : 'in_progress', conclusion, head_sha })
const green = run('06:10', 'success', 'last-green', '2026-12-26')
const red = run('05:40', 'failure', 'yesterday', '2026-12-27')

test('每天清早起一次；红过的那天不往前挪，第二天还从最近一次绿的那版比起', () => {
  assert.deepEqual(nextRound({ now: at('05:23'), runs: [red, green] }), { base: 'last-green' })
  assert.match(nextRound({ now: at('04:59'), runs: [red, green] }).wait, /5 点/)
  assert.match(nextRound({ now: at('05:30'), runs: [run('05:23'), green] }).wait, /正在比/)
  assert.match(nextRound({ now: at('17:00'), runs: [run('05:23', 'success', 'today'), green] }).wait, /出过/)
})

test('同一版红两次就停，主干往前走了再起，一天到 6 次为止；早上没赶上的，晚了也补', () => {
  const failed = run('05:23', 'failure', 'today')
  const twice = [run('07:23', 'cancelled', 'today'), failed, green]
  assert.deepEqual(nextRound({ now: at('07:23'), runs: [failed, green], head: 'today' }), { base: 'last-green' })
  assert.match(nextRound({ now: at('08:23'), runs: twice, head: 'today' }).wait, /两次/)
  // 2026-12-31：05 点红了两次，13:06 修好的那份进了主干，可没有谁再起，主干每一趟都跟着红。
  assert.deepEqual(nextRound({ now: at('13:10'), runs: twice, head: 'fixed' }), { base: 'last-green' })
  const six = ['f', 'e', 'd', 'c'].map((sha, i) => run(`1${4 - i}:00`, 'failure', sha))
  assert.deepEqual(nextRound({ now: at('15:00'), runs: [...six.slice(1), ...twice], head: 'g' }), { base: 'last-green' })
  assert.match(nextRound({ now: at('15:00'), runs: [...six, ...twice], head: 'g' }).wait, /6 次/)
  assert.deepEqual(nextRound({ now: at('11:40'), runs: [green] }), { base: 'last-green' })
  assert.match(nextRound({ now: at('07:23'), runs: [red] }).wait, /第一次手动起/)
})

test('标题一眼分得开：变了几格、0 格、有格画不出来、没比成', () => {
  const page = (review, problems = []) => dailyPage({ now: at('05:52'), repo: 'o/r', run: '7', review, problems })
  const title = (count) => page({ count, summary: '正文' }).title
  assert.equal(title({ failed: 0, changed: 12 }), '样张每天比一次 · 12-28 变了 12 格')
  assert.equal(title({ failed: 0, changed: 0 }), '样张每天比一次 · 12-28 变了 0 格')
  assert.equal(title({ failed: 1, changed: 2 }), '样张每天比一次 · 12-28 画不出来 1 格，变了 2 格')
  const { body } = page({ count: { failed: 0, changed: 0 }, summary: '正文' })
  assert.match(body, /2026-12-28 05:52（北京）/)
  assert.match(body, /gh run download 7 -R o\/r -n lab-review -D lab-12-28\n/)
  assert.match(body, /正文$/)
  const broken = page(null, ['compare / select · Resolve both lab graphs：没认领的文件'])
  assert.equal(broken.title, '样张每天比一次 · 12-28 没比成')
  assert.match(broken.body, /不等于没变/)
  assert.match(broken.body, /- compare .*没认领的文件/)
  assert.doesNotMatch(broken.body, /gh run download/)
})

test('没比成当天主干必须红；没到点、正在比、已经比成不误红', () => {
  const failed = { ...run('05:23', 'failure', 'today'), html_url: 'https://github.com/o/r/actions/runs/91' }
  const timedOut = { ...run('07:23', 'cancelled', 'today'), html_url: 'https://github.com/o/r/actions/runs/92' }
  // 两个反例：今天只跑一次就挂、两次都挂（超时取消）→ 主干判红并给出重跑命令
  const red1 = dailyHealth({ now: at('08:10'), runs: [failed, green] })
  assert.equal(red1.ok, false)
  assert.match(red1.reason, /今天样张没比成.*actions\/runs\/91.*base=last-green/)
  const red2 = dailyHealth({ now: at('09:00'), runs: [timedOut, failed, green] })
  assert.equal(red2.ok, false)
  assert.match(red2.reason, /2 次均未绿.*cancelled/)
  // 正例：还没到点 / 今天还没起 / 正在重跑 / 今天已经绿过 → 不拦主干
  assert.equal(dailyHealth({ now: at('04:59'), runs: [red, green] }).ok, true)
  assert.equal(dailyHealth({ now: at('05:10'), runs: [red, green] }).ok, true)
  assert.equal(dailyHealth({ now: at('06:00'), runs: [run('05:50', null, 'today'), failed, green] }).ok, true)
  assert.equal(dailyHealth({ now: at('09:00'), runs: [run('07:30', 'success', 'today'), failed, green] }).ok, true)
})
