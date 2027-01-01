import { expect, it, vi } from 'vitest'
import { RENDERER_NODE_FACTORY_DEPS } from './rendererNodeFactoryDeps'

it('gives 10,000 video cards distinct IDs in the same millisecond', () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
  // Reproduce a repeated random sample without stubbing the UUID generator.
  const random = vi.spyOn(Math, 'random').mockReturnValueOnce(0.5).mockReturnValueOnce(0.5)
  try {
    const ids = Array.from({ length: 10_000 }, () => RENDERER_NODE_FACTORY_DEPS.createId('video'))
    expect(new Set(ids).size).toBe(ids.length)
  } finally {
    random.mockRestore()
    clock.mockRestore()
  }
})
