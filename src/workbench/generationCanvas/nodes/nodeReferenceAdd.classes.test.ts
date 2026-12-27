import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MODEL_ARCHETYPES } from '../../../../electron/shared/modelArchetypes/builtInCatalog'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { addableReferenceKinds, type AssetDropKind } from '../model/nodeAssetDrop'
import { addAssetUrlToNode } from './nodeAssetWrite'
import { applyHumanModeChoice, archetypeModeArraySlots, collectModeInputs, effectiveArchetypeMode, effectiveArchetypeModeWithUpload, type ModeGraph } from './controls/archetypeMeta'
import { EVERY_VARIANT, resolveModelArchetype } from '../../../../electron/shared/modelArchetypes'
import { FIRST_FRAME_EMPTY_KEY } from './controls/referenceList'
import type { GenerationCanvasEdge } from '../model/generationCanvasTypes'
import type { ModelArchetype } from '../../../../electron/shared/modelArchetypes'
import { planReferenceProjection } from '../model/referenceInputSlots'
import { resolveReferenceSlots } from '../runner/referenceSlots'

// 生成框「+」的类测试（协调 2026-11-12 拍板 A：删掉手动切方式后「+」的倒退不修不能合）。
// 全部视频 / 图片档案 × 每个声明过的渠道 × 已放了多少（图 / 视频 / 音频各几件，按真实落格一路放出来，停在哪几个数见 countsWorthChecking）：
//   · 「+」说能加的每一类（addableReferenceKinds），addAssetUrlToNode 真落得下，落下后的方式 = 放之前按「放进去之后」现算的方式，且收得下全部；
//   · 「+」说不能加的每一类，addAssetUrlToNode 真落不下（不写节点）；
//   · 一类都放不下 =「+」置灰、点不开：至少有档案真的走到这一步（穷举不是空转）。
// 同一组输入再走一遍付费卡回写那条（planReferenceProjection）：落到的格和算出的方式必须一样（防两份写入漂移）。
// 起点除了「空节点 + 只上传」，还有 modeForInputs 会分叉的三种（验收 2026-11-12 点名 2）：手选了方式的节点、画布连进来一条首帧边
// （带角色的输入）、首帧格特意空着（firstFrameEmpty）。这三种只跑默认渠道、不比两份写入（漂移清单只按「空节点」那一路钉）。

const KINDS: readonly AssetDropKind[] = ['image', 'video', 'audio']
const VENDORS = [undefined, 'apimart', 'kie', 'official'] as const

/**
 * 三类各放几件是相乘的，逐个数走遍要走二十多万步，而中间那些数的结果一样。所以只在会变的地方停下来全验：0、1、2 件，和档案声明的每个上下限前后各一件；
 * 中间一件件放过去（每一步照样核「给了就落得下」），放不下了就地停下全验。没写上限的那一类放到比最大的那个上限多一件为止。
 */
function countsWorthChecking(archetype: ModelArchetype) {
  const limits = archetype.modes.flatMap((mode) => [mode.maxTotalReferences, ...mode.slots.flatMap((slot) => [slot.min, slot.max])]).filter((limit): limit is number => Number.isFinite(limit))
  const last = Math.max(1, ...limits) + 1
  const near = new Set([0, 1, 2, last, ...limits.flatMap((limit) => [limit - 1, limit, limit + 1])])
  return { last, near }
}

type Node = GenerationCanvasNode

function nodeFor(archetypeId: string, kind: 'video' | 'image', vendor: string | undefined): Node {
  return {
    id: 'n', kind, title: '', position: { x: 0, y: 0 },
    meta: { modelKey: archetypeId, ...(vendor ? { modelVendor: vendor, vendor } : {}), archetype: { id: archetypeId } },
  } as Node
}

function memoryAccess(start: Node) {
  let node = start
  return {
    access: { latestNode: () => node, updateNode: (_id: string, patch: Partial<Node>) => { node = { ...node, ...patch } } },
    current: () => node,
  }
}

