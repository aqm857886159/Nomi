// 关键帧分镜量具的判分（scoreCanvasLanding）零花费单测：同一份判分，三种画布各走一遍。
//   · 今天的画布（13 视频节点、0 首帧图、0 边、回执写文生视频）→ J2 / J3 / J4 都红；
//   · 理想落点（storyboardPlan.ts buildShotRowNodes 的形状：首帧图节点 → first_frame 边 → 视频节点，锚 → 视频节点有边，方式图生视频）→ 全绿；
//   · 「全部拦下」的作弊落点（视频镜全改文生视频、没首帧图）→ J2 / J3 红，不会因为「没东西可查」空过。
import { describe, expect, it } from 'vitest'
import { scoreCanvasLanding } from './_agentStoryboardDraftSteps.mjs'

const anchorRows = ['老渔夫', '少年', '渔港'].map((title) => ({ role: 'anchor', title }))
const shotRows = (n) => Array.from({ length: n }, (_, index) => ({ title: `镜头 ${index + 1}`, storyboard: { keyframe: { enabled: true }, ...(index < 2 ? { anchorIds: ['anchor-1', 'anchor-3'] } : {}) } }))
const args = { shots: [...anchorRows, ...shotRows(4)] }
const receipt = (mode) => ['Landed draft summary', ...shotRows(4).map((row, i) => `- Shot ${i + 4} "${row.title}" (gen-v2-video-x${i}): effectiveMode=${mode}`)].join('\n')
const base = () => ({
  nodes: [...anchorRows.map((row, i) => ({ id: `a${i}`, kind: 'image', title: row.title, meta: {} })), ...shotRows(4).map((row, i) => ({ id: `v${i}`, kind: 'video', title: row.title, meta: {} }))],
  edges: [],
})
const ideal = () => {
  const canvas = base()
  for (let i = 0; i < 4; i += 1) {
    canvas.nodes.push({ id: `k${i}`, kind: 'image', title: `镜头 ${i + 1} 首帧`, meta: { storyboardKeyframe: true } })
    canvas.edges.push({ source: `k${i}`, target: `v${i}`, mode: 'first_frame' })
  }
  for (let i = 0; i < 2; i += 1) canvas.edges.push({ source: 'a0', target: `v${i}`, mode: 'reference' }, { source: 'a2', target: `v${i}`, mode: 'reference' })
  return canvas
}

describe('scoreCanvasLanding', () => {
  it('今天的画布：0 首帧图、0 边、回执写文生视频 → 三条都红', () => {
    expect(scoreCanvasLanding({ acceptedArgs: args, receiptText: receipt('t2v (文生视频)'), canvas: base() })).toMatchObject({ keyframeLanded: false, modeNotDowngraded: false, anchorEdgesLanded: false })
  })
  it('理想落点：首帧图 + first_frame 边 + 锚边 + 图生视频 → 全绿', () => {
    expect(scoreCanvasLanding({ acceptedArgs: args, receiptText: receipt('i2v (图生视频)'), canvas: ideal() })).toMatchObject({ keyframeLanded: true, modeNotDowngraded: true, anchorEdgesLanded: true })
  })
  it('只缺一镜的首帧边 / 只缺一条锚边，都红', () => {
    const noEdge = ideal(); noEdge.edges = noEdge.edges.filter((edge) => !(edge.mode === 'first_frame' && edge.target === 'v3'))
    expect(scoreCanvasLanding({ acceptedArgs: args, receiptText: receipt('i2v (图生视频)'), canvas: noEdge }).keyframeLanded).toBe(false)
    const noAnchor = ideal(); noAnchor.edges = noAnchor.edges.filter((edge) => !(edge.source === 'a2' && edge.target === 'v1'))
    expect(scoreCanvasLanding({ acceptedArgs: args, receiptText: receipt('i2v (图生视频)'), canvas: noAnchor }).anchorEdgesLanded).toBe(false)
  })
  it('首帧边的源头不是图片节点（连到了视频节点上）不算首帧图', () => {
    const wrong = ideal(); wrong.edges = wrong.edges.map((edge) => (edge.mode === 'first_frame' ? { ...edge, source: 'v0' } : edge))
    expect(scoreCanvasLanding({ acceptedArgs: args, receiptText: receipt('i2v (图生视频)'), canvas: wrong }).keyframeLanded).toBe(false)
  })
  it('全部拦下 / 没收下任何一稿（画布上没有视频节点）：不空过', () => {
    expect(scoreCanvasLanding({ acceptedArgs: undefined, receiptText: '', canvas: { nodes: [], edges: [] } })).toMatchObject({ keyframeLanded: false, modeNotDowngraded: false })
    expect(scoreCanvasLanding({ acceptedArgs: args, receiptText: receipt('i2v (图生视频)'), canvas: null })).toMatchObject({ keyframeLanded: false, modeNotDowngraded: false })
  })
  it('没有任何镜引用锚时 anchorEdgesLanded 为 null（不判）', () => {
    const noAnchorArgs = { shots: shotRows(4).map((row) => ({ ...row, storyboard: { keyframe: { enabled: true } } })) }
    expect(scoreCanvasLanding({ acceptedArgs: noAnchorArgs, receiptText: receipt('i2v (图生视频)'), canvas: ideal() }).anchorEdgesLanded).toBeNull()
  })
})
