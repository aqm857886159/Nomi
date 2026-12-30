// @vitest-environment jsdom
import { beforeAll } from 'vitest'
import { registerTileLockGroup } from './runTileLockGroup.testkit'

// 预热 creation-columns 挂载的 WorkbenchShell 懒加载块，避免冷加载 Suspense 落成加载标
beforeAll(async () => {
  await Promise.all([
    import('../../../workbench/creation/CreationWorkspace'),
    import('../../../workbench/creation/storyboard/StoryboardWorkspace'),
  ])
})

registerTileLockGroup('06-spend-and-creation')