/** 起点：在空节点上先摆好什么（节点 meta 改动 + 画布上连进来的上游节点和边）。 */
type Start = { name: string; prepare: (node: Node, archetype: ModelArchetype) => Node; upstream: Node[]; edges: GenerationCanvasEdge[] }
const UPSTREAM: Node = { id: 'up', kind: 'image', title: '', position: { x: 0, y: 0 }, meta: {}, result: { id: 'up-r', type: 'image', url: 'nomi-local://asset/p/up.png', createdAt: 1 } } as Node
const PLAIN: Start = { name: '空节点', prepare: (node) => node, upstream: [], edges: [] }
const FIRST_FRAME_EDGE: Start = { name: '连进来一条首帧边', prepare: (node) => node, upstream: [UPSTREAM], edges: [{ id: 'e-up', source: 'up', target: 'n', mode: 'first_frame' } as GenerationCanvasEdge] }
const FIRST_FRAME_EMPTY: Start = { name: '首帧格特意空着', prepare: (node) => ({ ...node, meta: { ...node.meta, [FIRST_FRAME_EMPTY_KEY]: true } }), upstream: [], edges: [] }
const humanChoice = (modeId: string): Start => ({ name: `手选了 ${modeId}`, prepare: (node, archetype) => ({ ...node, meta: applyHumanModeChoice(node.meta as Record<string, unknown>, archetype, modeId) }), upstream: [], edges: [] })

let currentStart: Start = PLAIN
const graphOf = (node: Node): ModeGraph => ({ nodes: [node, ...currentStart.upstream], edges: currentStart.edges })

/** 节点上每一格此刻装着的上传（格 → 地址），比两条写入落到的格用。 */
function filledSlots(node: Node): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const slot of resolveReferenceSlots(node, [node], [])) {
    const urls = slot.fills.flatMap((fill) => (fill.origin.type === 'upload' && fill.url ? [fill.url] : []))
    if (urls.length) out[slot.slotKind] = urls
  }
  return out
}

const keyOf = (counts: Record<AssetDropKind, number>) => `${counts.image}/${counts.video}/${counts.audio}`

type Cell = { label: string; counts: string; kind: AssetDropKind; problem: string }

