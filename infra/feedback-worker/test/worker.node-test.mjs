// 接收端的纯函数级测试：路由 / 认证 / 大小 / 编号 / 落盘布局。
// 用 node --test 跑（本机没装 wrangler，见 README），所以 R2 与 KV 各喂一个最小假实现。
// 这里刻意不测「wrangler dev 能不能起来」——那是部署步骤，不是代码判据。
import assert from 'node:assert/strict'
import test from 'node:test'
import 'tsx'
const { default: worker } = await import('../src/worker.mjs')

function fakeEnv({ token = 'dev-token', kv = true, bucket = true } = {}) {
  const puts = []
  const store = new Map()
  return {
    puts,
    env: {
      INTAKE_TOKEN: token,
      INTAKE_BUCKET: bucket ? { put: async (key, body, options) => { puts.push({ key, body, options }) } } : undefined,
      INTAKE_KV: kv
        ? {
          get: async (key) => store.get(key) ?? null,
          put: async (key, value) => { store.set(key, value) },
        }
        : undefined,
    },
  }
}

const post = (path, body, { token = 'dev-token', headers = {} } = {}) =>
  new Request(`https://intake.example/${path.replace(/^\//, '')}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

test('存活探针不泄露任何内部状态', async () => {
  const { env } = fakeEnv()
  const response = await worker.fetch(new Request('https://intake.example/'), env)
  assert.equal(response.status, 200)
  const text = await response.text()
  assert.equal(text.trim(), 'nomi-feedback-intake')
  // 桶名、版本、条数都不许出现在探针里。
  assert.ok(!/bucket|version|count/i.test(text))
})

test('未知路由 404，GET 打到 POST 路由是 405', async () => {
  const { env } = fakeEnv()
  assert.equal((await worker.fetch(post('/v1/nope', {}), env)).status, 404)
  const get = new Request('https://intake.example/v1/feedback', { headers: { authorization: 'Bearer dev-token' } })
  assert.equal((await worker.fetch(get, env)).status, 405)
})

test('令牌不对一律 401，且在读 body 之前就拒', async () => {
  const { env, puts } = fakeEnv()
  for (const token of ['', 'wrong', 'dev-toke', 'dev-tokenn']) {
    const response = await worker.fetch(post('/v1/feedback', { summary: 'x' }, { token }), env)
    assert.equal(response.status, 401, `token=${JSON.stringify(token)} 应当 401`)
  }
  assert.equal(puts.length, 0, '认证失败不许落盘')
})

test('缺少 Authorization 头也是 401', async () => {
  const { env } = fakeEnv()
  const request = new Request('https://intake.example/v1/feedback', { method: 'POST', body: '{}' })
  assert.equal((await worker.fetch(request, env)).status, 401)
})

test('桶没绑 500 —— 静默丢数据比报错更糟', async () => {
  const { env } = fakeEnv({ bucket: false })
  assert.equal((await worker.fetch(post('/v1/feedback', { summary: 'x' }), env)).status, 500)
})

test('body 太大 413；content-length 撒谎也拦得住', async () => {
  const { env } = fakeEnv()
  const huge = JSON.stringify({ blob: 'x'.repeat(3 * 1024 * 1024) })
  assert.equal((await worker.fetch(post('/v1/feedback', huge), env)).status, 413)
  // 声明成 1 字节，实际三兆：实际长度必须再量一次。
  const lying = await worker.fetch(post('/v1/feedback', huge, { headers: { 'content-length': '1' } }), env)
  assert.equal(lying.status, 413)
})

test('不是 JSON 对象一律 400', async () => {
  const { env, puts } = fakeEnv()
  for (const body of ['not json', '[]', 'null', '"a string"', '42']) {
    assert.equal((await worker.fetch(post('/v1/events', body), env)).status, 400, `body=${body}`)
  }
  assert.equal(puts.length, 0)
})

test('反馈返回可引用编号，序号逐条递增，主键是 uuid', async () => {
  const { env, puts } = fakeEnv()
  const first = await (await worker.fetch(post('/v1/feedback', { summary: 'a' }), env)).json()
  const second = await (await worker.fetch(post('/v1/feedback', { summary: 'b' }), env)).json()
  assert.match(first.id, /^NF-\d{4}-\d{4}$/)
  assert.equal(Number(second.id.slice(-4)), Number(first.id.slice(-4)) + 1)
  assert.notEqual(first.ref, second.ref)
  // 落盘键用 uuid，不用编号：编号可能撞，uuid 不会（README 第 2 条）。
  assert.equal(puts.length, 2)
  for (const put of puts) assert.match(put.key, /^feedback\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]{36}\.json$/)
  assert.notEqual(puts[0].key, puts[1].key)
})

test('KV 挂了反馈照样落盘，只是编号退化成随机', async () => {
  const { env, puts } = fakeEnv()
  env.INTAKE_KV = { get: async () => { throw new Error('kv down') }, put: async () => { throw new Error('kv down') } }
  const body = await (await worker.fetch(post('/v1/feedback', { summary: 'a' }), env)).json()
  assert.equal(body.ok, true)
  assert.match(body.id, /^NF-\d{4}-\d{4}$/)
  assert.equal(puts.length, 1, '编号只是把手，丢不得的是报告本身')
})

test('没绑 KV 也能收反馈', async () => {
  const { env, puts } = fakeEnv({ kv: false })
  const body = await (await worker.fetch(post('/v1/feedback', { summary: 'a' }), env)).json()
  assert.equal(body.ok, true)
  assert.equal(puts.length, 1)
})

const SYSTEM = { appMajor: 0, appMinor: 25, appPatch: 1, locale: 'en', osFamily: 'linux' }
const usage = (props = { capability: 'video', source: 'agent' }, eventName = 'timeline.adopted') => ({
  schemaVersion: 1, eventName, timestamp: '2026-12-27T00:00:00.000Z', sessionId: 'Abc12345_D67890xy', props, systemProps: { ...SYSTEM },
})

test('事件不发编号，报接收条数', async () => {
  const { env, puts } = fakeEnv()
  const events = await (await worker.fetch(post('/v1/events', { events: [usage(), usage(), usage()] }), env)).json()
  assert.equal(events.receipt, undefined)
  assert.equal(events.accepted, 3)
  assert.deepEqual(puts.map((put) => put.key.split('/')[0]), ['events'])
})

test('轨迹字段不符合合同则拒收', async () => {
  const { env, puts } = fakeEnv()
  const response = await worker.fetch(post('/v1/trajectories', { turn: {} }), env)
  assert.notEqual(response.status, 200)
  assert.equal(puts.length, 0)
})

test('存下来的记录把客户端原文与到达元数据分开放，且不含身份信息', async () => {
  const { env, puts } = fakeEnv()
  const request = post('/v1/feedback', { summary: 'a', note: 'b' })
  request.headers.set('user-agent', 'Nomi/0.22.0')
  request.headers.set('cf-connecting-ip', '203.0.113.7')
  await worker.fetch(request, env)
  const record = JSON.parse(puts[0].body)
  assert.deepEqual(record.payload, { summary: 'a', note: 'b' })
  assert.equal(record.route, '/v1/feedback')
  assert.equal(record.schemaVersion, 1)
  assert.ok(record.receivedAt && record.ref && record.receipt)
  const serialized = puts[0].body
  assert.ok(!serialized.includes('203.0.113.7'), 'IP 不许落盘')
  assert.ok(!serialized.includes('Nomi/0.22.0'), 'User-Agent 不许落盘')
  assert.equal(puts[0].options.httpMetadata.contentType, 'application/json; charset=utf-8')
})


test('automatic turn is scrubbed, isolated by UTC date and never stores request metadata', async () => {
  const { env, puts } = fakeEnv()
  const props = { model: 'gpt-5', steps: [], outcome: 'completed', retryCount: 0,
    durationBucket: '1-5s', tokenBucket: '<1k', truncated: false, attachments: [{ type: 'image', sizeBucket: '<1MiB' }],
    messages: { input: 'Contact author@example.org for a storyboard', output: 'Draft ready', tools: [] } }
  const event = { schemaVersion: 1, eventName: 'agent.trajectory.submitted', timestamp: new Date().toISOString(),
    sessionId: 'Abc12345_D67890xy', props, systemProps: { appMajor: 0, appMinor: 25, appPatch: 1, locale: 'en', osFamily: 'linux' } }
  const request = post('/v1/trajectories', event, { headers: { 'User-Agent': 'test-browser', 'CF-Connecting-IP': '192.0.2.48' } })
  request.cf = { country: 'TEST_REGION' }
  assert.equal((await worker.fetch(request, env)).status, 200)
  assert.match(puts[0].key, /^trajectories\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]{36}\.json$/)
  const body = puts[0].body
  assert.match(body, /storyboard/)
  for (const secret of ['author@example.org', 'test-browser', '192.0.2.48', 'TEST_REGION']) assert.ok(!body.includes(secret))
  for (const invalid of [{ ...event, ip: 'example' }, { ...event, props: { ...props, attachments: [{ data: 'file' }] } }]) {
    assert.equal((await worker.fetch(post('/v1/trajectories', invalid), env)).status, 400)
  }
  assert.equal((await worker.fetch(post('/v1/events', { events: [event] }), env)).status, 400)
  assert.equal(puts.length, 1)
})

test('task settlement accepts the registered identity and rejects success carrying an error', async () => {
  const { env, puts } = fakeEnv()
  const event = { schemaVersion: 1, eventName: 'task.settled', timestamp: new Date().toISOString(),
    sessionId: 'Abc12345_D67890xy', props: { task: 'video.generate', result: 'failure',
      class: 'account', code: 'generation.auth', durationBucket: '>5s' },
    systemProps: { appMajor: 0, appMinor: 25, appPatch: 1, locale: 'en', osFamily: 'linux' } }
  assert.equal((await worker.fetch(post('/v1/events', { events: [event] }), env)).status, 200)
  for (const patch of [{ result: 'success' }, { class: 'ours' }, { code: 'arbitrary.text' }]) {
    const invalid = { ...event, props: { ...event.props, ...patch } }
    assert.equal((await worker.fetch(post('/v1/events', { events: [invalid] }), env)).status, 400)
  }
  assert.equal(puts.length, 1)
})

/** 一个按需产出的请求体：看得出接收端到底拉走了多少。 */
function streamed(path, { size, chunk = 64 * 1024, headers = {}, failAfter } = {}) {
  const seen = { bytes: 0, cancelled: false }
  const body = new ReadableStream({
    pull(controller) {
      if (failAfter !== undefined && seen.bytes >= failAfter) return controller.error(new Error('client went away'))
      if (seen.bytes >= size) return controller.close()
      seen.bytes += chunk
      controller.enqueue(new Uint8Array(chunk).fill(32))
    },
    cancel() { seen.cancelled = true },
  }, { highWaterMark: 0 })
  const request = new Request(`https://intake.example${path}`, {
    method: 'POST', headers: { authorization: 'Bearer dev-token', ...headers }, body, duplex: 'half',
  })
  return { seen, request }
}

