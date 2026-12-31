import { buildWorld } from './_world.mjs'

export const visionModel = 'Vision Fixture'

// 没有读图模型时主操作是「连接模型」。这三条走查只选模型或核对入口，不启动拆解。
export function buildShotTableVisionWorld() {
  return buildWorld({
    projects: [],
    catalog: {
      vendors: [{ key: 'vision-fixture', name: 'Local Fixture', enabled: true, authType: 'none', providerKind: 'openai-compatible', baseUrlHint: 'http://127.0.0.1:1' }],
      models: [{ vendorKey: 'vision-fixture', modelKey: 'vision-fixture', label: visionModel, labelZh: visionModel, labelEn: visionModel, kind: 'text', enabled: true, meta: { supportsImageInput: true }, selectable: true }],
    },
  })
}
