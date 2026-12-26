import { resolveShotIdentities, type ShotEdge } from '../../../electron/shared/canvas/shotNumbering'
import { describe, expect, it } from 'vitest'
import { buildNomiLocalAssetUrl } from '../../media/nomiLocalAssetUrl'
import type { GenerationCanvasNode, GenerationNodeResult } from '../generationCanvas/model/generationCanvasTypes'
import { assetCaption, assetShotNames, otherAssetProjects, readAssetShotNames } from './assetShotNames'
import { filterAssets, type AssetRef } from './assetTypes'

type Args = Parameters<typeof assetShotNames>
const namesFrom = (nodes: Args[1], edges: readonly ShotEdge[], source: Args[3]) =>
  assetShotNames('a', nodes, resolveShotIdentities(nodes, edges), source)

const t = (key: string, values?: Record<string, unknown>) => {
  if (key === 'generationList.shot') return `镜 ${values?.index}`
  if (key === 'generationList.shotScoped') return `${values?.storyboard} · 镜 ${values?.index}`
  if (key === 'generationCommon.shotConversion.firstFrame') return '首帧图'
  if (key === 'generationCommon.versionCards.versionShort') return `第 ${values?.n} 版`
  return key
}
const file = (project = 'a', name = 'video-1.mp4', bucket = 'generated') =>
  buildNomiLocalAssetUrl(project, `assets/${bucket}/${name}`)
const result = (url: string, versionNo = 1): GenerationNodeResult =>
  ({ id: url, type: 'video', url, versionNo, createdAt: 1 })
const node: GenerationCanvasNode = {
  id: 'node', title: '有伞吗', kind: 'video', categoryId: 'shots', shotIndex: 4,
  position: { x: 0, y: 0 }, meta: { productionShotId: 'production-shot' }, result: result(file()),
}
const asset: AssetRef = {
  id: 'disk', kind: 'video', source: 'project', name: 'video-1.mp4', renderUrl: file(),
  origin: { source: 'project', projectId: 'a', relativePath: 'assets/generated/video-1.mp4' },
}

