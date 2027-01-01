// 卡上摆的 = 发出去的：同几张、同一个先后（协作仓 572 / 575）。
// 全列不抽样：每个档案 × 每个方式 × 连线 0–2 条（首帧 / 尾帧 / 参考图 / 视频 / 首帧接上一镜，先后都试）× 自己放的图 0–2 张。
// 「卡上」= 参考区真用的 resolveReferencePlacement；「发出去」= resolveGenerationReferences → 接力取帧 → buildCatalogTaskRequest。
import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MODEL_ARCHETYPES } from '../../../../electron/shared/modelArchetypes/builtInCatalog'
import { awaitedFrameToken, matchApprovedRequest } from '../../../../electron/shared/canvas/approvedRequest'
import { encodeMention } from '../../../../electron/shared/storyboard/promptMentions'
import { currentReferenceMedia } from '../nodes/mentionCandidates'
import { createGenerationNode } from '../model/graphOps'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { referenceConnections, resolveReferencePlacement } from './referenceSlots'
import { referenceSendTally } from '../nodes/controls/referenceRowModel'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { applyRelayFirstFrame } from './relayFrameResolver'
import { buildCatalogTaskRequest } from './catalogTaskActions'

const URL_PREFIX = 'https://t/'
type Role = 'first' | 'last' | 'ref' | 'video' | 'relay'
const ROLES: readonly Role[] = ['first', 'last', 'ref', 'video', 'relay']
const EDGE_SETS: Role[][] = [[], ...ROLES.map((a) => [a]), ...ROLES.flatMap((a) => ROLES.map((b) => [a, b]))]

function sourceNode(role: Role, index: number): GenerationCanvasNode {
  const video = role === 'video' || role === 'relay'
  const url = `${URL_PREFIX}${role}${index}.${video ? 'mp4' : 'png'}`
  const node = createGenerationNode({ id: `s${index}`, kind: video ? 'video' : 'image', prompt: '' })
  return { ...node, result: { id: `r${index}`, type: video ? 'video' : 'image', url, createdAt: 0 } }
}

function collect(value: unknown, out: string[]): string[] {
  if (typeof value === 'string') { if (value.startsWith(URL_PREFIX) || value.includes('/awaiting/')) out.push(value) }
  else if (value && typeof value === 'object') Object.values(value).forEach((item) => collect(item, out))
  return out
}