for (const [name, headers] of [['没报长度', {}], ['长度撒谎', { 'content-length': '1' }]]) {
  test(`超大的包边读边量，超了当场断（${name}）`, async () => {
    const { env, puts } = fakeEnv()
    const { request, seen } = streamed('/v1/feedback', { size: 64 * 1024 * 1024, headers })
    assert.equal((await worker.fetch(request, env)).status, 413)
    assert.ok(seen.bytes < 3 * 1024 * 1024, `拉走了 ${seen.bytes} 字节`)
    assert.equal(puts.length, 0)
  })
}

test('多字节正文按字节量：中文超过 2 MiB 拒，不到的收', async () => {
  const { env, puts } = fakeEnv()
  assert.equal((await worker.fetch(post('/v1/feedback', { blob: '中'.repeat(800_000) }), env)).status, 413)
  assert.equal((await worker.fetch(post('/v1/feedback', { blob: '中'.repeat(600_000) }), env)).status, 200)
  assert.equal(puts.length, 1)
})

test('压缩过的包、断掉的包、存不进去，各回一个说得清的状态', async () => {
  const { env, puts } = fakeEnv()
  const gzip = await worker.fetch(post('/v1/feedback', { summary: 'a' }, { headers: { 'content-encoding': 'gzip' } }), env)
  assert.equal(gzip.status, 415)
  assert.equal((await gzip.json()).error, 'unsupported_encoding')
  assert.equal(gzip.headers.get('x-content-type-options'), 'nosniff')
  const broken = await worker.fetch(streamed('/v1/feedback', { size: 1024 * 1024, failAfter: 128 * 1024 }).request, env)
  assert.equal(broken.status, 400)
  assert.equal(puts.length, 0)
  env.INTAKE_BUCKET.put = async () => { throw new Error('R2 down') }
  const down = await worker.fetch(post('/v1/feedback', { summary: 'a' }), env)
  assert.equal(down.status, 503)
  assert.equal((await down.json()).error, 'storage_unavailable')
})

