/**
 * 参考行的槽结构问同一个主人（nodeReferenceArm，只看节点 meta）——不按底栏选中的目录项再解析一遍档案。
 *
 * 反例（改前真的会出）：节点 meta 记着档案模型（GPT Image 2 · APIMart），但目录里此刻没有这一行（供应商还没连上 /
 * 目录还在加载）。参考行若按目录项解析档案 → 没档案 → 不是通用臂也没有方式 → 一个列表格都没有；而落格（meta）认得档案、
 * 把四张都算「在用」→ unused 也是空的。结果：四张参考图既不显示、也不算「未用到」，在生成框里凭空消失。
 * 发送侧按 meta 认档案（catalogTaskResolve.resolveTaskArchetype），所以参考行也按 meta 摆：四张都在格子里。
 *
 * 判据让「什么都不做」「全部拦下」都过不了：参考行必须挂出来（不挂 = 什么都不做），四张必须全在格子里而不是全淡显。
 */
import React, { type JSX } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createReactTestRenderer } from '../../ai/v4/testReactRenderer'

type ReferenceProps = {
  slots: Array<{ key: string; kind: string }>
  valuesByKey: Record<string, unknown>
  unusedUrls?: string[]
  addEntry?: { accept: string[] }
  tail?: React.ReactNode
}

const probe = vi.hoisted(() => ({ reference: null as unknown as ReferenceProps | null }))

vi.mock('../../common/useNomiRichTextEditor', () => ({ useNomiTiptapEditor: () => null }))
const translation = vi.hoisted(() => ({ t: (key: string) => key, i18n: { language: 'zh-CN', resolvedLanguage: 'zh-CN' } }))
vi.mock('react-i18next', async () => ({
  ...(await vi.importActual<typeof import('react-i18next')>('react-i18next')),
  useTranslation: () => translation,
}))
vi.mock('../reactFlow/canvasViewportScale', () => ({ useCanvasLiveZoom: () => 1 }))
vi.mock('./InlineParameterBar', () => ({ default: () => null }))
vi.mock('../../assets/AssetReference', () => ({ default: (props: ReferenceProps) => { probe.reference = props; return null } }))
vi.mock('./NodeEffectRecommendations', () => ({ NodeEffectRecommendations: () => null }))
vi.mock('../../../design/tooltip', () => {
  const pass = ({ children }: { children?: unknown }) => children ?? null
  return { Tooltip: pass, TooltipContent: () => null, TooltipProvider: pass, TooltipTrigger: pass }
})

import NodeGenerationComposer from './NodeGenerationComposer'
import { composerWindow, type BridgeAnswers } from './composerBridgeTestUtils'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { selectCanvasNodeById } from '../store/canvasNodeGenerationIndex'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { notifyModelOptionsRefresh } from '../../../config/modelCatalogCache'
import { resetGenerationModelDefaultsForTest } from '../model/generationModelDefaults'
import { nodeReferenceArm } from '../runner/nodeReferenceLayout'

const HEALTH = { ok: true, counts: { vendors: 0, enabledVendors: 0, models: 0, enabledModels: 0, mappings: 0, enabledMappings: 0, enabledApiKeys: 0 }, byKind: [], issues: [] }
/** 供应商没连上：目录里一行都没有。 */
const ANSWERS: BridgeAnswers = {
  'modelCatalog.listVendors': () => [],
  'modelCatalog.listModels': () => [],
  'modelCatalog.health': () => HEALTH,
}

const URLS = ['https://example.test/r1.png', 'https://example.test/r2.png', 'https://example.test/r3.png', 'https://example.test/r4.png']
const node: GenerationCanvasNode = {
  id: 'shot',
  kind: 'image',
  title: 'shot',
  position: { x: 0, y: 0 },
  prompt: '雨夜街口',
  meta: { modelKey: 'gpt-image-2', modelVendor: 'apimart', vendor: 'apimart', referenceImageUrls: [...URLS] },
}

function Host({ nodeId }: { nodeId: string }): JSX.Element | null {
  const current = useGenerationCanvasStore((state) => selectCanvasNodeById(state, nodeId))
  if (!current) return null
  return <NodeGenerationComposer node={current} visualSize={{ width: 340, height: 192 }} onFeedback={() => undefined} />
}