describe('卡上摆的就是发出去的', () => {
  it('每个档案、每个方式：同几张、同一个先后', async () => {
    let cells = 0
    let refused = 0
    const wrong: string[] = []
    for (const archetype of MODEL_ARCHETYPES) {
      if (archetype.kind !== 'video' && archetype.kind !== 'image') continue
      const modelKey = archetype.identifierPatterns[0]!
      for (const mode of archetype.modes) {
        for (const roles of EDGE_SETS) {
          for (let uploads = 0; uploads <= 2; uploads += 1) {
            const sources = roles.map(sourceNode)
            const base = createGenerationNode({ id: 'n', kind: archetype.kind, prompt: '一个镜头' })
            const node: GenerationCanvasNode = { ...base, meta: {
              modelKey, modelVendor: 'apimart', vendor: 'apimart',
              archetype: { id: archetype.id, modeId: mode.id, modeChosenBy: 'human' },
              ...(uploads ? { referenceImageUrls: Array.from({ length: uploads }, (_, i) => `${URL_PREFIX}up${i}.png`) } : {}),
            } }
            const nodes = [node, ...sources]
            const edges: GenerationCanvasEdge[] = roles.map((role, i) => ({
              id: `e${i}`, source: `s${i}`, target: 'n', order: i,
              mode: role === 'first' || role === 'relay' ? 'first_frame' : role === 'last' ? 'last_frame' : 'reference',
            }))
            cells += 1
            let sent: string[]
            const references = resolveGenerationReferences(node, { nodes, edges })
            const relayFrom = references.relayFromVideoUrl
            await applyRelayFirstFrame(references, 'p', true)
            try {
              sent = collect(buildCatalogTaskRequest(node, { references }).request.extras?.archetypeInput, [])
            } catch { refused += 1; continue }
            const placement = resolveReferencePlacement(node, nodes, edges)
            // 卡上「哪样不会发」数的几件 = 放进来的里请求里没有的几件。
            const inputs = [...sources.map((source) => source.result!.url!), ...((node.meta?.referenceImageUrls as string[] | undefined) ?? [])]
            const missing = inputs.filter((url) => !sent.includes(url === relayFrom && references.firstFrameUrl?.includes('/awaiting/') ? references.firstFrameUrl : url))
            const said = Object.values(referenceSendTally(node, placement, referenceConnections(node, nodes, edges)).notSent).reduce((sum, count) => sum + count, 0)
            if (said !== missing.length) wrong.push(`${archetype.id}@${mode.id} ${roles.join('+') || '-'} up${uploads} 说不发${said} 实际${missing.length}`)
            const card = placement.slots.flatMap((slot) => slot.fills.flatMap((fill) => {
              const url = fill.status === 'pending-extraction' ? references.firstFrameUrl : fill.url
              return url ? [url] : []
            }))
            // 图、视频、声音各编各的号，比的是每一类里的先后（有的线缆按类型分键）。
            const byKind = (urls: string[]) => ['.mp4', '.png'].map((end) => urls.filter((url) => url.endsWith(end)).join()).join('|')
            if (byKind(card) !== byKind(sent)) wrong.push(`${archetype.id}@${mode.id} ${roles.join('+') || '-'} up${uploads} card=${card.map((u) => u.slice(10))} sent=${sent.map((u) => u.slice(10))}`)
          }
        }
      }
    }
    if (process.env.NOMI_ORDER_REPORT) writeFileSync(process.env.NOMI_ORDER_REPORT, [`cells=${cells} refused=${refused} wrong=${wrong.length}`, ...wrong].join('\n'))
    expect(wrong.slice(0, 8)).toEqual([])
    expect(cells - refused).toBeGreaterThan(10_000)
  }, 60_000)

  it('提示词里 @ 的那张：换首帧、换模型后编号还指着它，和供应商收到的第几张、框里标的号一致', () => {
    const mentioned = `${URL_PREFIX}last1.png`
    let checked = 0
    for (const archetype of MODEL_ARCHETYPES.filter((item) => item.kind === 'video')) {
      for (const mode of archetype.modes) {
        for (const firstFrameSource of [0, 2]) {
          // 换掉首帧 = 新连的那条排在尾帧后面；@ 的是尾帧那张（卡上的第二张）。
          const sources = [sourceNode('last', 1), sourceNode('first', firstFrameSource)]
          const base = createGenerationNode({ id: 'n', kind: 'video', prompt: `走向 ${encodeMention(mentioned)}` })
          const node: GenerationCanvasNode = { ...base, meta: {
            modelKey: archetype.identifierPatterns[0], modelVendor: 'apimart', vendor: 'apimart',
            archetype: { id: archetype.id, modeId: mode.id, modeChosenBy: 'human' },
          } }
          const nodes = [node, ...sources]
          const edges: GenerationCanvasEdge[] = sources.map((source, i) => ({ id: `e${i}`, source: source.id, target: 'n', order: i, mode: i ? 'first_frame' : 'last_frame' }))
          const shown = currentReferenceMedia(node, nodes, edges).find((item) => item.url === mentioned)
          if (!shown) continue
          let request
          try { request = buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, { nodes, edges }) }).request } catch { continue }
          const images = request.extras?.referenceImages as string[]
          expect([archetype.id, mode.id, request.prompt, images[shown.index - 1]])
            .toEqual([archetype.id, mode.id, expect.stringContaining(`@image${shown.index}`), mentioned])
          checked += 1
        }
      }
    }
    // 只有一个图位的方式不在其内：那一位给明说的首帧，@ 的尾帧那张不发，也就没有编号可核。
    expect(checked).toBeGreaterThan(40)
  })

  it('首帧接上一镜：点头时那份和轮到它时那份先后一致，取到帧就发得出', async () => {
    const tail = `${URL_PREFIX}tail.png`
    let checked = 0
    for (const archetype of MODEL_ARCHETYPES.filter((item) => item.kind === 'video')) {
      for (const mode of archetype.modes.filter((item) => item.slots.some((slot) => slot.kind === 'first_frame' || slot.kind === 'image_ref'))) {
        const source = sourceNode('relay', 0)
        const base = createGenerationNode({ id: 'n', kind: 'video', prompt: '接着走' })
        const node: GenerationCanvasNode = { ...base, meta: {
          modelKey: archetype.identifierPatterns[0], modelVendor: 'apimart', vendor: 'apimart',
          archetype: { id: archetype.id, modeId: mode.id, modeChosenBy: 'human' }, referenceImageUrls: [tail],
        } }
        const context = { nodes: [node, source], edges: [{ id: 'e0', source: source.id, target: 'n', order: 0, mode: 'first_frame' as const }] }
        const atApproval = resolveGenerationReferences(node, context)
        await applyRelayFirstFrame(atApproval, 'p', true)
        const atTurn = { ...resolveGenerationReferences(node, context), firstFrameUrl: `${URL_PREFIX}last.png` }
        let approved, actual
        try {
          approved = buildCatalogTaskRequest(node, { references: atApproval })
          actual = buildCatalogTaskRequest(node, { references: atTurn })
        } catch { continue }
        const token = awaitedFrameToken('look')
        if (!JSON.stringify(approved.request).includes(token)) continue
        expect([archetype.id, mode.id, matchApprovedRequest({ requests: [approved.request], awaits: [{ token, from: source.id, gives: 'frame' }] } as never, actual.request as never)])
          .toEqual([archetype.id, mode.id, { request: 0, values: { [token]: `${URL_PREFIX}last.png` } }])
        checked += 1
      }
    }
    expect(checked).toBeGreaterThan(20)
  })
})
