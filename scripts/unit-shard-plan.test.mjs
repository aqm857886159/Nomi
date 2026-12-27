// 单测分片：不管表多旧，每个文件恰好落在一片；慢的几份分得开；表是从日志读出来的，读不到就报错。
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DurationSequencer, UNIT_DURATIONS, planUnitShards } from './lib/unitShardPlan.mjs'
import { buildTable, readUnitLogs, slowedFiles } from './refresh-unit-durations.mjs'
import { formatUnitFileLines } from './vitest-headroom-reporter.mjs'

const table = { files: { 'slow.test.ts': 100, 'gone.test.ts': 500 }, otherFileSeconds: 2, besideLastShardSeconds: 60 }
const file = (name) => ({ key: `:${name}`, file: name })
const names = ['slow.test.ts', ...Array.from({ length: 80 }, (_, index) => `f${index}.test.ts`)]

describe('单测分片', () => {
  it('每个文件恰好落在一片，表里没有的也不漏；进来的次序不影响结果', () => {
    for (const total of [1, 2, 3, 5]) {
      const plan = planUnitShards(names.map(file), total, table)
      expect(plan.flatMap((shard) => [...shard.keys]).sort()).toEqual(names.map((name) => `:${name}`).sort())
      expect(planUnitShards([...names].reverse().map(file), total, table).map((shard) => [...shard.keys].sort())).toEqual(plan.map((shard) => [...shard.keys].sort()))
    }
  })

  it('三片摊匀，最后一片先垫上后面套件的时间；仓库里已经没有的文件不占位', () => {
    const plan = planUnitShards(names.map(file), 3, table)
    const seconds = plan.map((shard) => shard.seconds)
    expect(seconds.reduce((sum, value) => sum + value, 0)).toBe(100 + 80 * 2 + 60)
    expect(Math.max(...seconds) - Math.min(...seconds)).toBeLessThanOrEqual(2)
    expect(plan[2].keys.size).toBeGreaterThan(plan[0].keys.size)
  })

  it('接在 vitest 的分片口子上：几片合起来是全部，文件比片少时有空片也不报错', async () => {
    const specs = ['a.test.ts', 'b.test.ts'].map((name) => ({ moduleId: `/repo/${name}`, project: { name: '' } }))
    const shards = await Promise.all([1, 2, 3].map((index) => new DurationSequencer({ config: { root: '/repo', shard: { index, count: 3 } } }).shard(specs)))
    expect(shards.flat().map((spec) => spec.moduleId).sort()).toEqual(['/repo/a.test.ts', '/repo/b.test.ts'])
    expect(shards.some((shard) => shard.length === 0)).toBe(true)
  })

  it('仓库里的表能用', () => {
    expect(UNIT_DURATIONS.otherFileSeconds).toBeGreaterThan(0)
    expect(UNIT_DURATIONS.besideLastShardSeconds).toBeGreaterThan(0)
    expect(Object.values(UNIT_DURATIONS.files).every((seconds) => seconds > 0)).toBe(true)
  })
})

describe('时长表从日志读', () => {
  const stamp = '2026-12-27T01:02:03.0000000Z '
  const log = (rows) => formatUnitFileLines(rows).map((line) => stamp + line).join('\n')
  const logs = [
    log([{ file: 'slow.test.ts', seconds: 90 }, { file: 'x.test.ts', seconds: 1 }]),
    log([{ file: 'mid.test.ts', seconds: 7.04 }, { file: 'y.test.ts', seconds: 2 }]),
  ]
  const step = (name, seconds) => ({ name, conclusion: 'success', started_at: '2026-12-27T01:00:00Z', completed_at: new Date(Date.parse('2026-12-27T01:00:00Z') + seconds * 1000).toISOString() })

  it('打印的和读的是同一种行：慢的逐份记，其余的只记平均', () => {
    const read = readUnitLogs(logs)
    expect(read.files).toEqual({ 'slow.test.ts': 90, 'mid.test.ts': 7 })
    expect(read.otherFileSeconds).toBe(1.5)
  })

  it('变慢的点名：多出 60 秒以上才算，没记过的按「其余」那个数比', () => {
    const next = { files: { 'slow.test.ts': 159.9, 'gone.test.ts': 560, 'new.test.ts': 62 } }
    expect(slowedFiles(table, next)).toEqual([
      { file: 'gone.test.ts', before: 500, now: 560 },
      { file: 'new.test.ts', before: 2, now: 62 },
    ])
  })

  it('最后一片后面的套件换算成同一种秒', () => {
    const jobs = [{ steps: [step('Unit tests (full lane, vitest shard)', 25)] }, { steps: [step('Unit tests (full lane, vitest shard)', 25), step('Node test suites (full lane, shard 2)', 30)] }]
    expect(buildTable({ run: 1, date: '2026-12-27', jobs, logs })).toMatchObject({ besideLastShardSeconds: 60, files: { 'mid.test.ts': 7, 'slow.test.ts': 90 } })
  })

  it('后面跟着别的套件的，确实是工作流里的最后一片', () => {
    const workflow = readFileSync(new URL('../.github/workflows/quality-gate.yml', import.meta.url), 'utf8')
    const shards = JSON.parse(/unit == 'full' && '(\[[\d,]+\])'/u.exec(workflow)[1])
    const beside = [...workflow.matchAll(/\(full lane, shard (\d+)\)\n\s+if: [^\n]*matrix\.shard == (\d+)/gu)]
    expect(beside.length).toBeGreaterThan(0)
    for (const [, named, runs] of beside) expect([Number(named), Number(runs)]).toEqual([shards.at(-1), shards.at(-1)])
  })

  it('日志里没有那种行就报错，不写空表', () => {
    expect(() => readUnitLogs([logs[0], '✓ a.test.ts (3 tests) 12ms'])).toThrow('[unit-file]')
  })
})
