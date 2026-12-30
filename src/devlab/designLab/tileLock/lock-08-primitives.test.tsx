// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { LAB_SCREENS } from '../labScreens'
import { registerTileLockGroup } from './runTileLockGroup.testkit'
import { SCREEN_DIRS, TILE_LOCK_GROUPS, UNRENDERABLE_SCREENS, UNRENDERABLE_TILES } from './screenDirs.testkit'

registerTileLockGroup('08-primitives')

describe('样张锁格登记完整性', () => {
  it('LAB_SCREENS 的每一屏都被分组锁住或显式写明不可画原因，无漏屏无重复', () => {
    const grouped = Object.values(TILE_LOCK_GROUPS).flat()
    const allRegistered = [...grouped, ...Object.keys(UNRENDERABLE_SCREENS)]
    expect(new Set(allRegistered).size).toBe(allRegistered.length)
    for (const screen of LAB_SCREENS) {
      expect(SCREEN_DIRS[screen.id], `缺少目录映射：${screen.id}`).toBeTruthy()
      expect(allRegistered, `新增样张屏未纳入锁格：${screen.id}`).toContain(screen.id)
    }
    const tileSet = new Set(LAB_SCREENS.flatMap((s) => s.states.map((st) => `${s.id}/${st.id}`)))
    for (const [key, reason] of Object.entries(UNRENDERABLE_TILES)) {
      expect(tileSet.has(key), `不可画清单里的格已不存在：${key}`).toBe(true)
      expect(reason.trim().length).toBeGreaterThan(4)
    }
  })
})