describe('抽屉只按项目里的实际结果显示镜名', () => {
  it('两种来源读同一镜名，改标题不动文件、来源或结果身份', () => {
    const canvas: AssetRef = { ...asset, name: '旧标题', source: 'canvas', origin: { source: 'canvas', nodeId: node.id } }
    for (const ref of [asset, canvas]) {
      expect(assetCaption(ref, namesFrom([node], [], []), t).full).toBe('镜 04 · 有伞吗')
      expect(assetCaption(ref, namesFrom([{ ...node, title: '雨停了' }], [], []), t).full).toBe('镜 04 · 雨停了')
    }
    expect(asset.name).toBe('video-1.mp4')
    expect(canvas.origin).toEqual({ source: 'canvas', nodeId: 'node' })
  })

  it('搜镜名、版本或原始文件名都选到原始文件，名称随输入更新', () => {
    const third = result(file('a', 'video-3.mp4'), 3)
    const names = namesFrom([{ ...node, history: [third, node.result!] }], [], [])
    const search = (query: string, translate = t) => filterAssets([asset], {
      query, displayName: ref => assetCaption(ref, names, translate, query).full,
    })
    for (const query of ['镜 4', '镜4', '镜 04', '镜04', '有伞吗', '第 1 版', 'video-1']) {
      expect(search(query)).toEqual([asset])
    }
    const en = (key: string, values?: Record<string, unknown>) =>
      key === 'generationList.shot' ? `Shot ${values?.index}` : t(key, values)
    expect(search('Shot 4', en)).toEqual([asset])
    expect(search('shot 04', en)).toEqual([asset])
    expect(search('第 3 版')).toEqual([])
    expect(search('镜05')).toEqual([])
    expect(search('第 01 版')).toEqual([])
  })

  it('主图换回第一版，删过的号不补位', () => {
    const third = result(file('a', 'video-3.mp4'), 3)
    const names = namesFrom([{ ...node, history: [third, node.result!] }], [], [])
    expect(assetCaption(asset, names, t).full).toBe('镜 04 · 有伞吗 · 第 1 版')
    expect(assetCaption({ ...asset, renderUrl: third.url!, origin: { source: 'canvas', nodeId: node.id } }, names, t).full)
      .toBe('镜 04 · 有伞吗 · 第 3 版')
  })

  it('分镜号优先，断链不借全局号', () => {
    const linked = { ...node, meta: { storyboardDesignId: 'rain', shotId: 's' } }
    const names = namesFrom([linked], [], [
      { designId: 'rain', title: '雨', shots: [{ shotId: 's', index: 2 }] },
      { designId: 'sun', title: '晴', shots: [{ shotId: 's', index: 1 }] },
    ])
    expect(assetCaption(asset, names, t).full).toBe('雨 · 镜 02 · 有伞吗')
    expect(assetCaption(asset, namesFrom([linked], [], []), t).full).toBe('有伞吗')
  })

  it('只有 shotId 仍认直写镜号，不能按同名镜猜表', () => {
    const direct = { ...node, meta: { shotId: 's' }, title: '门牌 04' }
    const names = namesFrom([direct], [], [
      { designId: 'rain', title: '雨', shots: [{ shotId: 's', index: 2 }] },
    ])
    expect(assetCaption(asset, names, t).full).toBe('镜 04 · 门牌 04')
    expect(assetCaption(asset, names, t, '镜 4').full).toBe('镜 4 · 门牌 04')
  })

  it('独属首帧跟随视频的分镜号和表名，断链或多个归属不借视频全局号', () => {
    const owner = { ...node, shotIndex: 7, meta: { storyboardDesignId: 'rain', shotId: 's' } }
    const designs = [
      { designId: 'rain', title: '雨夜', shots: [{ shotId: 's', index: 3 }] },
      { designId: 'sun', title: '晴天', shots: [{ shotId: 's', index: 1 }] },
    ]
    const url = file('a', 'frame.png')
    const frame: GenerationCanvasNode = {
      id: 'frame', title: '门口', kind: 'image', categoryId: 'shots', position: { x: 0, y: 0 },
      meta: { storyboardKeyframe: true }, result: { ...result(url), type: 'image' },
    }
    const ref: AssetRef = {
      id: 'still', kind: 'image', source: 'project', name: 'frame.png', renderUrl: url,
      origin: { source: 'project', projectId: 'a', relativePath: 'assets/generated/frame.png' },
    }
    const edge = { source: frame.id, target: owner.id, mode: 'first_frame' }
    const names = namesFrom([frame, owner], [edge], designs)
    expect(assetCaption(ref, names, t).full).toBe('雨夜 · 镜 03 · 首帧图 · 门口')
    expect(assetCaption(ref, namesFrom([frame, owner], [edge], []), t).full).toBe('门口')
    const other = { ...node, id: 'second', result: undefined }
    const shared = namesFrom([frame, owner, other], [edge, { ...edge, target: other.id }], designs)
    expect(assetCaption(ref, shared, t).full).toBe('门口')
  })

  it('导入与失去归属的文件保留文件名，不用类似生成结果的文件名猜测', () => {
    const imported = file('a', 'video-1.mp4', 'imported')
    const names = namesFrom([{ ...node, result: result(imported) }], [], [])
    const ref: AssetRef = { ...asset, renderUrl: imported, name: '改过的节点名', source: 'canvas', origin: { source: 'canvas', nodeId: 'node' } }
    expect(assetCaption(ref, names, t).full).toBe('video-1.mp4')
    expect(assetCaption(asset, names, t).full).toBe(asset.name)
    expect(assetCaption(asset, namesFrom([node, { ...node, id: 'copy', shotIndex: 6 }], [], []), t).full).toBe(asset.name)
  })

  it('外部项目按自己的记录解析，同名文件不串号，读不到或身份不符保留原名', () => {
    const external = { ...node, result: result(file('b')), title: '另一场雨', shotIndex: 9 }
    const record = { id: 'b', payload: { generationCanvas: { nodes: [null, external], edges: [] } } }
    const names = readAssetShotNames('b', record)
    expect(assetCaption(asset, names, t).full).toBe(asset.name)
    const other: AssetRef = { ...asset, renderUrl: file('b'), origin: { source: 'project', projectId: 'b', relativePath: 'assets/generated/video-1.mp4' } }
    expect(assetCaption(other, names, t).full).toBe('镜 09 · 另一场雨')
    const imported: AssetRef = { ...asset, origin: { source: 'project', projectId: 'c', relativePath: 'assets/imported/video-1.mp4' } }
    expect(otherAssetProjects([asset, other, other, imported], 'a')).toEqual(['b'])
    expect(readAssetShotNames('a', record).size).toBe(0)
    expect(readAssetShotNames('b', null).size).toBe(0)
  })
})
