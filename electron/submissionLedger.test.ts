import { describe, expect, it } from 'vitest'
import { createSubmissionLedger, dedupeSubmission, runTaskWithIdempotency } from './submissionLedger'

describe('dedupeSubmission — 仅进程内的并发提交合并', () => {
  it('同键并发(进行中) → fn 只执行一次，全部拿到同一个结果', async () => {
    const ledger = createSubmissionLedger<string>()
    let calls = 0
    let resolveFn: (v: string) => void = () => {}
    const fn = () => { calls += 1; return new Promise<string>((res) => { resolveFn = res }) }

    const p1 = dedupeSubmission(ledger, 'run-1', fn)
    const p2 = dedupeSubmission(ledger, 'run-1', fn) // 第一次还在跑
    resolveFn('task-abc')

    expect(await p1).toBe('task-abc')
    expect(await p2).toBe('task-abc')
    expect(calls).toBe(1) // ★真正的提交内核只调一次
  })

  it('同键已成功(settle 后 ttl 内) → 重放同一结果，不重新执行（找回同一个 taskId）', async () => {
    let clock = 1000
    const ledger = createSubmissionLedger<string>({ now: () => clock })
    let calls = 0
    const fn = async () => { calls += 1; return 'task-xyz' }

    expect(await dedupeSubmission(ledger, 'run-2', fn)).toBe('task-xyz')
    clock = 1500
    // 模拟「成功但回执丢了」后控制器重试：同键再来
    expect(await dedupeSubmission(ledger, 'run-2', fn)).toBe('task-xyz')
    expect(calls).toBe(1) // 当前进程的 TTL 窗口内只执行一次
  })

  it('同键已失败(settle 后 ttl 内) → 重放同一个 rejection，绝不二次下单', async () => {
    let clock = 1000
    const ledger = createSubmissionLedger<string>({ now: () => clock })
    let calls = 0
    const fn = async () => { calls += 1; throw new Error('Failed to fetch') }

    await expect(dedupeSubmission(ledger, 'run-3', fn)).rejects.toThrow('Failed to fetch')
    clock = 1100
    await expect(dedupeSubmission(ledger, 'run-3', fn)).rejects.toThrow('Failed to fetch')
    clock = 1200
    await expect(dedupeSubmission(ledger, 'run-3', fn)).rejects.toThrow('Failed to fetch')
    expect(calls).toBe(1) // ★三次重试，真正提交只发生一次
  })

  it('TTL 过期后同键可重新执行（用户手动重试场景的兜底；正常用户重试是新 run.id）', async () => {
    let clock = 1000
    const ledger = createSubmissionLedger<string>({ now: () => clock })
    let calls = 0
    const fn = async () => { calls += 1; return `task-${calls}` }

    expect(await dedupeSubmission(ledger, 'run-4', fn, { ttlMs: 100 })).toBe('task-1')
    clock = 5000 // 远超 ttl
    expect(await dedupeSubmission(ledger, 'run-4', fn, { ttlMs: 100 })).toBe('task-2')
    expect(calls).toBe(2)
  })

  it('不同键互不影响（批量每节点各自 run.id）', async () => {
    const ledger = createSubmissionLedger<string>()
    let calls = 0
    const fn = async () => { calls += 1; return `t-${calls}` }
    const [a, b] = await Promise.all([
      dedupeSubmission(ledger, 'node-a', fn),
      dedupeSubmission(ledger, 'node-b', fn),
    ])
    expect(a).not.toBe(b)
    expect(calls).toBe(2)
  })

  // 生产包装（main.ts IPC 边界用的就是这个函数）：从 payload 抠 extras.idempotencyKey 决定是否去重。
  it('runTaskWithIdempotency：同 payload(带键) 连发 → run 只执行一次（模拟控制器重试）', async () => {
    let runs = 0
    const run = async () => { runs += 1; return `task-${runs}` }
    const payload = { vendor: 'v', request: { kind: 'image_to_video', extras: { idempotencyKey: 'run-X' } } }
    const a = await runTaskWithIdempotency(payload, run)
    const b = await runTaskWithIdempotency(payload, run) // 重试同键
    expect(runs).toBe(1) // ★真正提交只一次
    expect(a).toBe('task-1')
    expect(b).toBe('task-1') // 重放第一次（找回同一个真任务）
  })

  it('runTaskWithIdempotency：无键 payload → 不去重（向后兼容），每次都执行', async () => {
    let runs = 0
    const run = async () => { runs += 1; return `task-${runs}` }
    const payload = { vendor: 'v', request: { kind: 'image_to_video', extras: {} } }
    await runTaskWithIdempotency(payload, run)
    await runTaskWithIdempotency(payload, run)
    expect(runs).toBe(2)
  })

  it('runTaskWithIdempotency：同键提交失败 → 重试重放同一个 rejection，run 不再执行（绝不二次下单）', async () => {
    let runs = 0
    const run = async () => { runs += 1; throw new Error('Failed to fetch') }
    const payload = { vendor: 'v', request: { kind: 'image_to_video', extras: { idempotencyKey: 'run-Y' } } }
    await expect(runTaskWithIdempotency(payload, run)).rejects.toThrow('Failed to fetch')
    await expect(runTaskWithIdempotency(payload, run)).rejects.toThrow('Failed to fetch')
    expect(runs).toBe(1)
  })

  it.each([0, 10])('下一次带键提交清掉其他到期的键（TTL %i ms），保留进行中和未过期的结果', async (ttlMs) => {
    let clock = 1000
    const ledger = createSubmissionLedger<string>({ now: () => clock })
    let release: () => void = () => {}
    const inflight = dedupeSubmission(ledger, 'inflight', () => new Promise<string>((resolve) => {
      release = () => resolve('x')
    }), { ttlMs })
    const fresh = dedupeSubmission(ledger, 'fresh', async () => 'f')
    await fresh
    await dedupeSubmission(ledger, 'stale', async () => 's', { ttlMs })

    clock += ttlMs + 1
    await dedupeSubmission(ledger, 'next', async () => 'n')
    expect(ledger.settled.has('stale')).toBe(false)
    expect(ledger.inflight.get('inflight')).toBe(inflight)
    expect(ledger.settled.get('fresh')).toBe(fresh)
    release()
  })

  it('默认台账受 LRU 上限约束，超出容量后淘汰最早已落定的键（不无限涨内存）', async () => {
    let firstRuns = 0
    const firstPayload = { vendor: 'v', request: { kind: 'text_to_image', extras: { idempotencyKey: 'cap-evict-0' } } }
    await runTaskWithIdempotency(firstPayload, async () => { firstRuns += 1; return `t-${firstRuns}` })
    for (let i = 1; i <= 1030; i += 1) {
      await runTaskWithIdempotency(
        { vendor: 'v', request: { kind: 'text_to_image', extras: { idempotencyKey: `cap-evict-${i}` } } },
        async () => `t-${i}`,
      )
    }
    await runTaskWithIdempotency(firstPayload, async () => { firstRuns += 1; return `t-${firstRuns}` })
    expect(firstRuns).toBe(2)
  })

  it('已落定缓存满额淘汰时，进行中的提交绝不被挤掉（并发同键仍合并，防双扣）', async () => {
    const ledger = createSubmissionLedger<string>({ max: 2 })
    let release: (v: string) => void = () => {}
    let inflightRuns = 0
    const p1 = dedupeSubmission(ledger, 'active-order', () => {
      inflightRuns += 1
      return new Promise<string>((resolve) => { release = resolve })
    })
    await dedupeSubmission(ledger, 'settled-1', async () => 's1')
    await dedupeSubmission(ledger, 'settled-2', async () => 's2')
    await dedupeSubmission(ledger, 'settled-3', async () => 's3')

    const p2 = dedupeSubmission(ledger, 'active-order', async () => { inflightRuns += 1; return 'duplicate' })
    release('real-order')
    expect(await p1).toBe('real-order')
    expect(await p2).toBe('real-order')
    expect(inflightRuns).toBe(1)
  })
})