function walkArchetype(archetypeId: string, nodeKind: 'video' | 'image', vendor: string | undefined, start: Start = PLAIN) {
  currentStart = start
  const failures: Cell[] = []
  const drift: Array<Cell & { driftClass: string }> = []
  let states = 0
  let reachedLimit = false
  const seen = new Set<string>()
  const blank = nodeFor(archetypeId, nodeKind, vendor)
  const startArchetype = resolveModelArchetype({ modelKey: archetypeId, vendorKey: vendor ?? null, meta: blank.meta }, { variant: EVERY_VARIANT })!
  const { last, near } = countsWorthChecking(startArchetype)
  const queue: Array<{ node: Node; counts: Record<AssetDropKind, number> }> = [{ node: start.prepare(blank, startArchetype), counts: { image: 0, video: 0, audio: 0 } }]
  let serial = 0
  while (queue.length) {
    const { node, counts } = queue.shift()!
    const key = keyOf(counts)
    if (seen.has(key)) continue
    seen.add(key)
    states += 1
    const archetype = resolveModelArchetype({ modelKey: archetypeId, vendorKey: vendor ?? null, meta: node.meta }, { variant: EVERY_VARIANT })!
    const offered = addableReferenceKinds(node, graphOf(node))
    if (offered.length === 0) reachedLimit = true
    for (const kind of KINDS) {
      const url = `nomi-local://asset/p/${kind}-${serial += 1}`
      const planned = effectiveArchetypeModeWithUpload(archetype, node, graphOf(node), kind)
      const { access, current } = memoryAccess(node)
      const outcome = addAssetUrlToNode(node.id, kind, url, access, graphOf(node))
      const cell = (problem: string) => ({ label: `${archetypeId}${vendor ? `@${vendor}` : ''}${start === PLAIN ? '' : ` · ${start.name}`}`, counts: key, kind, problem })
      if (offered.includes(kind)) {
        if (outcome.status !== 'added') { failures.push(cell(`「+」给了，落格却是 ${outcome.status}`)); continue }
        const after = current()
        const landed = effectiveArchetypeMode(archetype, after, graphOf(after))
        if (landed.mode.id !== planned.mode.id) failures.push(cell(`落下后方式 ${landed.mode.id} ≠ 现算 ${planned.mode.id}`))
        // 能继续添加和能发送分开验：按实际落格检查每一项必填数。
        const placed = resolveReferenceSlots(after, [...graphOf(after).nodes], [...graphOf(after).edges])
        const expectedStatus = placed.some(slot => slot.fills.length < slot.min) ? 'needsInput' : 'ok'
        if (landed.status !== expectedStatus) failures.push(cell(`落下后方式状态 ${landed.status} ≠ ${expectedStatus}`))
        // 收得下全部：画布连进来的、手放的，一件都不能被挤出去（连进来的首帧边也算在内）。
        const inputCount = collectModeInputs(after, graphOf(after)).inputs.length
        if (landed.taken !== inputCount) failures.push(cell(`落下后只收 ${landed.taken}/${inputCount} 件`))
        // 总数上限按档案自己写的数核，不拿被测的那份算法来问：多收一件，发出去供应商才拒。
        if (inputCount > (landed.mode.maxTotalReferences ?? Infinity)) failures.push(cell(`落下后 ${inputCount} 件，超过 ${landed.mode.id} 一共只收 ${landed.mode.maxTotalReferences} 件`))
        // 两份写入对照：付费卡回写同一件参考（用途按 schema 可缺；音频再试一次带上它自己的用途 'audio'），落到的格与算出的方式必须一样。
        for (const role of start !== PLAIN ? [] : kind === 'audio' ? (['audio', undefined] as const) : ([undefined] as const)) {
          const projection = planReferenceProjection(node, [{ url, kind, ...(role ? { role } : {}) }], [node], [])
          const viaProjection = { ...node, meta: projection.meta ?? node.meta }
          const projMode = effectiveArchetypeMode(archetype, viaProjection, graphOf(viaProjection)).mode.id
          const a = JSON.stringify(filledSlots(after))
          const b = JSON.stringify(filledSlots(viaProjection))
          if (projMode === landed.mode.id && a === b) continue
          const dropped = !b.includes(url)
          drift.push({ ...cell(`addAssetUrlToNode ${landed.mode.id} ${a} ≠ planReferenceProjection ${projMode} ${b}`), driftClass: `${kind}·用途${role ?? '缺'}·${dropped ? '回写丢了这一件' : '两边摆法不同'}${kind === 'image' && !archetypeModeArraySlots(landed.mode).some((slot) => slot.accept === 'image') ? '·只有首尾帧格的摆法' : ''}` })
        }
        // 往前放到下一个要停的数。那一格已经验过就不必再走过去。
        let count = counts[kind] + 1
        let stop = count
        while (stop < last && !near.has(stop)) stop += 1
        if (count > last || seen.has(keyOf({ ...counts, [kind]: stop }))) continue
        let next = after
        for (; count < stop; count += 1) {
          const step = memoryAccess(next)
          const given = addableReferenceKinds(next, graphOf(next)).includes(kind)
          const landing = addAssetUrlToNode(next.id, kind, `nomi-local://asset/p/${kind}-${serial += 1}`, step.access, graphOf(next))
          if (!given || landing.status !== 'added') break
          next = step.current()
        }
        queue.push({ node: next, counts: { ...counts, [kind]: count } })
      } else if (outcome.status === 'added' || current() !== node) {
        failures.push(cell(`「+」没给，落格却写进去了（${outcome.status}）`))
      }
    }
  }
  return { failures, drift, states, reachedLimit }
}

const cases = MODEL_ARCHETYPES.flatMap((archetype) => {
  if (archetype.kind !== 'video' && archetype.kind !== 'image') return []
  // 只看收得下参考的档案（一格都没有的，「+」本来就不在，参考行灰着说原因）。
  if (!archetype.modes.some((mode) => mode.slots.some((slot) => ['first_frame', 'last_frame', 'image_ref', 'video_ref', 'audio_ref'].includes(slot.kind)))) return []
  return VENDORS.map((vendor) => ({ id: archetype.id, kind: archetype.kind as 'video' | 'image', vendor }))
})