test('每种事件都照形状验：形状不对的不落盘，同一批里好的照收', async () => {
  const bad = [
    usage({ capability: 'video', source: 'agent', fileContent: 'secret-bytes' }),
    usage({ capability: ['video'], source: 'agent' }),
    usage({ note: '/Users/someone/private.txt' }, 'app.started'),
    usage({}, 'export.completed'),
    { ...usage(), systemProps: { ...SYSTEM, locale: { toString: null, valueOf: null } } },
    { ...usage(), systemProps: { ...SYSTEM, locale: ['en'] } },
    { ...usage(), eventName: { toString: null, valueOf: null } },
    { a: 1 },
    null,
  ]
  for (const event of bad) {
    const { env, puts } = fakeEnv()
    const response = await worker.fetch(post('/v1/events', { events: [event] }), env)
    assert.equal(response.status, 400, JSON.stringify(event))
    assert.equal(puts.length, 0)
  }
  const { env, puts } = fakeEnv()
  const response = await worker.fetch(post('/v1/events', { events: [...bad, usage()], extra: 'secret-bytes' }), env)
  assert.equal(response.status, 200)
  assert.equal((await response.json()).accepted, 1)
  const record = JSON.parse(puts[0].body)
  assert.deepEqual(record.payload, { events: [usage()] })
  assert.equal(record.rejected, bad.length)
  assert.equal((await worker.fetch(post('/v1/events', { events: [] }), env)).status, 400)
})

