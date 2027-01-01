import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { makeTempDir } from '../_test-temp.mjs'
import { FIXTURE_TIMEOUT_MS, readyTreeTimeout } from '../_test-ready-timeout.mjs'
import { runNode } from '../pre-push-contracts.mjs'
import { NODE_TEST_ARGV_PREFIX } from '../pre-push-related-tests.mjs'
import {
  assertGhReadOnly,
  execGhReadSync,
  readGhJobLog,
  fetchWithRetry,
  isTransientError,
  isTransientGitFetchError,
  retryTransient,
  retryTransientSync,
} from './transientRetry.mjs'

const noSleep = async () => {}
const fetchFailed = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })

test('瞬断后重试成功，退避逐次翻倍', async () => {
  let calls = 0
  const sleeps = []
  const value = await retryTransient(async () => {
    calls += 1
    if (calls < 3) throw fetchFailed()
    return 'ok'
  }, { baseDelayMs: 100, sleep: async (ms) => { sleeps.push(ms) } })
  assert.equal(value, 'ok')
  assert.equal(calls, 3)
  assert.deepEqual(sleeps, [100, 200])
})

test('非瞬断（4xx / 权限 / 形状不对 / 域名不存在）立刻失败，只调用一次', async () => {
  for (const error of [
    Object.assign(new Error('GitHub API request failed with HTTP 403'), { httpStatus: 403 }),
    Object.assign(new Error('gh: Resource not accessible by integration (HTTP 403)'), { stderr: 'HTTP 403' }),
    new Error('Unexpected token < in JSON'),
    Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }),
  ]) {
    let calls = 0
    await assert.rejects(
      retryTransient(async () => { calls += 1; throw error }, { sleep: noSleep }),
      (thrown) => thrown === error && !/重试/.test(thrown.message),
    )
    assert.equal(calls, 1, error.message)
  }
})

test('次数用完：抛最后一个错误，message 写明重试几次', async () => {
  let calls = 0
  await assert.rejects(
    retryTransient(async () => { calls += 1; throw fetchFailed() }, { attempts: 4, sleep: noSleep }),
    (error) => /fetch failed.*重试 3 次后仍失败，共尝试 4 次/u.test(error.message) && error.retryAttempts === 4,
  )
  assert.equal(calls, 4)
})

test('isTransientError 认得 fetch / 子进程 / gh / git 的网络错误，不认被自己的超时杀掉的子进程', () => {
  assert.equal(isTransientError(fetchFailed()), true)
  assert.equal(isTransientError(Object.assign(new Error('x'), { code: 'ETIMEDOUT' })), true)
  assert.equal(isTransientError(Object.assign(new Error('Command failed: gh api'), { stderr: Buffer.from('error connecting to api.github.com') })), true)
  assert.equal(isTransientError(Object.assign(new Error('Command failed: gh api'), { stderr: 'gh: HTTP 502: Bad Gateway' })), true)
  assert.equal(isTransientError({ message: 'x', details: { stderr: 'fatal: unable to access remote: Could not resolve host: github.com' } }), true)
  assert.equal(isTransientError(Object.assign(new Error('x'), { code: 'ETIMEDOUT', signal: 'SIGKILL' })), false)
  assert.equal(isTransientError(Object.assign(new Error('gh: Not Found (HTTP 404)'), { stderr: 'HTTP 404' })), false)
  assert.equal(isTransientError('fetch failed'), false)
})

test('Git fetch retries connectivity and 5xx, while permanent errors take precedence over RPC text', () => {
  for (const [stderr, expected] of [
    ["fatal: unable to access 'https://github.com/owner/repo/': Failed to connect to github.com port 443", true],
    ['fatal: unable to access remote: Could not resolve host: github.com', true],
    ['error: RPC failed; curl 22 The requested URL returned error: 503', true],
    ['fatal: early EOF', true],
    ['error: RPC failed; HTTP 401 curl 22 The requested URL returned error: 401', false],
    ['fatal: unable to access remote: The requested URL returned error: 403', false],
    ['fatal: bad object deadbeef', false],
    ['fatal: remote error: upload-pack: not our ref deadbeef', false],
  ]) {
    assert.equal(isTransientGitFetchError({ stderr: Buffer.from(stderr) }), expected, stderr)
    assert.equal(isTransientError({ details: { command: 'git', args: ['fetch'], stderr } }), expected, stderr)
  }
  assert.equal(isTransientGitFetchError({ code: 'ETIMEDOUT', signal: 'SIGKILL' }), true)
  assert.equal(isTransientGitFetchError({ signal: 'SIGTERM', stderr: 'early EOF' }), false)
})

test('同步版：瞬断后成功 / 非瞬断不重试', () => {
  let calls = 0
  const sleeps = []
  assert.equal(retryTransientSync(() => { calls += 1; if (calls === 1) throw fetchFailed(); return 'ok' }, { sleep: (ms) => sleeps.push(ms) }), 'ok')
  assert.equal(sleeps.length, 1)
  let hard = 0
  assert.throws(() => retryTransientSync(() => { hard += 1; throw new Error('HTTP 404') }, { sleep: () => {} }), /HTTP 404/)
  assert.equal(hard, 1)
})

