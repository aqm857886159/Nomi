import { expect, it, vi } from 'vitest'
import { visibleMediaQueue, watchMediaVisibility } from './visibleMediaQueue'

it('串行任务失败后释放串行名额，排队的短镜头和下一条音频都能完成', async () => {
  const schedule = visibleMediaQueue(2)
  const failure = new Error('audio decode failed')
  let rejectFirst!: (error: Error) => void
  const decoding = new Promise<never>((_, reject) => { rejectFirst = reject })
  const first = schedule('first.mp3', () => decoding, true)
  const loadSecond = vi.fn(async () => 'audio')
  const second = schedule('second.mp3', loadSecond, true)
  const short = schedule('short.mp4', async () => 'video')

  await expect(short).resolves.toBe('video')
  expect(loadSecond).not.toHaveBeenCalled()
  rejectFirst(failure)
  await expect(first).rejects.toBe(failure)
  await expect(second).resolves.toBe('audio')
  expect(loadSecond).toHaveBeenCalledTimes(1)
})

it('可见性回调同步抛错时任务仍能完成，后续调度不会再次读取或执行它', async () => {
  const schedule = visibleMediaQueue(1)
  const visible = vi.fn(() => { throw new Error('viewport detached') })
  const unwatch = watchMediaVisibility('clip.mp4', visible)
  const load = vi.fn(async () => 'clip')
  try {
    await expect(schedule('clip.mp4', load)).resolves.toBe('clip')
    await expect(schedule('next.mp4', async () => 'next')).resolves.toBe('next')
    expect(visible).toHaveBeenCalledTimes(1)
    expect(load).toHaveBeenCalledTimes(1)
  } finally {
    unwatch()
  }
})
