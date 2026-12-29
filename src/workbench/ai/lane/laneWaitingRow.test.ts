import { describe, expect, it } from 'vitest'

import { showsLaneWaitingRow } from './laneViewModel'

describe('等待行', () => {
  it('一次超时到下一次重发之间每一帧都在，秒表才不归零', () => {
    const frames = [
      showsLaneWaitingRow({ kind: 'user' }, { running: true }, false),
      // 上一次的错误已进转录、「正在重试」还没设上的那一帧
      showsLaneWaitingRow({ kind: 'error' }, { running: true }, false),
      showsLaneWaitingRow({ kind: 'error' }, { running: true, retry: { attempt: 2, maxAttempts: 2, nextAttemptAt: 0 } }, false),
    ]
    expect(frames).toEqual([true, true, true])
  })

  it('停下了、在等你拍板、已经开口，都不放', () => {
    expect(showsLaneWaitingRow({ kind: 'error' }, { running: false }, false)).toBe(false)
    expect(showsLaneWaitingRow({ kind: 'user' }, { running: true }, true)).toBe(false)
    expect(showsLaneWaitingRow({ kind: 'assistant' }, { running: true }, false)).toBe(false)
  })

  it('整理前面对话时让位给输入框上面那一行；整理完、回答还没来，再接着等', () => {
    expect(showsLaneWaitingRow({ kind: 'user' }, { running: true, compacting: true }, false)).toBe(false)
    expect(showsLaneWaitingRow({ kind: 'tidied' }, { running: true }, false)).toBe(true)
    expect(showsLaneWaitingRow({ kind: 'tidied' }, { running: false }, false)).toBe(false)
  })
})
