// 样张页的模型目录：分镜表那几屏把模型清单当 props 喂给组件，可是「这一镜用谁、哪一家」组件读的是全局目录和推荐快照
// （真机由主进程随目录快照下发）。这里用同一份清单算出那份推荐，两边说的是同一批型号。
import { recommendOffline } from '../../config/offlineCatalogBridge'
import { applyPushedCatalogSnapshot, peekGenerationRecommendations, resetCatalogStoreForTests } from '../../config/modelCatalogCache'
import i18n from '../../i18n'
import type { ModelOption } from '../../config/models'
import type { ModelCatalogModelDto, ModelCatalogVendorDto } from '../../workbench/api/modelCatalogApi'

const PUBLISHED = { image: ['text_to_image', 'image_edit'], video: ['text_to_video', 'image_to_video'] } as const

export function installLabCatalog(options: { image?: readonly ModelOption[]; video?: readonly ModelOption[] }): void {
  const rows = (['image', 'video'] as const).flatMap((kind) => (options[kind] ?? []).map((option) => ({
    modelKey: option.modelKey ?? option.value, vendorKey: option.vendor ?? 'kie', labelZh: option.label, kind, meta: option.meta,
    enabled: true, published: true, publishedModes: PUBLISHED[kind], createdAt: '2026-09-10', updatedAt: '2026-09-10',
  }))) as unknown as ModelCatalogModelDto[]
  const models = rows.map((row) => ({ ...row, availability: { usable: true as const } }))
  const vendors = [...new Set(rows.map((row) => row.vendorKey))].map((key) => ({
    key, name: key, enabled: true, hasApiKey: true, authType: 'bearer', createdAt: '2026-09-10', updatedAt: '2026-09-10',
  })) as unknown as ModelCatalogVendorDto[]
  // 分镜行的默认模型走「读目录里能用的型号」那条路，要一份读全了的快照：整份推进去，和主进程下发的是同一个入口。
  resetCatalogStoreForTests()
  const applied = applyPushedCatalogSnapshot({
    revision: 1, vendors, models, mappings: [], generationRecommendations: recommendOffline(models),
    health: { ok: true, counts: { vendors: vendors.length, enabledVendors: vendors.length, models: rows.length, enabledModels: rows.length, mappings: 0, enabledMappings: 0, enabledApiKeys: 1 }, byKind: [], issues: [] },
  })
  if (applied !== 'applied') throw new Error(`Lab catalog snapshot was not applied: ${applied}`)
}

/** 这几屏的「选择模型」不跟推荐走：没给值的裸下拉（vendor-order、primitives-forms）和对话框的模型钮（另两屏）。 */
const PLACEHOLDER_BY_DESIGN: ReadonlySet<string> = new Set(['vendor-order', 'primitives-forms', 'creation-columns', 'agent-panel-v4'])

/** 一格画出了「选择模型」而目录里没有推荐快照 = 样张缺数据，不是产品长这样：当场报错，别让它锁进快照。 */
export function assertRecommendationsShown(rendered: string, cell: string): void {
  if (PLACEHOLDER_BY_DESIGN.has(cell.split('/')[0]!) || peekGenerationRecommendations() || !rendered.includes(i18n.t('generationCommon.parameters.selectModel'))) return
  throw new Error(`Lab cell ${cell} shows the select-model placeholder with no recommendation snapshot; install installLabCatalog / installCatalogBridge`)
}
