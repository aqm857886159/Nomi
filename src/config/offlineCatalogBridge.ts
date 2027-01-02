// 离线只读模型目录桥：不接主进程、不联网时，给生产组件一份能用的模型目录（设计实验室与官网活演示共用）。
// 原来住在设计实验室（nodeComposerBarLabKit），官网演示是生产代码、不许 import 实验室，所以搬到这里，实验室从这里取。
import { toCatalogModelOptions } from './modelOptionMappers'
import { seedGenerationRecommendationsForTests, seedModelCatalogForTests } from './modelCatalogCache'
import { buildGenerationRecommendations, type GenerationRecommendationRow } from '../../electron/catalog/generationRecommendationPolicy'
import type { GenerationRecommendationSnapshot } from '../../electron/shared/contracts/generationRecommendationContract'
import type { StarterVideoResolution } from '../../electron/shared/contracts/generationModelDefaultsContract'
import type { ModelCatalogModelDto, ModelCatalogVendorDto } from '../workbench/api/modelCatalogApi'

// 两个真实存在的档案模型。modelKey 必须是档案认得的串，否则 resolveModelArchetype 落空、
// 参数控件退回「flat catalog 解析」——那时屏幕上就没有比例/时长了，而它正是这一屏的主角。
const CATALOG_MODELS = [
  {
    modelKey: 'seedance-2',
    // 别删 alias：现役 useNodeModelAutoSelect 会把节点 meta 的 modelKey 改写成**档案要的请求别名**
    // （seedance-2 → bytedance/seedance-2）。目录行不带这个别名，回头就认不出自己刚选的那个模型，
    // 参数 chip 退化成「选择模型」——真机目录带 alias，夹具也必须带，否则这一格是假的。
    modelAlias: 'bytedance/seedance-2',
    vendorKey: 'apimart',
    labelZh: 'Seedance 2',
    kind: 'video',
    // 生产的内置目录行都带档案 id（模型菜单的品牌图标和能力描述靠它）。
    meta: { archetypeId: 'seedance-2' },
    enabled: true,
    published: true,
    publishedModes: ['text_to_video', 'image_to_video'],
    createdAt: '2026-09-10',
    updatedAt: '2026-09-10',
  },
  {
    modelKey: 'gpt-image-2',
    vendorKey: 'apimart',
    labelZh: 'GPT Image 2',
    kind: 'image',
    meta: { archetypeId: 'gpt-image-2' },
    enabled: true,
    published: true,
    publishedModes: ['text_to_image', 'image_edit'],
    createdAt: '2026-09-10',
    updatedAt: '2026-09-10',
  },
]

const CATALOG_VENDORS = [
  {
    key: 'apimart',
    name: 'APIMart',
    enabled: true,
    hasApiKey: true,
    authType: 'bearer',
    createdAt: '2026-09-10',
    updatedAt: '2026-09-10',
  },
]

/**
 * 离线目录的推荐快照——真机渲染层从主进程目录快照里拿，离线面用同一个签发函数现算。
 * 没有推荐，没选模型的镜头和卡会画成「选择模型」，看着像是有意的改动，所以图片 / 视频有货却推不出来就当场报错。
 */
export function recommendOffline(rows: readonly ModelCatalogModelDto[], starterVideoResolution?: StarterVideoResolution): GenerationRecommendationSnapshot {
  // 离线目录里的每一行都当能用。型号名来源不在这里编：真机由渠道 mapping 推出，离线行没带就按缺省（档案的型号名都认）。
  const recommendations = buildGenerationRecommendations({
    // 目录 DTO 和主进程行只差自定义脚本那几格的写法，推荐不读它。
    rows: rows.map((row) => ({ ...row, publishedModes: row.publishedModes ?? [], availability: { usable: true as const } })) as unknown as GenerationRecommendationRow[],
    mappings: [], defaults: { schemaVersion: 2, byKind: {}, ...(starterVideoResolution ? { starterVideoResolution } : {}) },
  })
  for (const [kind, task] of [['image', 'text_to_image'], ['video', 'text_to_video']] as const) {
    if (rows.some((row) => row.kind === kind) && recommendations[task].short.length === 0) {
      throw new Error(`离线目录有${kind}模型却推不出推荐（${task}）`)
    }
  }
  return recommendations
}

/** 只种推荐、不种清单和渠道 mapping（离线面手里没有 mapping，也不替它编）。 */
export function seedOfflineRecommendations(rows: readonly ModelCatalogModelDto[], starterVideoResolution?: StarterVideoResolution): void {
  seedGenerationRecommendationsForTests(recommendOffline(rows, starterVideoResolution))
}

export function installCatalogBridge(): void {
  // 现役取数链只认缓存：只装桥，目录会在缓存没命中的那一帧退回「没有可用模型」（实验室的老基线就是这样烂的）。
  // 种缓存只替掉最外面那一次取数，认档案 / 算参数 / 渲染仍是现役代码。
  // 冷启动读失败隔离测试（window.__catalogFail === true）必须跳过预热缓存，让首屏挂载真实打到抛错的目录桥。
  const skipWarmSeed = (window as unknown as { __catalogFail?: boolean }).__catalogFail === true
  if (!skipWarmSeed) {
    const rows = CATALOG_MODELS as unknown as ModelCatalogModelDto[]
    const videoOptions = toCatalogModelOptions(rows.filter((model) => model.kind === 'video'))
    const imageOptions = toCatalogModelOptions(rows.filter((model) => model.kind === 'image'))
    // 先种推荐，下拉清单照旧另种。
    seedOfflineRecommendations(rows)
    seedModelCatalogForTests(
      { ok: true, counts: { vendors: 1, enabledVendors: 1, models: rows.length, enabledModels: rows.length, mappings: 0, enabledMappings: 0, enabledApiKeys: 1 }, byKind: [], issues: [] },
      [
        { kind: 'video', requiredMode: 'text_to_video', options: videoOptions },
        { kind: 'video', requiredMode: 'image_to_video', options: videoOptions },
        { kind: 'image', requiredMode: 'text_to_image', options: imageOptions },
        { kind: 'image', requiredMode: 'image_edit', options: imageOptions },
      ],
    )
  }
  ;(window as unknown as { nomiDesktop: unknown }).nomiDesktop = {
    modelCatalog: {
      listVendors: () => CATALOG_VENDORS,
      listModels: (params?: { kind?: string }) =>
        CATALOG_MODELS.filter((model) => !params?.kind || model.kind === params.kind),
      health: () => ({
        ok: true,
        counts: { vendors: 1, enabledVendors: 1, models: CATALOG_MODELS.length, enabledModels: CATALOG_MODELS.length, mappings: 0, enabledMappings: 0, enabledApiKeys: 1 },
        byKind: [],
        issues: [],
      }),
    },
  }
}

