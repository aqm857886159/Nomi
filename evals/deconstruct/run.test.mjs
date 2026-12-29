import { expect, it, vi } from 'vitest'

// 用登记表中的两段随仓视频，不走本机素材库。只替代转码、写盘和桌面。
const run = vi.hoisted(() => ({ finish: vi.fn(), requests: [], clips: new Map() }))
vi.mock('node:child_process', () => ({
  spawnSync: (_ffmpeg, args) => {
    run.clips.set(args.at(-1), args[args.indexOf('-i') + 1])
    return { status: 0 }
  },
}))
vi.mock('node:fs', async (importOriginal) => {
  const { default: fs } = await importOriginal()
  return { default: {
    existsSync: fs.existsSync,
    mkdtempSync: () => 'isolated', mkdirSync() {}, rmSync() {},
    readFileSync: (file, ...args) => fs.readFileSync(run.clips.get(file) ?? file, ...args),
    writeFileSync: (_file, body) => { run.report = JSON.parse(body) },
  } }
})
vi.mock('../../tests/ux/_paidRun.mjs', () => ({ SPEND_DIALOG: 'dialog' }))
vi.mock('../../tests/ux/_realProfile.mjs', () => ({}))
vi.mock('../../tests/ux/_assert.mjs', () => ({ clickOrFail() {} }))
vi.mock('../../tests/ux/full-walk/invariants.mjs', () => ({}))
vi.mock('../../tests/ux/agent-runtime-fixture.mjs', () => ({ FIXTURE_VENDOR: 'fixture', FIXTURE_TEXT_MODEL: 'fixture' }))
vi.mock('../../tests/ux/agent-runtime-walk-support.mjs', () => ({
  createRuntimeWalk: () => ({
    report: {}, newProject() {}, finish: run.finish,
    fixture: { requests: run.requests, respond: ({ reply }) => { run.shot = JSON.parse(reply.text) } },
    start: () => ({
      app: { evaluate: () => ({ vision: run.requests.length, transcribe: 0 }) },
      win: {
        locator: () => ({ waitFor() { throw Error('no dialog') } }), waitForFunction() {},
        evaluate: (_fn, input) => {
          if (input?.b64) return { shots: 1 }
          if (!input?.vision) return
          run.requests.push(input)
          // 负例只在第二片重放曾让运镜整列英文的错误。
          return { shots: [run.badMotion && run.requests.length === 2 ? { ...run.shot, motionPrompt: 'm' } : run.shot] }
        },
      },
    }),
  }),
}))

it.each(['passed', 'failed', 'unverified'])('免费夹具核对中文画面、运镜、退出码和收尾报告 · %s', async expected => {
  const { argv, exitCode } = process
  vi.resetModules()
  run.finish.mockClear()
  run.clips.clear()
  run.requests.length = 0
  run.badMotion = expected === 'failed'
  run.report = null
  try {
    vi.stubEnv('NOMI_REAL_MEDIA_DIR', undefined)
    process.argv = ['node', 'run.mjs', '--fixture']
    if (expected === 'unverified') process.argv.push('--max-calls', '1')
    process.exitCode = 0
    await import('./run.mjs')
    expect(new Set(run.clips.values()).size).toBe(2)
    const { cases, summary, result } = run.report
    expect(cases.map(item => item.id)).toEqual(['follow-hand', 'ai-shot'])
    expect(cases[0].metrics.zhRate).toEqual({ visual: 1, motionPrompt: 1 })
    expect(cases[0].misses).toEqual([])
    expect(summary.failing).toEqual(run.badMotion ? [cases[1].id] : [])
    expect(result).toBe(expected)
    expect(process.exitCode).toBe(run.badMotion ? 1 : 0)
    const [error, options] = run.finish.mock.calls[0]
    expect(options.result).toBe(result)
    if (run.badMotion) {
      expect(cases[1].misses).toEqual([expect.stringContaining('运镜列中文率')])
      expect(error.message).toContain(cases[1].id)
    } else {
      expect(error).toBeUndefined()
      expect(Boolean(cases[1].skipped)).toBe(expected === 'unverified')
    }
  } finally {
    vi.unstubAllEnvs()
    process.argv = argv
    process.exitCode = exitCode
  }
})
