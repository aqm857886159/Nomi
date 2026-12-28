// 此刻显示那一份（agentFormViewStore）：按页、只在内存。跨阈值全部复位；离开项目清机器让位；什么都不落盘。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  WINDOW_SIZED_SURFACES,
  agentFormViewStoreLifetime,
  declineCanvasFollow,
  useAgentFormViewStore,
  writeCanvasFollows,
  writeMachineHold,
  writeNarrow,
  writeNarrowShown,
} from './agentFormViewStore'

const disk = vi.hoisted(() => {
  const map = new Map<string, string>()
  Object.assign(globalThis, {
    localStorage: {
      getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
      setItem: (key: string, value: string) => void map.set(key, value),
      removeItem: (key: string) => void map.delete(key),
      clear: () => void map.clear(),
    },
  })
  return map
})

beforeEach(() => {
  useAgentFormViewStore.setState(useAgentFormViewStore.getInitialState(), true)
  disk.clear()
})

describe('agentFormViewStore', () => {
  it('每页各一份：改一页不动别的页', () => {
    writeNarrow(WINDOW_SIZED_SURFACES, true, false)
    writeNarrowShown('creation', 'open')
    writeMachineHold('generation', 'collapsed')
    const state = useAgentFormViewStore.getState()
    expect(state.narrowBySurface).toEqual({ creation: 'open', storyboard: null, generation: null, preview: null })
    expect(state.machineBySurface).toEqual({ creation: null, storyboard: null, generation: 'collapsed', preview: null })
  })

  it('跨阈值：各页此刻的覆盖全部作废（宽回来各页是自己存的样子）；同一侧重复报不动', () => {
    writeNarrow(WINDOW_SIZED_SURFACES, true, false)
    writeNarrowShown('creation', 'open')
    writeMachineHold('generation', 'open')
    const before = useAgentFormViewStore.getState()
    writeNarrow(WINDOW_SIZED_SURFACES, true, true)
    expect(useAgentFormViewStore.getState()).toBe(before)
    writeNarrow(WINDOW_SIZED_SURFACES, false, true)
    const after = useAgentFormViewStore.getState()
    expect(Object.values(after.narrowBySurface).every((value) => value === null)).toBe(true)
    expect(Object.values(after.machineBySurface).every((value) => value === null)).toBe(true)
    expect(after.narrowMotion).toEqual({ creation: 'restore', storyboard: 'restore', generation: 'restore', preview: null })
  })

  it('离开项目：机器让位和「画布跟着开」清掉（都是这个项目的），窗宽、窄窗点开、他亲手收过不动', () => {
    declineCanvasFollow()
    writeCanvasFollows(true)
    writeNarrow(WINDOW_SIZED_SURFACES, true, false)
    writeNarrowShown('creation', 'open')
    writeMachineHold('generation', 'collapsed')
    agentFormViewStoreLifetime.releaseProject?.()
    const state = useAgentFormViewStore.getState()
    expect(state.machineBySurface.generation).toBeNull()
    expect(state).toMatchObject({ canvasFollows: false, canvasFollowDeclined: true })
    expect(state.narrow).toEqual({ creation: true, storyboard: true, generation: true, preview: false })
    expect(state.narrowBySurface.creation).toBe('open')
  })

  it('什么都不落盘', () => {
    writeNarrow(WINDOW_SIZED_SURFACES, true, true)
    writeNarrowShown('preview', 'collapsed')
    writeMachineHold('preview', 'open')
    expect(disk.size).toBe(0)
  })
})