describe('生成框「+」：给哪几类 ⇄ 真落得下（全部档案 × 渠道 × 已放数量）', () => {
  // 渠道里解析出的档案一字不差的，穷举结果必然相同：同一份只走一遍，每个渠道照样各出一条用例。
  const walked = new Map<string, ReturnType<typeof walkArchetype>>()
  const results = cases.map((entry) => {
    const { meta } = nodeFor(entry.id, entry.kind, entry.vendor)
    const signature = JSON.stringify([entry.kind, resolveModelArchetype({ modelKey: entry.id, vendorKey: entry.vendor ?? null, meta }, { variant: EVERY_VARIANT })])
    const result = walked.get(signature) ?? walkArchetype(entry.id, entry.kind, entry.vendor)
    walked.set(signature, result)
    return { entry, ...result }
  })

  it('穷举不是空转：覆盖到视频与图片档案，且有档案真的放到一类都放不下（「+」置灰）', () => {
    expect(cases.some((entry) => entry.kind === 'video')).toBe(true)
    expect(cases.some((entry) => entry.kind === 'image')).toBe(true)
    expect(results.reduce((sum, result) => sum + result.states, 0)).toBeGreaterThan(200)
    expect(results.some((result) => result.reachedLimit)).toBe(true)
  })

  for (const result of results) {
    const { entry } = result
    it(`${entry.id}${entry.vendor ? `@${entry.vendor}` : ''}：「+」给的每一类都落得下、方式跟着现算；不给的都落不下`, () => {
      expect(result.failures).toEqual([])
    })
  }

  // 两份写入对照：付费卡回写（planReferenceProjection）与生成框入口（addAssetUrlToNode）在全部档案 × 渠道 × 已放数量上零漂移（原已知的音频/首尾帧缺用途丢件漂移已同刀修掉并删清单）。
  it('两份写入零漂移（付费卡回写与生成框落格完全一致）', () => {
    const classes = [...new Set(results.flatMap((result) => result.drift.map((cell) => cell.driftClass)))].sort()
    // 逐格清单（写报告用）：NOMI_DRIFT_DUMP=<文件> 时把每一类的格数、档案和全部格写出去。
    if (process.env.NOMI_DRIFT_DUMP) writeFileSync(process.env.NOMI_DRIFT_DUMP, JSON.stringify(results.flatMap((r) => r.drift), null, 1))
    if (process.env.NOMI_DRIFT_DUMP) writeFileSync(`${process.env.NOMI_DRIFT_DUMP}.summary.json`, JSON.stringify(classes.map((c) => ({ c, cells: results.flatMap((r) => r.drift).filter((cell) => cell.driftClass === c).length, archetypes: [...new Set(results.flatMap((r) => r.drift).filter((cell) => cell.driftClass === c).map((cell) => cell.label.split('@')[0]))] })), null, 1))
    expect(classes).toEqual([])
  })

  // 另三种起点（只默认渠道）：手选了方式（档案里每一种带格的方式各一遍）、连进来一条首帧边、首帧格特意空着。
  const startCases = cases.filter((entry) => entry.vendor === undefined).flatMap((entry) => {
    const archetype = MODEL_ARCHETYPES.find((candidate) => candidate.id === entry.id)!
    const choices = archetype.modes.filter((mode) => mode.slots.length > 0).map((mode) => humanChoice(mode.id))
    return [...choices, FIRST_FRAME_EDGE, ...(entry.kind === 'video' ? [FIRST_FRAME_EMPTY] : [])].map((start) => ({ entry, start }))
  })
  const startResults = startCases.map(({ entry, start }) => ({ entry, start, ...walkArchetype(entry.id, entry.kind, entry.vendor, start) }))

  it('另三种起点不是空转：手选、首帧边、首帧空着都覆盖到，且各自真走出了状态', () => {
    for (const prefix of ['手选了', '连进来一条首帧边', '首帧格特意空着']) {
      const hit = startResults.filter((result) => result.start.name.startsWith(prefix))
      expect(hit.length, prefix).toBeGreaterThan(0)
      expect(hit.reduce((sum, result) => sum + result.states, 0), prefix).toBeGreaterThan(20)
    }
  })

  for (const result of startResults) {
    it(`${result.entry.id} · ${result.start.name}：「+」给的每一类都落得下、方式跟着现算；不给的都落不下`, () => {
      expect(result.failures).toEqual([])
    })
  }

  it('空的视频节点：「+」给音频（文生视频也能直接放音频，放了就是全能参考）', () => {
    const seedance = cases.find((entry) => entry.id === 'seedance-2' && entry.vendor === 'apimart')!
    const node = nodeFor(seedance.id, 'video', seedance.vendor)
    currentStart = PLAIN
    expect(addableReferenceKinds(node, graphOf(node))).toContain('audio')
  })
})