test('上一次走到哪一步：三个固定值照收；别的值、多一格都丢，同批好的照收', async () => {
  const { env, puts } = fakeEnv()
  const good = ['before-window', 'window-blank', 'first-frame'].map((stage) => usage({ stage }, 'app.previous_exit'))
  const bad = [usage({ stage: 'gpu' }, 'app.previous_exit'), usage({ stage: 'first-frame', detail: '/Users/x' }, 'app.previous_exit')]
  const response = await worker.fetch(post('/v1/events', { events: [...good, ...bad] }), env)
  assert.equal(response.status, 200)
  const record = JSON.parse(puts[0].body)
  assert.deepEqual(record.payload.events, good)
  assert.equal(record.rejected, bad.length)
})

test('老版本发来的旧形状照收', async () => {
  const { env, puts } = fakeEnv()
  const old = { ...usage({ appMajor: 0, appMinor: 24, osFamily: 'macos', locale: 'zh-CN' }, 'app.started'),
    systemProps: { appMajor: 0, appMinor: 24, locale: 'zh-CN', osFamily: 'macos' } }
  assert.equal((await worker.fetch(post('/v1/events', { events: [old] }), env)).status, 200)
  assert.equal(JSON.parse(puts[0].body).payload.events[0].props.lastExit, 'unknown')
})

test('工具参数里出现意外形状，文件内容、密钥、本机路径照样抹掉', async () => {
  const { env, puts } = fakeEnv()
  const hidden = { fileContent: 'RAW-FILE-BYTES', apiKey: 'sk-live-abcdefghijklmnop', filePath: '/Users/someone/a.png' }
  const tool = { arguments: JSON.stringify({ type: { toString: null }, ...hidden }), result: JSON.stringify([{ type: 7 }, hidden]) }
  const step = { tool: 'read_file', argumentKeys: [], issues: [], durationBucket: '1-5s', problem: null, result: 'success' }
  const event = { ...usage({ model: 'gpt-5', steps: [step], outcome: 'completed', retryCount: 0, durationBucket: '1-5s',
    tokenBucket: '<1k', truncated: false, attachments: [], messages: { input: 'hi', output: 'ok', tools: [tool] } }, 'agent.trajectory.submitted') }
  assert.equal((await worker.fetch(post('/v1/trajectories', event), env)).status, 200)
  for (const secret of ['RAW-FILE-BYTES', 'sk-live-abcdefghijklmnop', '/Users/someone']) assert.ok(!puts[0].body.includes(secret), secret)
})
