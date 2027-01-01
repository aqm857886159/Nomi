import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// 条子（ProjectExitPass）守的是 suspendProjectSession / releaseProjectSession 两个口。这里守住它们是仅有的两个口：
// 直接叫协调器换手 / 放手的写法只许出现在这两处，别处一出现就红。
const OWNERS = new Set(['workbench/project/useProjectWindowLifecycle.ts', 'workbench/project/projectCanvasReadSurface.ts', 'workbench/project/projectSessionTestHarness.ts'])

describe('离开一个项目只有一个口', () => {
  const root = path.resolve('src')
  const production = (fs.readdirSync(root, { recursive: true }) as string[])
    .map(file => file.split(path.sep).join('/'))
    .filter(file => /\.tsx?$/.test(file) && !/\.test\./.test(file))
    .map(file => ({ file, text: fs.readFileSync(path.join(root, file), 'utf8') }))

  it('生产代码里没有绕过条子直接换手或放手的写法', () => {
    expect(production.filter(({ file, text }) => !OWNERS.has(file) && /\.(beginHydration|releaseCurrent)\(/.test(text)).map(({ file }) => file)).toEqual([])
  })

  it('打开项目要落哪一页，拿到条子以后才切：被拦下时人留在原来那一页', () => {
    const app = production.find(({ file }) => file === 'workbench/NomiStudioApp.tsx')!.text
    // 另一处是画布深链的「打开画布」，手上已经是这个项目。
    expect(app.match(/setWorkspaceMode\([^)]*\)/g)).toEqual(['setWorkspaceMode(options.workspaceMode)', "setWorkspaceMode('generation')"])
    expect(app.indexOf('if (!pass) return false')).toBeGreaterThan(0)
    expect(app.indexOf('setWorkspaceMode(options.workspaceMode)')).toBeGreaterThan(app.indexOf('if (!pass) return false'))
  })

  it('条子造不了假：没有强转出来的，删项目那一张只有删除流程在用', () => {
    const outside = production.filter(({ file }) => file !== 'workbench/project/projectExit.ts')
    expect(outside.filter(({ text }) => /as (unknown as )?ProjectExitPass/.test(text)).map(({ file }) => file)).toEqual([])
    expect(outside.flatMap(({ file, text }) => (text.match(/passForDeletedProject\(\)/g) ?? []).map(() => file))).toEqual(['workbench/NomiStudioApp.tsx'])
  })
})