test('fetchWithRetry：5xx 重试、4xx 原样返回给调用方、写方法进不来', async () => {
  let calls = 0
  const response = await fetchWithRetry('https://api.github.com/x', {}, {
    fetchImpl: async () => { calls += 1; return calls === 1 ? { ok: false, status: 503 } : { ok: true, status: 200 } },
    sleep: noSleep,
  })
  assert.equal(response.status, 200)
  assert.equal(calls, 2)

  const denied = await fetchWithRetry('https://api.github.com/x', {}, { fetchImpl: async () => ({ ok: false, status: 404 }), sleep: noSleep })
  assert.equal(denied.status, 404)

  await assert.rejects(
    fetchWithRetry('https://api.github.com/x', {}, { fetchImpl: async () => ({ ok: false, status: 500 }), sleep: noSleep }),
    /HTTP 500.*重试 2 次后仍失败/u,
  )
  await assert.rejects(fetchWithRetry('https://api.github.com/x', { method: 'POST' }, { fetchImpl: async () => ({ ok: true, status: 200 }) }), /只给只读请求/)
})

test('Actions 日志只向捕获的读调用放开颜色，旧版 gh 没有该参数才退回', () => {
  const route = 'repos/org/nomi/actions/jobs/9/logs'
  const log = '\x1b[36mNOMI_HEAD_SHA: \x1b[0mabc\n'
  for (const legacy of [false, true]) {
    const calls = []
    const result = readGhJobLog((args) => {
      assertGhReadOnly(args)
      calls.push(args)
      if (legacy && args.length === 3) throw Object.assign(new Error('gh'), { stderr: Buffer.from('unknown flag: --allow-escape-sequences') })
      return log
    }, 'org/nomi', 9)
    assert.equal(result, 'NOMI_HEAD_SHA: abc\n')
    assert.deepEqual(calls, [['api', route, '--allow-escape-sequences'], ...(legacy ? [['api', route]] : [])])
  }
})

test('日志权限错误原样抛出，不重取也不当成空日志', () => {
  let calls = 0
  const denied = Object.assign(new Error('HTTP 403'), { stderr: 'HTTP 403' })
  assert.throws(() => readGhJobLog(() => { calls++; throw denied }, 'org/nomi', 9), (error) => error === denied)
  assert.equal(calls, 1)
})

test('gh 只读校验：写命令、POST、隐式 POST、mutation 都进不来', () => {
  for (const args of [
    ['pr', 'view', '1', '--json', 'body'],
    ['api', '--method', 'GET', '/repos/a/b'],
    ['api', 'repos/a/b/pulls/1/files', '--paginate', '--jq', '.[]'],
    ['api', 'graphql', '-f', 'query=query{viewer{login}}', '-F', 'owner=a'],
    ['issue', 'list', '--repo', 'a/b'],
  ]) assert.doesNotThrow(() => assertGhReadOnly(args), args.join(' '))
  for (const args of [
    ['pr', 'merge', '1'],
    ['pr', 'create'],
    ['issue', 'comment', '1'],
    ['release', 'upload', 'v1'],
    ['api', '--method', 'POST', '/x'],
    ['api', '-X', 'DELETE', '/x'],
    ['api', '/x', '-f', 'a=b'],
    ['api', 'graphql', '-f', 'query=mutation{x}'],
  ]) assert.throws(() => assertGhReadOnly(args), /execGhReadSync/, args.join(' '))
})

