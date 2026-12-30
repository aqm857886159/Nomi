import React, { type JSX } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./revealStoryboardFromChat', () => ({ revealStoryboardFromChat: vi.fn() }))
const lane = vi.hoisted(() => ({ now: { running: false, parts: [] as unknown[] } }))
vi.mock('../lane/laneClient', () => ({ laneClient: { projection: () => lane.now, subscribe: () => () => {} } }))

import i18n from '../../../i18n'
import type { ProductionRun } from '../../../../electron/shared/contracts/productionRunTypes'
import type { StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { createEmptyStoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { createReactTestRenderer } from '../v4/testReactRenderer'
import { StoryboardFirstWritePointer, StoryboardPointer } from './StoryboardPointer'
import { revealStoryboardFromChat } from './revealStoryboardFromChat'

type Host = { type: string; props: Record<string, unknown>; children: Host[] }
const plan = (title: string, seconds: number[]): StoryboardPlan => ({
  title, anchors: [], shots: seconds.map((durationSec, at) => ({ index: at + 1, shotId: `s${at}`, shotKind: 'image', durationSec, anchorIds: [], prompt: `镜 ${at}` })),
})
const design = (title: string, seconds: number[]) => ({ id: 'op-1', documentId: 'doc', title, plan: plan(title, seconds), committed: false, status: 'draft' as const, sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 })

function mount(props: React.ComponentProps<typeof StoryboardPointer>) {
  return mountRow(<StoryboardPointer {...props} />)
}

function mountRow(element: JSX.Element) {
  const hosts: Host[] = []
  const renderer = createReactTestRenderer<Host>({
    createInstance: (type, hostProps) => { const host = { type, props: hostProps, children: [], closest: () => null }; hosts.push(host); return host },
    commitUpdate: (host, next) => { host.props = next },
  })
  renderer.render(element)
  renderer.flushPassiveEffects()
  const row = () => hosts.find((host) => host.type === 'button')!
  return { renderer, hosts, row, block: () => hosts.find((host) => host.props['data-v4-block'])?.props['data-v4-block'] }
}

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  vi.mocked(revealStoryboardFromChat).mockClear()
  lane.now = { running: false, parts: [] }
  useProductionCanvasLandingStore.getState().reset()
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  useWorkbenchStore.getState().hydrateStoryboardDesigns({ doc: [design('护手霜短片', [5, 5, 5])] })
})

describe('对话里指着一份分镜的那一条', () => {
  it('写名字、几镜、多长；点一下去的就是那一份', () => {
    const { row } = mount({ operationId: 'op-1', documentId: 'doc', handedOver: false })
    expect(row().props['aria-label']).toMatch(/护手霜短片.*3.*15/)
    ;(row().props.onClick as () => void)()
    expect(revealStoryboardFromChat).toHaveBeenCalledWith({ designId: 'op-1', documentId: 'doc', label: '护手霜短片' })
  })

  it('那一份改过了：就是这一条变，不多出一条', () => {
    const { renderer, hosts, row } = mount({ operationId: 'op-1', documentId: 'doc', handedOver: false })
    useWorkbenchStore.getState().hydrateStoryboardDesigns({ doc: [design('夜里的护手霜', [5, 5])] })
    renderer.flushPassiveEffects()
    expect(row().props['aria-label']).toMatch(/夜里的护手霜.*2.*10/)
    expect(hosts.filter((host) => host.type === 'button')).toHaveLength(1)
  })

  it('那一份删了：写已删除，点不动', () => {
    useWorkbenchStore.getState().hydrateStoryboardDesigns({})
    const { row } = mount({ operationId: 'op-1', documentId: 'doc', handedOver: false })
    expect(row().props).toMatchObject({ 'aria-disabled': true, onClick: undefined })
    expect(row().props['aria-label']).toContain('已删除')
  })

  it('在画布页写的：指到画布上那几张草稿卡；交去生成以后由生成那一组指着，这里不再列一遍', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: ['a', 'b'].map((id) => ({ id, kind: 'image', title: id, prompt: '', categoryId: 'shots', position: { x: 0, y: 0 }, status: 'idle', meta: {} })) as never, edges: [], groups: [] }, 'p')
    useProductionCanvasLandingStore.setState({ runs: { r: { runId: 'r', generationPlan: { operationId: 'op-canvas', shots: [{ shotId: 's1', nodeId: 'a' }, { shotId: 's2', nodeId: 'b' }] } } as unknown as ProductionRun } })
    const drafts = mount({ operationId: 'op-canvas', handedOver: false })
    expect(drafts.block()).toBe('storyboard-drafts')
    const rows = drafts.hosts.filter((host) => host.props['data-node-pointer'] === 'line')
    expect(rows.map((host) => host.props['data-node-pointer-id'])).toEqual(['a', 'b'])
    expect(mount({ operationId: 'op-canvas', handedOver: true }).block()).toBeUndefined()
  })
})

describe('头一份还在写、没落下来', () => {
  const said = { kind: 'user', text: '给我做一条护手霜短片', storyboardTarget: { projectId: 'p', sourceDocumentId: 'doc', sourceDocumentRevision: 1, plans: [], requestId: 't' } }
  const writingShots = (count: number) => ({ running: true, parts: [said, { kind: 'tool', toolCall: { toolCallId: 'c', name: 'add_shots', title: 'add_shots', status: 'in_progress', rawInput: { shots: Array.from({ length: count }, (_, at) => ({ prompt: `镜 ${at}` })) } } }] })
  const text = (hosts: Host[]) => hosts.filter((host) => host.props['data-storyboard-writing']).flatMap((host) => host.props.children).filter((part) => typeof part === 'string').join('')

  it.each<[string, Record<string, unknown[]>]>([
    ['左边正写字，项目里一份都没有', {}],
    ['左边开着那份空的', { doc: [{ ...design('', []), plan: createEmptyStoryboardPlan() }] }],
  ])('%s：占住那一行，说写到第几镜，点不动', (_name, designs) => {
    useWorkbenchStore.getState().hydrateStoryboardDesigns(designs as never)
    lane.now = writingShots(2)
    const { row, hosts } = mountRow(<StoryboardFirstWritePointer />)
    expect(text(hosts)).toBe('正在写第 2 镜')
    expect(row().props).toMatchObject({ 'aria-disabled': true, onClick: undefined })
  })

  it('没在写、或已经有写过的方案（不知道这次写进哪份）：不画', () => {
    useWorkbenchStore.getState().hydrateStoryboardDesigns({})
    expect(mountRow(<StoryboardFirstWritePointer />).row()).toBeUndefined()
    useWorkbenchStore.getState().hydrateStoryboardDesigns({ doc: [design('护手霜短片', [5])] })
    lane.now = writingShots(2)
    expect(mountRow(<StoryboardFirstWritePointer />).row()).toBeUndefined()
  })
})
