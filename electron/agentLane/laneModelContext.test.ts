// 系统提示词里那句「去哪查完整模型目录」点名的工具，必须是模型此刻真能调的工具。
//
// 2026-09-14 的 20 动词改名（afe85411d8，不留别名）把模型目录读从 `nomi_read target=models` 改成了
// `list_models`，这句提示词没跟上：每一轮都在叫模型去调一个不存在的工具（2026-09-24 同类扫描发现）。
import { vi, describe, expect, it } from 'vitest'
import { MODEL_FACING_TOOL_SPECS, modelCatalogReadSpec } from '../shared/agentCapabilities/modelFacingToolRegistry'
import { resolveModelHandle } from '../shared/agentCapabilities/modelHandle'
import type { LaneComposerContext } from '../shared/agentLane/laneDesktopContracts'
import { formatSelectedPicturePaths, formatLaneModelDelta, formatLaneModelIndex } from './laneModelContext'
import { LANE_TOOL_REQUEST_TOOL_NAME } from './laneToolGroups.mjs'

const context = {
  model: { vendorKey: 'fixture', modelKey: 'text-1' },
  availableModels: [{
    vendor: 'fixture', modelId: 'image-1', kind: 'image', defaultModeId: 'standard',
    modes: [{ modeId: 'standard', params: [] }],
  }],
} as unknown as LaneComposerContext

describe('模型索引那句指路，只点名真能调的工具', () => {
  it('每一个 x_y 形的工具名都在动词声明里（或是 lane 自己的按需加载工具）', () => {
    const text = formatLaneModelIndex(context)
    const declaredModeIds = (context.availableModels ?? []).flatMap((item) => item.modes.map((mode) => mode.modeId))
    const callable = new Set([...MODEL_FACING_TOOL_SPECS.map((spec) => spec.name), LANE_TOOL_REQUEST_TOOL_NAME, ...declaredModeIds])
    // 先证判据会命中东西，免得「一个都不认识」在文案被改空时恒真。
    const named = [...text.matchAll(/\b[a-z]+(?:_[a-z]+)+\b/g)].map((match) => match[0])
    expect(named.length).toBeGreaterThan(0)
    for (const name of named) expect(callable.has(name), name).toBe(true)
    expect(text).not.toContain('nomi_read')
    expect(text).not.toContain('${')
    // 指路那句必须真的点名「读模型目录」的那个动词（它是谁由声明说了算）。
    expect(named).toContain(modelCatalogReadSpec().name)
  })
})

describe('对用户提到模型时只说显示名，id 只给工具参数', () => {
  const named = { ...context, availableModels: [{ ...context.availableModels![0], displayName: 'Image One (display)' }] } as unknown as LaneComposerContext
  it('默认那一行先写用户认得的名字，id 标明「仅供工具参数」；索引每个模型带显示名；规则写明只说显示名', () => {
    const text = formatLaneModelIndex(named, { text_to_image: { vendor: 'fixture', modelId: 'image-1' } })
    expect(text).toContain('图片默认（文生图）：Image One (display)（image-1@fixture——仅供工具参数）')
    expect(text).toContain('image-1@fixture: standard*（显示名：Image One (display)）')
    expect(text).toContain('原样抄「: 」前的完整名字')
    expect(text).toContain('只说它的显示名')
    expect(text).toContain('不要念括号里的完整名字')
  })
  it('渲染层没给名字：退回目录 label，再退回 modelId——绝不编一个名字', () => {
    const noName = { ...context, availableModels: [{ ...context.availableModels![0], label: '目录名' }] } as unknown as LaneComposerContext
    expect(formatLaneModelIndex(noName, { text_to_image: { vendor: 'fixture', modelId: 'image-1' } })).toContain('图片默认（文生图）：目录名（image-1@fixture')
    expect(formatLaneModelIndex(context, { text_to_image: { vendor: 'fixture', modelId: 'ghost' } })).toContain('图片默认（文生图）：ghost（ghost@fixture')
  })
})

