// 离线只读模型目录桥：不接主进程、不联网时，给生产组件一份能用的模型目录（设计实验室与官网活演示共用）。
// 原来住在设计实验室（nodeComposerBarLabKit），官网演示是生产代码、不许 import 实验室，所以搬到这里，实验室从这里取。
import { toCatalogModelOptions } from './modelOptionMappers'
import { seedModelCatalogForTests } from './modelCatalogCache'
import type { ModelCatalogModelDto } from '../workbench/api/modelCatalogApi'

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

export function installCatalogBridge(): void {
  // 现役取数链只认缓存：只装桥，目录会在缓存没命中的那一帧退回「没有可用模型」（实验室的老基线就是这样烂的）。
  // 种缓存只替掉最外面那一次取数，认档案 / 算参数 / 渲染仍是现役代码。
  // 冷启动读失败隔离测试（window.__catalogFail === true）必须跳过预热缓存，让首屏挂载真实打到抛错的目录桥。
  const skipWarmSeed = (window as unknown as { __catalogFail?: boolean }).__catalogFail === true
  if (!skipWarmSeed) {
    const rows = CATALOG_MODELS as unknown as ModelCatalogModelDto[]
    const videoOptions = toCatalogModelOptions(rows.filter((model) => model.kind === 'video'))
    const imageOptions = toCatalogModelOptions(rows.filter((model) => model.kind === 'image'))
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

