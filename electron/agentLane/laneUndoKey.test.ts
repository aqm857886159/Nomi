import { afterEach, describe, expect, it } from 'vitest'
import { canvasWriteNextAction, directorNextAction } from './laneCanvasTools'

const realPlatform = process.platform
const on = (platform: NodeJS.Platform) => Object.defineProperty(process, 'platform', { value: platform })
afterEach(() => { on(realPlatform) })

describe.each([
  ['win32', 'Ctrl+Z', 'Cmd+Z'],
  ['darwin', 'Cmd+Z', 'Ctrl+Z'],
] as const)('回执里的撤销键按他这台电脑说（%s）', (platform, said, never) => {
  it('改画布和改 3D 摆位两条回执', () => {
    on(platform)
    const texts = [
      canvasWriteNextAction({ operation: 'tidy_canvas' }, { operation: 'tidy_canvas', changeId: 'canvas:v1:one' } as never).userSees,
      directorNextAction({ applied: true, unchanged: false, changeId: 'canvas:v1:two' } as never).userSees,
    ]
    for (const text of texts) {
      expect(text).toContain(`the user can undo it with ${said}.`)
      expect(text).not.toContain(never)
    }
  })
})