test('execGhReadSync 用真子进程：先瞬断一次再成功；404 只试一次', () => {
  const dir = makeTempDir('nomi-gh-retry-')
  try {
    const counter = path.join(dir, 'count')
    const script = path.join(dir, 'fake-gh.mjs')
    fs.writeFileSync(script, [
      "import fs from 'node:fs'",
      `const file = ${JSON.stringify(counter)}`,
      "const n = fs.existsSync(file) ? Number(fs.readFileSync(file, 'utf8')) : 0",
      'fs.writeFileSync(file, String(n + 1))',
      "if (process.argv[2] === 'hard') { console.error('gh: Not Found (HTTP 404)'); process.exit(1) }",
      "if (n === 0) { console.error('error connecting to api.github.com'); process.exit(1) }",
      "console.log('done')",
      '',
    ].join('\n'))
    const out = execGhReadSync([script], { bin: process.execPath }, { sleep: () => {} })
    assert.equal(out.trim(), 'done')
    assert.equal(fs.readFileSync(counter, 'utf8'), '2')
    fs.writeFileSync(counter, '0')
    assert.throws(() => execGhReadSync([script, 'hard'], { bin: process.execPath }, { sleep: () => {} }), /Command failed/)
    assert.equal(fs.readFileSync(counter, 'utf8'), '1')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

// ---- 只读调用的超时也算瞬断（2026-10-10：verify-merged 的 gh api 卡死 45 秒被掐，CI 全绿收据却红）----
// 同步调用期间父线程无法等就绪：先用真实runner观察就绪树的超时终止，
// 再把该结果交给同步重试策略。原先“子进程在短预算前写count”的隐含前提已删除。
async function observedTimeout(t) {
  const { result } = await readyTreeTimeout(t, (file, timeoutMs) =>
    runNode([...NODE_TEST_ARGV_PREFIX, file], { NODE_TEST_CONTEXT: undefined }, { timeoutMs, name: 'retry-timeout-fixture' }))
  assert.equal(result.status, 124, result.output)
  return Object.assign(new Error('spawnSync ETIMEDOUT'), { code: 'ETIMEDOUT', signal: 'SIGKILL' })
}

function withObservedTimeout(t, timeout, hangs, check) {
  let calls = 0
  const command = t.mock.method(childProcess, 'execFileSync', (_bin, _argv, options) => {
    calls += 1
    assert.equal(options.timeout, FIXTURE_TIMEOUT_MS, '每次尝试的预算不变')
    if (calls <= hangs) throw timeout
    return 'done\n'
  })
  syncBuiltinESMExports()
  try { check(); return calls } finally {
    command.mock.restore()
    syncBuiltinESMExports()
  }
}

test('execGhReadSync：第一次挂住超时、第二次成功 → 结果是绿（每次尝试的超时预算不变）', async (t) => {
  const timeout = await observedTimeout(t)
  const calls = withObservedTimeout(t, timeout, 1, () => {
    const out = execGhReadSync(['fixture'], { bin: process.execPath, timeout: FIXTURE_TIMEOUT_MS, killSignal: 'SIGKILL' }, { sleep: () => {} })
    assert.equal(out.trim(), 'done')
  })
  assert.equal(calls, 2)
})

test('execGhReadSync：一直超时 → 用满 3 次，错误信息写明「每次超时 N 毫秒，共尝试 3 次」', async (t) => {
  const timeout = await observedTimeout(t)
  const calls = withObservedTimeout(t, timeout, Infinity, () => {
    assert.throws(
      () => execGhReadSync(['fixture'], { bin: process.execPath, timeout: FIXTURE_TIMEOUT_MS, killSignal: 'SIGKILL' }, { sleep: () => {} }),
      (error) => /每次超时 1500 毫秒，共尝试 3 次/u.test(error.message) && error.retryAttempts === 3,
    )
  })
  assert.equal(calls, 3)
})

// 原生同步超时的集成契约只断言错误，不依赖“用户代码已执行”的副作用。
test('execGhReadSync：原生命令超时错误进入重试边界，不要求夹具启动完成', () => {
  assert.throws(
    () => execGhReadSync(['-e', 'setInterval(() => {}, 1000)'], { bin: process.execPath, timeout: 1, killSignal: 'SIGKILL' }, { attempts: 1 }),
    (error) => error.code === 'ETIMEDOUT' && error.signal === 'SIGKILL' && error.retryAttempts === 1,
  )
})

test('写调用超时仍然只试一次：retryTransient 默认不把超时当瞬断，execGhWriteSync 根本不重试', () => {
  let calls = 0
  const timeout = () => Object.assign(new Error('spawnSync ETIMEDOUT'), { code: 'ETIMEDOUT', signal: 'SIGKILL' })
  assert.throws(() => retryTransientSync(() => { calls += 1; throw timeout() }, { sleep: () => {} }), /ETIMEDOUT/)
  assert.equal(calls, 1)
  assert.equal(isTransientError(timeout()), false)
  assert.equal(isTransientError(timeout(), { retryTimeouts: true }), true)
  assert.equal(isTransientError(Object.assign(new Error('x'), { code: 'transport_timeout' })), false)
  assert.equal(isTransientError(Object.assign(new Error('x'), { code: 'transport_timeout' }), { retryTimeouts: true }), true)
  // 被别的信号杀掉（不是超时）：只读也不重试
  assert.equal(isTransientError(Object.assign(new Error('x'), { signal: 'SIGTERM' }), { retryTimeouts: true }), false)
})

test('fetchWithRetry：TimeoutError（AbortSignal.timeout）重试；用户主动 AbortError 不重试', async () => {
  let calls = 0
  const response = await fetchWithRetry('https://api.github.com/x', {}, {
    fetchImpl: async () => {
      calls += 1
      if (calls === 1) throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
      return { ok: true, status: 200 }
    },
    sleep: noSleep,
  })
  assert.equal(response.status, 200)
  assert.equal(calls, 2)
  let aborted = 0
  await assert.rejects(fetchWithRetry('https://api.github.com/x', {}, {
    fetchImpl: async () => { aborted += 1; throw Object.assign(new Error('aborted'), { name: 'AbortError' }) },
    sleep: noSleep,
  }), /aborted/)
  assert.equal(aborted, 1)
})

test('execGhReadSync：2 MB 的输出读得全，调用点不用自己给上限', () => {
  const size = 2 * 1024 * 1024
  const out = execGhReadSync(['-e', `process.stdout.write('x'.repeat(${size}))`], { bin: process.execPath })
  assert.equal(out.length, size)
})
