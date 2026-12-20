import type { DesktopAssetFoldersState } from '../desktop/bridge'
import type { DesktopOnboardingBridge } from '../desktop/onboardingBridgeTypes'
import type { LaneBridge } from '../workbench/ai/lane/laneClient'
import type { ModelCatalogModelDto, ModelCatalogSnapshotDto } from '../workbench/api/modelCatalogApi'
import type { Sample } from './sample'
import type { BlockedAction } from './tour'

const date = '2026-12-07T12:00:00Z'
const dates = { createdAt: date, updatedAt: date }
const unsubscribe = () => () => undefined

function catalog({ words, plan }: Sample): ModelCatalogSnapshotDto {
  function model(kind: ModelCatalogModelDto['kind'], key: string, labelZh: string, archetypeId?: string): ModelCatalogModelDto {
    return {
      ...dates, kind, modelKey: key, modelAlias: key, vendorKey: 'apimart', labelZh,
      meta: archetypeId ? { archetypeId } : {}, published: true, enabled: true, availability: { usable: true },
      publishedModes: kind === 'video' ? ['text_to_video', 'image_to_video']
        : kind === 'image' ? ['text_to_image', 'image_edit'] : ['chat'],
    }
  }
  const models = [
    model('video', plan.shots[0].modelKey!, words.kling, 'kling-3.0'),
    model('video', plan.shots[2].modelKey!, 'Seedance 2.5', 'seedance-2.5-apimart'),
    model('image', plan.shots[1].modelKey!, 'Nano Banana Pro', 'gemini-image-3-pro'),
    model('image', 'gpt-image-2', 'GPT Image 2', 'gpt-image-2'),
    model('text', 'demo-replay', words.replay),
  ]
  return {
    revision: 1, models, mappings: [],
    vendors: [{ ...dates, key: 'apimart', name: 'APIMart', authType: 'none', enabled: true }],
    health: {
      ok: true, issues: [],
      counts: { vendors: 1, enabledVendors: 1, models: models.length, enabledModels: models.length,
        mappings: 0, enabledMappings: 0, enabledApiKeys: 0 },
      byKind: [...new Set(models.map(row => row.kind))].map(kind => ({
        kind, enabledModels: models.filter(row => row.kind === kind).length, executableModels: 0,
      })),
    },
  }
}

// An allowlist of reads. Never inherit or forward to a host bridge.
export function createDemoBridge(
  sample: Sample,
  agentLane: LaneBridge,
  vendorPricePreview: DesktopOnboardingBridge['vendorPricePreview'],
  onBlocked: (action: BlockedAction, nodeId?: string) => void,
) {
  const { projectId, assets, words, plan } = sample
  const snapshot = catalog(sample)
  let folders = structuredClone(sample.folders)
  const block = (action: BlockedAction, nodeId?: string) => {
    onBlocked(action, nodeId)
    return { ok: false, reason: 'demo-blocked' } as const
  }
  const desktop = Object.freeze({
    agentLane,
    projects: { listAsync: async () => [{ id: projectId, name: words.title }] },
    modelCatalog: {
      snapshot: async () => structuredClone(snapshot),
      listVendors: async () => structuredClone(snapshot.vendors),
      listModels: async (filter?: { kind?: string; vendorKey?: string; enabled?: boolean }) =>
        structuredClone(snapshot.models.filter(row =>
          (!filter?.kind || filter.kind === row.kind) && (!filter?.vendorKey || filter.vendorKey === row.vendorKey)
          && filter?.enabled !== false)),
      listMappings: async () => [],
      health: async () => structuredClone(snapshot.health),
    },
    onboarding: { vendorPricePreview },
    assets: {
      list: async ({ projectId: id }: { projectId: string }) => ({
        items: id === projectId ? structuredClone(assets) : [], cursor: null,
      }),
      foldersGet: async () => ({ ok: true, state: structuredClone(folders) }),
      foldersSave: async ({ state }: { state: DesktopAssetFoldersState }) => {
        folders = structuredClone(state)
        return { ok: true, state: structuredClone(folders) }
      },
      onUpdated: unsubscribe, onLocalizationStarted: unsubscribe,
    },
    skill: {
      list: async () => [{
        directoryName: 'storyboard', name: 'storyboard', label: words.skill, description: words.skillDescription,
        author: 'Nomi', stageLabels: [words.plan], isPlaybook: true, neededProviders: [], manifestError: null,
        origin: 'builtin', packageVersion: '1.0.0', contentHash: 'demo-storyboard', cover: assets[3].data.url,
      }],
    },
    promptLibrary: {
      list: async () => ({ ok: true, prompts: plan.shots.map((shot, i) => ({
        id: shot.shotId, title: words.shots[i], prompt: shot.prompt, mediaUrl: assets[3 + i].data.url,
        mediaType: 'image', promptType: shot.shotKind, tags: [words.title], origin: 'public',
        source: words.title, sourceId: shot.shotId, sourceUrl: '',
      })) }),
      userList: async () => ({ ok: true, prompts: [] }),
      textBrain: async () => ({ ok: true, brain: null, status: 'missing' }),
    },
    settings: {
      canvasMenuPreference: { get: async () => null, set: async () => block('settings') },
      generationModelDefaults: { get: async () => null, set: async () => block('settings') },
    },
  })
  return { desktop, block }
}
