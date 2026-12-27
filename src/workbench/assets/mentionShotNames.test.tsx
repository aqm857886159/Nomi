import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { buildNomiLocalAssetUrl } from '../../media/nomiLocalAssetUrl'
import type { ComposerAttachment } from '../ai/composer/composerAttachmentTypes'
import { useAgentReferenceMentions } from '../ai/resident/useAgentReferenceMentions'
import { useShotMentionSource } from '../creation/storyboard/shotRow/useShotMentionSource'
import { NodeShotLabel } from '../generation/list/CanvasListLinks'
import { timelineClipName } from '../generation/list/storyboardLabels'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { createMentionSearch } from '../generationCanvas/nodes/useNodeMentionSource'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { fullClipName } from '../timeline/timelineClipFace'
import { useWorkbenchStore } from '../workbenchStore'
import { MentionContent, type MentionSuggestionItem } from './AssetMentionSuggestionList'
import { assetCaption, assetShotNames } from './assetShotNames'
import { canvasNodeToAssetRefs, type AssetRef } from './assetTypes'

// Only the disk pool is supplied. Use all three real searches and the real option text.
const pool = vi.hoisted(() => ({ assets: [] as AssetRef[] }))
vi.mock('./useAssetPool', () => ({ useAssetPool: () => pool }))
vi.mock('react-i18next', async (original) => ({
  ...await original<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: i18n.t.bind(i18n) }),
}))

const media = (n: number, title = '图片'): GenerationCanvasNode => ({
  id: 'n' + n, kind: 'image', title, position: { x: 0, y: 0 }, shotIndex: n, categoryId: 'shots',
  result: { type: 'image', createdAt: n, id: 'r' + n, url: buildNomiLocalAssetUrl('p', 'assets/generated/' + n + '.png') },
})
const target: GenerationCanvasNode = { id: 'target', kind: 'video', title: '视频', position: { x: 1, y: 0 } }
const canvas = useGenerationCanvasStore.getState()
const workbench = useWorkbenchStore.getState()
const language = i18n.language
beforeEach(async () => { await i18n.changeLanguage('zh-CN') })
afterEach(async () => {
  pool.assets = []
  useGenerationCanvasStore.setState(canvas)
  useWorkbenchStore.setState(workbench)
  await i18n.changeLanguage(language)
})

function open(nodes: GenerationCanvasNode[], attachments: ComposerAttachment[] = []) {
  useGenerationCanvasStore.setState({ projectId: 'p', nodes: [...nodes, target], edges: [] })
  pool.assets = nodes.flatMap(canvasNodeToAssetRefs)
  const bind = vi.fn(() => true)
  let row!: ReturnType<typeof useShotMentionSource>
  let agent!: ReturnType<typeof useAgentReferenceMentions>
  function Input() {
    row = useShotMentionSource({ index: 1, durationSec: 3, anchorIds: [], prompt: '' }, [], [], bind,
      { canvasAssets: pool.assets, projectAssets: [] })
    agent = useAgentReferenceMentions({ projectId: 'p', conversationKey: 'test', attachments, api: row.mentionUpload,
      draft: '', setDraft: vi.fn(), onError: vi.fn() })
    return null
  }
  renderToStaticMarkup(<Input />)
  const search = createMentionSearch({ node: target, access: { latestNode: () => target, updateNode: vi.fn() },
    libraryAssets: [], t: i18n.t.bind(i18n) })
  return { row, agent, bind, searches: [search, row.mentionSearch, agent.mentionSearch] }
}

const text = (item: MentionSuggestionItem) => renderToStaticMarkup(<MentionContent item={item} />).replace(/<[^>]+>/g, '')

it('同步镜名，画布、时间轴和抽屉不把两种语言的类型占位当成镜名', () => {
  const t = i18n.t.bind(i18n)
  for (const title of ['图片', 'Image', '视频', 'Video', '海 边']) {
    const node = media(7, title)
    if (title === '视频' || title === 'Video') {
      node.kind = 'video'
      node.result = { ...node.result!, type: 'video', url: buildNomiLocalAssetUrl('p', 'assets/generated/7.mp4') }
    }
    const name = title === '海 边' ? '镜 07 · 海 边' : '镜 07'
    expect(renderToStaticMarkup(<NodeShotLabel node={node} canvas>{title}</NodeShotLabel>).replace(/<[^>]+>/g, '')).toBe(name)
    expect(fullClipName(timelineClipName({ sourceNodeId: node.id }, node, [], t))).toBe(name)
    expect(assetCaption(canvasNodeToAssetRefs(node)[0], assetShotNames('p', [node], new Map(), []), t).full).toBe(name)
  }
  expect(timelineClipName({ label: '图片' }, undefined, [], t).title).toBe('图片')
})

it('同步镜名，三处 @ 先按镜号找再取 24 条，改名后换显示但绑定和原稿不变', async () => {
  const node = media(7)
  const { searches, row, bind } = open([...Array.from({ length: 25 }, (_, i) => media(i + 30)), node])
  for (const search of searches) {
    expect(search('')).toHaveLength(24)
    for (const query of ['镜 07', '镜07', '镜7']) expect(search(query).map(text)).toEqual(['镜 07'])
  }
  const item = row.mentionSearch('镜07')[0]
  expect(row.onMentionSelect(item)).toBe(1)
  expect(bind).toHaveBeenCalledWith({ url: node.result!.url, name: '图片', sourceNodeId: node.id, kind: 'image' })
  await i18n.changeLanguage('en')
  useGenerationCanvasStore.setState({ nodes: [{ ...node, title: 'Night Road' }, target] })
  for (const search of searches) {
    expect(search('sHoT7').map(text)).toEqual(['Shot 07 · Night Road'])
    expect(search('nightroad').map(text)).toEqual(['Shot 07 · Night Road'])
  }
  expect(pool.assets.at(-1)?.name).toBe('图片')
})

it('同步镜名，已选附件只借确切来源的名字，保留编号，旧结果或多来源不猜', () => {
  const node = media(7, '海边')
  const referenceNode = { nodeId: node.id, resultId: 'r7', originalUrl: node.result!.url! }
  const attachment: ComposerAttachment = { id: 'a', assetId: 'a', fileName: 'old.png', url: 'nomi-local://asset/p/copy.png',
    sizeBytes: 32, status: 'ready', kind: 'image', contentType: 'image/png', referenceNode }
  const current = (patch: Partial<ComposerAttachment>) =>
    open([node], [{ ...attachment, ...patch }]).agent.mentionSearch('').find(item => item.group === 'current')!
  const chosen = current({})
  expect(text(chosen)).toContain('镜 07 · 海边')
  expect(chosen).toMatchObject({ index: 0, url: attachment.url })
  expect(text(current({ referenceNode: { ...referenceNode, resultId: 'deleted' } }))).toContain('old.png')
  expect(text(current({ referenceNode: { ...referenceNode, originalUrl: 'https://fixture.invalid/old.png' } }))).toContain('old.png')
  expect(text(current({ referenceNode: undefined, url: node.result!.url }))).toContain('镜 07 · 海边')
  const alias = { ...media(8), result: { ...node.result!, id: 'another' } }
  const ambiguous = open([node, alias], [{ ...attachment, referenceNode: undefined, url: node.result!.url }])
  expect(text(ambiguous.agent.mentionSearch('').find(item => item.group === 'current')!)).toContain('old.png')
  expect(text(current({ referenceNodes: [referenceNode, { ...referenceNode, nodeId: 'other' }] }))).toContain('old.png')
})
