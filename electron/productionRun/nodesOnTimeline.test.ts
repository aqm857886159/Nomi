import fs from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { buildWorld, type World } from '../../tests/world'
import { nodesOnTimeline } from './nodesOnTimeline'

let world: World | undefined
let restore: (() => void) | undefined

/** 真建一个项目，时间轴照存盘的样子放进去。 */
function projectWith(payload: Record<string, unknown>): string {
  world = buildWorld({ builtinSeeds: false, projects: [{ name: 'film', payload }] })
  restore = world.activate()
  return (world.projects[0] as { id: string }).id
}

afterEach(() => {
  restore?.()
  world?.cleanup()
  world = restore = undefined
})

describe('nodesOnTimeline', () => {
  it('收齐各条轨上的镜头；字幕和素材库里的片段不算镜头', () => {
    const projectId = projectWith({
      timeline: {
        tracks: [
          { id: 'videoTrack', type: 'video', clips: [{ id: 'c1', sourceNodeId: 'node-a' }, { id: 'c2', sourceNodeId: 'node-a' }, { id: 'c3', assetId: 'asset-1' }] },
          { id: 'audioTrack', type: 'audio', clips: [{ id: 'c4', sourceNodeId: 'node-s' }] },
        ],
        textClips: [{ id: 't1', sourceNodeId: 'node-t' }],
      },
    })
    expect([...nodesOnTimeline(projectId)]).toEqual(['node-a', 'node-s'])
  })

  it('没排过、没有这个项目、项目被挪走，都当成一个也没有', () => {
    const projectId = projectWith({})
    expect(nodesOnTimeline(projectId).size).toBe(0)
    expect(nodesOnTimeline('no-such-project').size).toBe(0)
    fs.rmSync(world!.projectsDir, { recursive: true })
    expect(nodesOnTimeline(projectId).size).toBe(0)
  })
})
