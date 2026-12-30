import { seedModelCatalogForTests } from '../../../../config/modelCatalogCache'

// 只播种渲染目录的真实读口。是否确认空、读取失败或沿用旧行由目录自己判断。
export function seedShotTableCatalog(connected: boolean, readOnly = false) {
  const n = connected ? 1 : 0
  seedModelCatalogForTests({
    ok: !readOnly,
    readOnly: readOnly ? { reason: 'invalid_schema', detail: 'fixture' } : null,
    counts: { vendors: n, enabledVendors: n, models: n, enabledModels: n, mappings: n, enabledMappings: n, enabledApiKeys: n },
    byKind: [{ kind: 'audio', enabledModels: 0, executableModels: 0 }],
    issues: [],
  }, [
    { kind: 'text', requiredMode: 'chat', options: connected ? [{
      value: 'g', label: 'Gemini 3.5 Flash', vendor: 'apimart', vendorName: 'APIMart', modelKey: 'gemini-3.5-flash',
      pricing: { enabled: true, cost: 0.03, specCosts: [] },
      meta: { supportsImageInput: true, textProtocol: 'google-generative-ai' },
    }] : [] },
    { kind: 'audio', requiredMode: 'transcribe', options: [] },
  ])
}
