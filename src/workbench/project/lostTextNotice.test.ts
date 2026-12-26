import { createInstance, type TFunction } from 'i18next'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { notifications, notificationsStore } from '@mantine/notifications'

vi.mock('../generation/list/generationListSource', () => ({ viewNodeInCanvas: vi.fn() }))

import { resources } from '../../i18n/resources'
import { viewNodeInCanvas } from '../generation/list/generationListSource'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { announceLostText } from './lostTextNotice'

/** 跑的是真的通知 store 和真的画布 store：张数、名字、下一张、自己消失都由它们说了算，不是桩说了算。 */
const node = (id: string, patch: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode =>
  ({ id, kind: 'image', title: id, prompt: '', position: { x: 0, y: 0 }, references: [], history: [], status: 'idle', ...patch }) as GenerationCanvasNode
const lost = (id: string): GenerationCanvasNode => node(id, { prompt: '海边，打 «redacted» 找我' })
const open = (nodes: GenerationCanvasNode[], projectId: string | null = 'p1'): void => useGenerationCanvasStore.setState({ projectId, nodes })
const edit = (id: string, patch: Partial<GenerationCanvasNode>): void =>
  useGenerationCanvasStore.setState((state) => ({ nodes: state.nodes.map((item) => (item.id === id ? { ...item, ...patch } : item)) }))

const items = () => [...notificationsStore.getState().notifications, ...notificationsStore.getState().queue]
type Shown = { message: string; actionLabel: string; onAction: () => void; keepOpenOnAction?: boolean }
const shown = (): Shown => (items()[0]!.message as unknown as { props: Shown }).props
const next = (): string => { shown().onAction(); return vi.mocked(viewNodeInCanvas).mock.lastCall![0] }

async function translator(lng: 'zh-CN' | 'en' = 'zh-CN'): Promise<TFunction> {
  const i18n = createInstance()
  await i18n.init({ lng, resources, interpolation: { escapeValue: false } })
  return i18n.t.bind(i18n) as TFunction
}

beforeEach(() => {
  open([], null)
  notifications.clean()
  vi.mocked(viewNodeInCanvas).mockClear()
})

describe('卡上的字被旧版本换掉的提醒', () => {
  it('说清几张卡、哪几张；提醒色，不自动消失，能关', async () => {
    open([node('好的'), lost('开场文案'), node('镜头 1'), lost('镜头 2'), lost('镜头 5')])
    announceLostText('p1', await translator())
    expect(items()).toHaveLength(1)
    expect(items()[0]).toMatchObject({ autoClose: false, withCloseButton: true })
    expect(shown().message).toBe('3 张卡里的电话、邮箱或网址被旧版本换成了 «redacted»，原来的字找不回来了，生成前请补上：开场文案、镜头 2、镜头 5')
    expect(shown()).toMatchObject({ actionLabel: '下一张', keepOpenOnAction: true })
  })

  it('英文：一张用单数，超过三张只列三张', async () => {
    const t = await translator('en')
    open([lost('Shot 1')])
    announceLostText('p1', t)
    expect(shown().message).toBe("An older version replaced a phone number, email or link with «redacted» on 1 card. The original can't be recovered. Fill it in before generating: Shot 1.")
    expect(shown().actionLabel).toBe('Next card')
    open(['A', 'B', 'C', 'D'].map(lost))
    expect(shown().message).toContain('on 4 cards.')
    expect(shown().message.endsWith('generating: A, B, C and more.')).toBe(true)
  })

  it('标题、提示词、正文里的都算；太长的名字截短', async () => {
    open([node('a', { title: '联系 «redacted»' }), node('b', { title: '一二三四五六七八九十一二三四五六七八九十多', prompt: '«redacted»' }), node('c', { contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '«redacted»' }] }] } })])
    announceLostText('p1', await translator())
    expect(shown().message.startsWith('3 张卡')).toBe(true)
    expect(shown().message).toContain('一二三四五六七八九十一二三四五六七八九十…、')
  })

  it('没有丢字就不出；创作者自己写的 <path> 不算；他补不了的地方（参数、结果）也不说', async () => {
    open([node('a', { prompt: '把 <path> 画成一条小路' }), node('b', { meta: { sourceUrl: 'https://a.b/?token=«redacted»' } }), node('c', { result: { id: 'r', type: 'image', url: 'https://a.b/?sig=«redacted»' } as never })])
    announceLostText('p1', await translator())
    expect(items()).toHaveLength(0)
  })

  it('连点三次依次到三张，再点回到第一张，提示一直在；人在创作页时先切到生成页', async () => {
    open([lost('1'), node('x'), lost('2'), lost('3')])
    announceLostText('p1', await translator())
    useWorkbenchStore.getState().setWorkspaceMode('creation')
    expect([next(), next(), next(), next()]).toEqual(['1', '2', '3', '1'])
    expect(useWorkbenchStore.getState().workspaceMode).toBe('generation')
    expect(items()).toHaveLength(1)
  })

  it('补好第二张再点就跳过它，张数和名字也少一张；补的正是刚带到的那张也接着往后走', async () => {
    open([lost('1'), lost('2'), lost('3')])
    announceLostText('p1', await translator())
    expect(next()).toBe('1')
    edit('2', { prompt: '海边，打 13800138000 找我' })
    expect(shown().message).toMatch(/^2 张卡.*：1、3$/)
    expect(next()).toBe('3')
    edit('3', { prompt: '补好了' })
    expect(next()).toBe('1')
    expect(items()[0]!['data-notification-count' as never]).toBe(1)
  })

  it('删掉那张卡也算不用补了；全补完提示自己消失', async () => {
    open([lost('1'), lost('2')])
    announceLostText('p1', await translator())
    open([lost('2')])
    expect(shown().message).toMatch(/^1 张卡.*：2$/)
    expect(next()).toBe('2')
    edit('2', { prompt: '补好了' })
    expect(items()).toHaveLength(0)
  })

  it('关掉以后这次打开不再冒出来，再打开项目会再说', async () => {
    const t = await translator()
    open([lost('1'), lost('2')])
    announceLostText('p1', t)
    notifications.hide(items()[0]!.id!)
    edit('1', { prompt: '补好了' })
    expect(items()).toHaveLength(0)
    announceLostText('p1', t)
    expect(shown().message).toMatch(/^1 张卡/)
  })

  it('离开项目或换了项目，提示自己消失', async () => {
    open([lost('1')])
    announceLostText('p1', await translator())
    open([lost('1')], 'p2')
    expect(items()).toHaveLength(0)
  })
})
