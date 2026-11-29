import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { builtinVendorSeed } from '../../../electron/catalog/builtinVendorSeeds'
import { applyBuiltinSeeds, builtinCatalogModelKeys } from '../../../electron/catalog/seedBuiltins'
import type { CatalogState } from '../../../electron/catalog/types'
import { readTaskResponse } from '../../../electron/tasks/taskResultReading'
import { loadFixture, openProject } from '../../../tests/fixtures/old-user-data/canvas/canvasModeOldUser.testkit'
import { buildTaskCenterView, summarizeTaskCenterGeneration } from './taskCenterEntries'

describe('老用户真实存盘升级路径（v0.24.0 目录 + v0.24.1 画布项目）', () => {
  it('v0.24.1 真实画布存盘打开后：旧 runs[] 平滑投影进任务中心，缺积分回执的老记录绝不伪造 0 积分', () => {
    const { canvas } = loadFixture()
    const opened = openProject(canvas)
    const view = buildTaskCenterView({
      projectId: 'legacy-project',
      entries: [],
      batches: {},
      nodes: opened.nodes,
      fallbackTitle: 'Shot',
      now: Date.now(),
    })
    const fastSummary = summarizeTaskCenterGeneration({
      projectId: 'legacy-project',
      entries: [],
      batches: {},
      nodes: opened.nodes,
    })

    const legacyRunCount = opened.nodes.reduce(
      (sum, node) => sum + (node.runs?.filter((r) => r.status !== 'cancelled').length ?? 0),
      0,
    )
    const legacyShotCount = opened.nodes.filter((node) => (node.runs?.filter((r) => r.status !== 'cancelled').length ?? 0) > 0).length
    expect(view.rows.length).toBe(legacyShotCount)
    expect(view.rows.reduce((sum, row) => sum + (row.attemptCount ?? 1), 0)).toBe(legacyRunCount)
    expect(fastSummary).toEqual(view.summary)
    // 老数据无 settledCredits 回执时保持 undefined，绝不凭空编造 0 积分或今日账单
    expect(view.rows.every((row) => row.settledCredits === undefined)).toBe(true)
    expect(view.todayLedger.hasReceipts).toBe(false)
  })

  it('v0.24.0 / v0.24.1 真实 model-catalog.json 升级后：全部内置 APIMart 映射自愈补齐两字母 language 与原生遥测字段，用户自建卡保持原样且仍兼容提取原生遥测', () => {
    const curatedKeys = builtinCatalogModelKeys('apimart')
    expect(builtinVendorSeed('apimart')?.publicPricing?.authenticatedModelPath).toBe('/v1/pricing/model')

    for (const relPath of [
      'tests/fixtures/old-user-data/builtin-connection/v0.24.0-builtin-card/model-catalog.json',
      'tests/fixtures/old-user-data/curated/v0.24.1-apimart/model-catalog.json',
    ]) {
      const legacyCatalog = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8')) as CatalogState
      const upgraded = applyBuiltinSeeds(legacyCatalog, '2026-11-28T00:00:00Z').state

      const curatedApimartQueries = upgraded.mappings.filter(
        (mapping) =>
          mapping.vendorKey === 'apimart'
          && Boolean(mapping.modelKey && curatedKeys.has(mapping.modelKey))
          && ['text_to_image', 'image_edit', 'text_to_video', 'image_to_video'].includes(mapping.taskKind)
          && mapping.query?.path === '/v1/tasks/{{providerMeta.task_id}}',
      )
      expect(curatedApimartQueries.length).toBeGreaterThanOrEqual(50)
      for (const mapping of curatedApimartQueries) {
        expect(mapping.query?.query).toMatchObject({ language: '{{uiLanguage}}' })
        expect(mapping.query?.response_mapping).toMatchObject({
          progress: 'data.progress',
          credits_cost: 'data.credits_cost',
          cost_usd: 'data.cost',
          actual_time: 'data.actual_time',
          estimated_time: 'data.estimated_time',
        })
      }
    }

    // v0.24.0-builtin-card 里的用户自建模型（muse-video-x）不被内置种子覆盖，且通过标准 data.* 兜底仍能读出进度与结算积分
    const cardCatalog = JSON.parse(
      fs.readFileSync(
        path.resolve(process.cwd(), 'tests/fixtures/old-user-data/builtin-connection/v0.24.0-builtin-card/model-catalog.json'),
        'utf8',
      ),
    ) as CatalogState
    const cardUpgraded = applyBuiltinSeeds(cardCatalog, '2026-11-28T00:00:00Z').state
    const customMapping = cardUpgraded.mappings.find((m) => m.vendorKey === 'apimart' && m.modelKey === 'muse-video-x')
    expect(customMapping).toBeDefined()
    const parsed = readTaskResponse({
      response: {
        code: 200,
        data: {
          id: 'task_custom_1',
          status: 'completed',
          progress: 100,
          credits_cost: 2.5,
          cost: 0.25,
          result: { videos: [{ url: ['https://cdn.apimart.ai/custom.mp4'], expires_at: 1_900_000_000 }] },
        },
      },
      responseMapping: customMapping?.query?.response_mapping ?? null,
      statusMapping: customMapping?.statusMapping,
      wantedKind: 'video',
    })
    expect(parsed.progressPercent).toBe(100)
    expect(parsed.settledCredits).toBe(2.5)
    expect(parsed.settledUsd).toBe(0.25)
    expect(parsed.remoteExpiresAt).toBe(1_900_000_000 * 1000)
  })
})
