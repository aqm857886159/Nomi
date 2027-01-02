import { describe, expect, it, vi } from 'vitest'
import { CAMERA_MOVE_RETRY, runCameraMoveCaptureWithRetry, type CameraMoveCaptureOutcome } from './directorPreviewCapture'

describe('runCameraMoveCaptureWithRetry（经 retryPolicy / p-retry）', () => {
  it('默认 2 次重试（共 3 轮）、800ms 延迟、30s 看门狗；前两次失败第三次成功返回 done', async () => {
    expect(CAMERA_MOVE_RETRY).toEqual({ retries: 2, retryDelayMs: 800, attemptTimeoutMs: 30_000 })
    const attempts: number[] = []
    const delays: number[] = []
    const outcomes: CameraMoveCaptureOutcome[] = ['null', 'timeout', 'ok']

    const result = await runCameraMoveCaptureWithRetry(async (attempt) => {
      attempts.push(attempt)
      return outcomes[attempt - 1]!
    }, { sleep: async (ms) => { delays.push(ms) } })

    expect(result).toBe('done')
    expect(attempts).toEqual([1, 2, 3])
    expect(delays).toEqual([800, 800])
  })

  it('连续失败用尽重试返回 giveUp（首次 + 2 次重试 = 3 轮）', async () => {
    const runAttempt = vi.fn(async (): Promise<CameraMoveCaptureOutcome> => 'timeout')
    const delays: number[] = []

    const result = await runCameraMoveCaptureWithRetry(runAttempt, { sleep: async (ms) => { delays.push(ms) } })

    expect(result).toBe('giveUp')
    expect(runAttempt).toHaveBeenCalledTimes(3)
    expect(delays).toEqual([800, 800])
  })

  it('retries=0 只跑一轮；负延迟夹到 0；signal 中止立刻停止不再重试', async () => {
    const once = vi.fn(async (): Promise<CameraMoveCaptureOutcome> => 'null')
    expect(await runCameraMoveCaptureWithRetry(once, { retries: 0, sleep: async () => undefined })).toBe('giveUp')
    expect(once).toHaveBeenCalledTimes(1)

    const delays: number[] = []
    expect(await runCameraMoveCaptureWithRetry(async (attempt) => (attempt === 2 ? 'ok' : 'null'), {
      retryDelayMs: -50,
      sleep: async (ms) => { delays.push(ms) },
    })).toBe('done')
    expect(delays).toEqual([0])

    const controller = new AbortController()
    const runAbort = vi.fn(async (): Promise<CameraMoveCaptureOutcome> => 'timeout')
    await expect(runCameraMoveCaptureWithRetry(runAbort, {
      signal: controller.signal,
      sleep: async () => { controller.abort(new Error('switched')) },
    })).rejects.toThrow('switched')
    expect(runAbort).toHaveBeenCalledTimes(1)
  })
})
