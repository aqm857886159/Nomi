import { encodeStructuredErrorMessage } from '../../../electron/vendor/vendorHttp'
// 生成结果上报：失败带类别码（不带原文），异步任务在终态才报一次，不再把「还在跑」记成取消。
import { afterEach, describe, expect, it, vi } from 'vitest'
import { generationIdentity, GENERATION_REASONS, isProblemIdentity } from '../../../electron/shared/observability/errorTaxonomy'
import { isTelemetryProps } from '../../../electron/telemetry/telemetryEvents'
import { fetchWorkbenchTaskResultByVendor, runWorkbenchTaskByVendor } from './taskApi'

const track = vi.fn(async () => ({ queued: true }))
const run = vi.fn()
const result = vi.fn()

function installDesktop(): void {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { nomiDesktop: { tasks: { run, result }, telemetry: { track } } } })
}
afterEach(() => { Reflect.deleteProperty(globalThis, 'window'); vi.clearAllMocks() })

const task = (status: string, extra: Record<string, unknown> = {}) => ({ id: 't1', kind: 'text_to_video', status, assets: [], raw: {}, ...extra })
const sent = () => track.mock.calls.map((call) => (call as unknown as [{ eventName: string; props: Record<string, unknown> }])[0])

describe('generation.completed 上报', () => {
  it('同步失败：带分类码，原文不出门', async () => {
    installDesktop()
    run.mockResolvedValue(task('failed', { error: 'upload failed for C:/Users/me/secret-prompt.png: ECONNRESET' }))
    await runWorkbenchTaskByVendor('v', { kind: 'text_to_image', prompt: 'my private prompt', extras: {} }, null)
    const [event] = sent()
    expect(event.props.result).toBe('failure')
    expect(isProblemIdentity(event.props)).toBe(true)
    expect(JSON.stringify(event)).not.toMatch(/secret-prompt|private prompt|Users|ECONNRESET/)
    expect(isTelemetryProps({ ...event.props, modelClass: 'builtin' }, 'generation.completed')).toBe(true)
  })

  it('成功不带原因', async () => {
    installDesktop()
    run.mockResolvedValue(task('succeeded'))
    await runWorkbenchTaskByVendor('v', { kind: 'text_to_image', prompt: 'p', extras: {} }, null)
    expect(sent()[0].props).not.toHaveProperty('code')
    expect(sent()[0].props).not.toHaveProperty('class')
    expect(sent()[0].props.result).toBe('success')
  })

  it('提交抛错也是失败，带分类码', async () => {
    installDesktop()
    run.mockRejectedValue(new Error('balance insufficient'))
    await expect(runWorkbenchTaskByVendor('v', { kind: 'text_to_image', prompt: 'p', extras: {} }, null)).rejects.toThrow()
    expect(sent()[0].props.result).toBe('failure')
    expect(isTelemetryProps({ ...sent()[0].props, modelClass: 'builtin' }, 'generation.completed')).toBe(true)
  })

  it('异步任务：提交时不报；轮询到终态报一次，失败也带原因', async () => {
    installDesktop()
    run.mockResolvedValue(task('queued'))
    await runWorkbenchTaskByVendor('v', { kind: 'text_to_video', prompt: 'p', extras: {} }, null)
    expect(sent()).toHaveLength(0)
    result.mockResolvedValueOnce({ vendor: 'v', result: task('running') })
    await fetchWorkbenchTaskResultByVendor({ taskId: 't1', vendor: 'v', projectId: null })
    expect(sent()).toHaveLength(0)
    result.mockResolvedValueOnce({ vendor: 'v', result: task('failed', { error: 'content policy violation' }) })
    await fetchWorkbenchTaskResultByVendor({ taskId: 't1', vendor: 'v', projectId: null })
    result.mockResolvedValueOnce({ vendor: 'v', result: task('failed', { error: 'content policy violation' }) })
    await fetchWorkbenchTaskResultByVendor({ taskId: 't1', vendor: 'v', projectId: null })
    expect(sent()).toHaveLength(1)
    expect(sent()[0].props).toMatchObject({ capability: 'video', result: 'failure' })
    expect(isProblemIdentity(sent()[0].props)).toBe(true)
  })

  it('keeps telemetry for the newest 200 accepted tasks', async () => {
    installDesktop()
    for (let index = 0; index <= 200; index += 1) {
      run.mockResolvedValueOnce(task('queued', { id: `retention-${index}` }))
      await runWorkbenchTaskByVendor('v', { kind: 'text_to_video', prompt: 'p', extras: {} }, null)
    }
    for (const index of [0, 1, 200, 200]) {
      const taskId = `retention-${index}`
      result.mockResolvedValueOnce({ vendor: 'v', result: task('succeeded', { id: taskId }) })
      await fetchWorkbenchTaskResultByVendor({ taskId, vendor: 'v', projectId: null })
      if (index === 0) expect(sent()).toHaveLength(0)
    }
    expect(sent()).toHaveLength(2)
  })

  it('没提交过的任务（重启后找回）轮询到终态不重复报', async () => {
    installDesktop()
    result.mockResolvedValue({ vendor: 'v', result: task('succeeded') })
    await fetchWorkbenchTaskResultByVendor({ taskId: 'recovered', vendor: 'v', projectId: null })
    expect(sent()).toHaveLength(0)
  })

  it('分类表里每个 kind 都经同一完整 class/code 校验', () => {
    for (const kind of GENERATION_REASONS) expect(isProblemIdentity(generationIdentity(kind)), kind).toBe(true)
  })
})


it.each(['node_generation_in_flight', 'canvas_consent_predates_upgrade', 'director_preview_blocked', 'production_shot_claimed', 'generation_input_changed', 'storyboard_content_conflict'])('local refusal telemetry keeps the exact kind for %s', async code => {
  installDesktop()
  run.mockRejectedValue(new Error(encodeStructuredErrorMessage({ code, reason: 'needs_reconcile' }, code)))
  await expect(runWorkbenchTaskByVendor('v', { kind: 'text_to_image', prompt: 'private fixture' }, null)).rejects.toThrow()
  expect(sent()[0].props).toMatchObject({ class: 'user', code: 'generation.local-refusal' })
  expect(sent()[0].props).toMatchObject({ upstreamStatus: 'not-sent', failureStage: 'submit' })
  expect(JSON.stringify(sent())).not.toContain('private fixture')
})
