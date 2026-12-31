import { describe, expect, it } from 'vitest'
import { renderLabTileToText } from './renderLabTile.testkit'
import { screensForGroup, tileSnapshotPath, unrenderableReason, type TILE_LOCK_GROUPS } from './screenDirs.testkit'

export function registerTileLockGroup(groupKey: keyof typeof TILE_LOCK_GROUPS): void {
  const screens = screensForGroup(groupKey)
  for (const screen of screens) {
    describe(`样张锁格 · ${screen.id}`, () => {
      for (const state of screen.states) {
        if (unrenderableReason(screen.id, state.id)) continue
        it(state.id, async () => {
          const text = await renderLabTileToText(screen.id, state)
          await expect(text).toMatchFileSnapshot(tileSnapshotPath(screen.id, state.id))
        })
      }
    })
  }
}