async function settle(renderer: ReturnType<typeof createReactTestRenderer>): Promise<void> {
  for (let round = 0; round < 8; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    renderer.flushPassiveEffects()
  }
}

/** 行尾这句话里的字（t 回的是键名，所以拿到的是词典键）。 */
function textOf(value: React.ReactNode): string {
  if (value === null || value === undefined || typeof value === 'boolean') return ''
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (Array.isArray(value)) return value.map(textOf).join('')
  if (React.isValidElement(value)) return textOf((value.props as { children?: React.ReactNode }).children)
  return ''
}

function listedUrls(values: Record<string, unknown>): string[] {
  return Object.values(values).flatMap((value) => {
    if (typeof value === 'string') return [value]
    if (Array.isArray(value)) return value.map((item) => (typeof item === 'string' ? item : (item as { url?: string })?.url ?? '')).filter(Boolean)
    return []
  })
}

describe('参考行的槽结构问唯一主人（按 meta），目录里没有这一行时也不丢图', () => {
  let renderer: ReturnType<typeof createReactTestRenderer>

  beforeEach(() => {
    probe.reference = null
    vi.stubGlobal('window', composerWindow(ANSWERS))
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false)
    notifyModelOptionsRefresh('all')
    resetGenerationModelDefaultsForTest()
    renderer = createReactTestRenderer()
  })

  afterEach(() => {
    renderer.close()
    vi.unstubAllGlobals()
  })

  async function open(target: GenerationCanvasNode): Promise<ReferenceProps | null> {
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [target], edges: [], groups: [], selectedNodeIds: [target.id] })
    renderer.render(<Host nodeId={target.id} />)
    await settle(renderer)
    return probe.reference
  }

  // 设计卡 ★9 反例 4、5 的组件层：没连模型（通用臂）时四张正常亮度、「+」在。
  it('没选模型：四张都在格子里、没有「未用到」，「+」在且收图', async () => {
    const pending = { ...node, meta: { referenceImageUrls: [...URLS] } }
    expect(nodeReferenceArm(pending.meta).kind, '夹具前提：没选模型 = 通用臂').toBe('generic')
    const reference = await open(pending)
    expect(reference, '参考行挂出来了').not.toBeNull()
    expect(listedUrls(reference!.valuesByKey)).toEqual(URLS)
    expect(reference!.unusedUrls ?? []).toEqual([])
    expect(reference!.addEntry?.accept ?? []).toContain('image')
  })

  // 对拍的显示那一半（协调 12-15）：ComfyUI 没声明参考槽 → 四张全淡显、行尾「这个工作流用不上」；
  // 发出去的那一半（请求体里 0 张）在 referenceSentWithinInUse.property.test.ts 的 ComfyUI 格。
  it('ComfyUI 没声明参考槽：参考行挂出来，四张全「未用到」，行尾是「这个工作流用不上」', async () => {
    const comfy = { ...node, meta: { modelKey: 'comfyui-txt2img', modelVendor: 'comfyui-local', vendor: 'comfyui-local', referenceImageUrls: [...URLS] } }
    expect(nodeReferenceArm(comfy.meta).kind, '夹具前提：ComfyUI = 只认声明槽').toBe('declared-only')
    const reference = await open(comfy)
    expect(reference, '参考行挂出来了').not.toBeNull()
    expect(listedUrls(reference!.valuesByKey)).toEqual([])
    expect(reference!.unusedUrls ?? []).toEqual(URLS)
    expect(textOf(reference!.tail)).toContain('assetLibrary.refRow.workflowUnusedNote')
  })

  it('meta 认得档案、目录里没有：四张都在格子里（在用），不是既不显示也不算未用到', async () => {
    expect(nodeReferenceArm(node.meta).kind, '夹具前提：节点 meta 认得档案').toBe('archetype')
    const reference = await open(node)
    expect(reference, '参考行挂出来了').not.toBeNull()
    expect(listedUrls(reference!.valuesByKey).sort()).toEqual([...URLS].sort())
    expect(reference!.unusedUrls ?? []).toEqual([])
  })
})