describe('用户声明的默认模型：模型看得到，且说的是同一个模型', () => {
  const declared = { text_to_image: { vendor: 'fixture', modelId: 'image-1' }, image_to_video: { vendor: 'fixture', modelId: 'video-9' } } as const

  it('索引里有「图片默认 / 视频默认」，并带着「没点名用默认、点名听用户、换了要先说」三条规则', () => {
    const text = formatLaneModelIndex(context, declared)
    expect(text).toContain('图片默认（文生图）：image-1（image-1@fixture')
    expect(text).toContain('视频默认（图生视频）：video-9（video-9@fixture')
    expect(text).toContain('用户没点名模型时')
    expect(text).toContain('以用户点名的为准')
    expect(text).toContain('先在回话里说清为什么换')
    expect(text).toContain('图片默认（改图 / 带参考图）：没有能用的已保存默认')
    expect(text).toContain('视频默认（文生视频）：没有能用的已保存默认')
  })

  it('自动选：四种任务都明确缺省，要求 Agent 从目录点名并回话报显示名', () => {
    const text = formatLaneModelIndex(context, {})
    expect(text.match(/没有能用的已保存默认/g)).toHaveLength(4)
    expect(text).toContain('「自动选」')
    expect(text).not.toMatch(/不填 model|在 model 里/)
    expect(text).toContain('从可用目录里挑')
    expect(text).toContain('在回话里用显示名告诉用户挑了谁')
    expect(text).toContain('以用户点名的为准')
  })

  it('新装的人视频走「自动」：说清怎么挑、没点名就别写；不给完整名字，照抄了就绕过这条规则', () => {
    const fresh = {
      ...context, availableModels: [
        { vendor: 'apimart', modelId: 'sd-2', kind: 'video', displayName: 'Seedance 2.0', defaultModeId: 't2v', modes: [{ modeId: 't2v', params: [] }], variants: [{ id: 'mini', label: 'Mini' }] },
        { vendor: 'apimart', modelId: 'sd-25', kind: 'video', displayName: 'Seedance 2.5', defaultModeId: 't2v', modes: [{ modeId: 't2v', params: [] }] },
      ],
    } as unknown as LaneComposerContext
    const short = { vendor: 'apimart', modelId: 'sd-2', variantId: 'mini' }
    const text = formatLaneModelIndex(fresh, { text_to_video: { vendor: 'apimart', modelId: 'sd-2', starter: { resolution: '720p', short, long: { vendor: 'apimart', modelId: 'sd-25' } } } })
    const line = text.split('\n').find((item) => item.includes('视频默认（文生视频）'))!
    for (const said of ['15 秒', 'Seedance 2.0 Mini', 'Seedance 2.5', '720p']) expect(line).toContain(said)
    expect(line).not.toContain('sd-2@apimart')
    expect(line).not.toContain('没有能用的已保存默认')
  })

  it('未读取默认：目录增量和历史索引不能把未知说成自动选', () => {
    expect(formatLaneModelIndex(context)).not.toContain('没有能用的已保存默认')
    const changed = { ...context, availableModels: [{ ...context.availableModels![0], displayName: 'Updated' }] }
    expect(formatLaneModelDelta(changed, context)).not.toContain('没有能用的已保存默认')
    expect(formatLaneModelIndex({ availableModels: [] } as unknown as LaneComposerContext)).toBe('')
  })
})

describe('索引、默认段、变化段印的都是完整名字（2026-11-15 单一名字）', () => {
  const twoVendors = { ...context, availableModels: [
    { ...context.availableModels![0] },
    { ...context.availableModels![0], vendor: 'other' },
  ] } as unknown as LaneComposerContext
  it('同一个模型 id 两家都有：索引里是两个不同的完整名字，没有只印半个名字的行', () => {
    const text = formatLaneModelIndex(twoVendors)
    expect(text).toContain('image-1@fixture: standard*')
    expect(text).toContain('image-1@other: standard*')
    expect(text).not.toMatch(/^image-1:/m)
    expect(text).toContain('text text-1@fixture（当前对话）')
    expect(text).not.toContain('text fixture/text-1')
  })
  it('变化段的新增 / 失效同样用完整名字；过时的「先请求工具组」那句已删', () => {
    const removed = formatLaneModelDelta({ ...context, availableModels: [] } as unknown as LaneComposerContext, context)
    expect(removed).toContain('失效 image image-1@fixture')
    expect(formatLaneModelIndex(context)).not.toContain('nomi_request_tools')
  })

  it('照着索引抄「: 」前的完整名字回环 resolveModelHandle 100% 命中原厂商与 modelId（即使显示名含中英文冒号、括号、斜杠或换行）', () => {
    const tricky = [
      { ...context.availableModels![0], vendor: 'vendor-a', modelId: 'same-id', displayName: '夜景：电影感 (v2)' },
      { ...context.availableModels![0], vendor: 'vendor-b', modelId: 'same-id', displayName: 'Pro: Studio/Alt\nNext' },
      { ...context.availableModels![0], vendor: 'vendor-c', modelId: 'org/model-x', displayName: '含斜杠: 名称：测试' },
    ]
    const text = formatLaneModelIndex({ ...context, availableModels: tricky } as unknown as LaneComposerContext)
    const modelLines = text.split('\n').filter((line) => line.includes('@') && line.includes(': ') && !line.startsWith('text ') && !line.includes('（仅供工具参数）'))
    expect(modelLines).toHaveLength(tricky.length)
    for (const line of modelLines) {
      const copied = line.slice(0, line.indexOf(': '))
      const looked = resolveModelHandle(tricky, copied)
      expect(looked.ok, `${copied} from "${line}"`).toBe(true)
      if (looked.ok) {
        expect(looked.via).toBe('handle')
        expect(tricky.some((row) => row.vendor === looked.row.vendor && row.modelId === looked.row.modelId)).toBe(true)
      }
      expect(copied).not.toContain('显示名')
      expect(copied).not.toContain('\n')
    }
  })
})

describe('画布上选中的图', () => {
  const url = (project: string, file: string) => `nomi-local://asset/${project}/${file}`
  const nodes = () => [
    { id: 'n1', result: { id: 'r1', url: url('p1', 'assets/tube.png') } },
    { id: 'n2', result: { id: 'r2', url: url('other', 'assets/far.png') } },
    { id: 'n3', result: { id: 'r3', url: url('p1', 'assets/take.mp4') } },
    { id: 'n4', result: { id: 'r4', url: url('p1', 'assets/unselected.png') } },
  ]

  it('只给选中的、本项目里的图片路径', () => {
    const text = formatSelectedPicturePaths({ target: { kind: 'canvas', nodeIds: ['n1', 'n2', 'n3'] } } as never, 'p1', nodes)
    expect(text).toContain('n1: assets/tube.png')
    expect(text).not.toMatch(/far\.png|take\.mp4|unselected|nomi-local/)
  })

  it('没选中东西就不读画布', () => {
    const read = vi.fn(nodes)
    expect(formatSelectedPicturePaths({ target: { kind: 'canvas', nodeIds: [] } } as never, 'p1', read)).toBe('')
    expect(read).not.toHaveBeenCalled()
  })
})
