// 老项目里的节点用着 2026-12-05 下架的 APIMart 模型：升级后打开会怎样（夹具由 0.24.1 自己的 store 写出，
// tests/fixtures/old-user-data/canvas/v0.24.1-retired-model-nodes/，重生成：generators/zzRetiredModelNodesGen.ts.txt）。
// 这里钉住不可见的那半：节点身份原样保留（不被静默改成后继、不被清空）、下架表说得出换成谁、执行时归「已下线」档。
// 看得见的那半（节点模型格「已下线」小标、失败卡「换成 X」）等拍板稿过了再接，见 docs/plan/2026-12-05-retire-old-models.md。
import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { RETIRED_MODELS, retiredModelFor } from '../../../../electron/shared/modelRetirement'
import { applyBuiltinSeeds } from '../../../../electron/catalog/seedBuiltins'
import type { CatalogState } from '../../../../electron/catalog/types'
import { classifyGenerationError } from '../../observability/classifyError'
import { normalizeStoreSnapshot } from './canvasSnapshotNormalizer'
import { useGenerationCanvasStore } from './generationCanvasStore'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

const DIR = new URL('../../../../tests/fixtures/old-user-data/canvas/v0.24.1-retired-model-nodes/', import.meta.url)
const canvas = JSON.parse(fs.readFileSync(new URL('canvas.json', DIR), 'utf8')) as { nodes: GenerationCanvasNode[]; edges: unknown[]; groups: unknown[] }
const manifest = JSON.parse(fs.readFileSync(new URL('manifest.json', DIR), 'utf8')) as { nodes: Array<{ nodeId: string; vendorKey: string; modelKey: string; kind: string }> }
const fresh = applyBuiltinSeeds({ version: 1, vendors: [], models: [], mappings: [] } as unknown as CatalogState, '2026-12-05T00:00:00.000Z').state

describe('0.24.1 老项目：节点用着下架模型', () => {
  it('夹具里每个节点选的都是下架表里的行（夹具没过期）', () => {
    expect(manifest.nodes.length).toBeGreaterThan(0)
    for (const pick of manifest.nodes) expect(retiredModelFor(pick.vendorKey, pick.modelKey), pick.modelKey).toBeDefined()
  })

  it('真实打开项目后节点身份原样保留：不清空、不被静默改成后继', () => {
    const store = useGenerationCanvasStore.getState()
    store.restoreSnapshot(structuredClone(canvas) as never, 'retired-model-nodes-fixture')
    const opened = useGenerationCanvasStore.getState().nodes
    const normalized = normalizeStoreSnapshot(structuredClone(canvas) as never).nodes as GenerationCanvasNode[]
    for (const pick of manifest.nodes) {
      for (const nodes of [opened, normalized]) {
        const meta = (nodes.find((node) => node.id === pick.nodeId)?.meta ?? {}) as Record<string, unknown>
        expect(meta.modelKey, pick.nodeId).toBe(pick.modelKey)
        expect(meta.modelVendor, pick.nodeId).toBe(pick.vendorKey)
      }
    }
  })

  it('下架表说得出换成谁：后继是现役、同类、新装机目录里在的行', () => {
    for (const pick of manifest.nodes) {
      const retired = retiredModelFor(pick.vendorKey, pick.modelKey)!
      expect(retired.successor, pick.modelKey).toBeDefined()
      const successor = fresh.models.find((m) => m.vendorKey === retired.successor!.vendorKey && m.modelKey === retired.successor!.modelKey)
      expect(successor?.kind, pick.modelKey).toBe(pick.kind)
      expect(fresh.models.some((m) => m.vendorKey === pick.vendorKey && m.modelKey === pick.modelKey), pick.modelKey).toBe(false)
    }
  })

  it('再生成：执行侧那句「Model is retired」归「已下线」档（不是「模型未配置」）', () => {
    for (const pick of manifest.nodes) {
      expect(classifyGenerationError(`Model is retired: ${pick.modelKey}`).kind, pick.modelKey).toBe('model-retired')
    }
  })

  it('反例：没下架的现役行不会被认成下架', () => {
    expect(RETIRED_MODELS.some((row) => row.modelKey === 'gemini-3.1-flash-image-preview')).toBe(false)
  })
})
