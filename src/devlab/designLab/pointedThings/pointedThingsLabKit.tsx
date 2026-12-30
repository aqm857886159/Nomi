// 设计实验室 · 屏「指到的东西」的取景台：整页都是现役组件（顶栏、画布、时间轴、助手、输入框），只有数据是夹具。
// 片子是仓里现成的五镜咖啡广告图（marketing/assets/library）；时间轴由生产的「按分镜排进时间轴」排出来。
// 助手那一头没有模型：点发送只把你那句话放进对话，不会有人答，也不会改任何东西。
import React, { type JSX } from 'react'
import WorkbenchShell from '../../../workbench/WorkbenchShell'
import GenerationCanvas from '../../../workbench/generationCanvas/components/GenerationCanvas'
import { arrangeStoryboardToTimeline } from '../../../workbench/generationCanvas/agent/sendStoryboardToTimeline'
import { useGenerationCanvasStore } from '../../../workbench/generationCanvas/store/generationCanvasStore'
import type { GenerationCanvasNode } from '../../../workbench/generationCanvas/model/generationCanvasTypes'
import { useGenerationViewStore } from '../../../workbench/generation/list/generationViewStore'
import { laneClient } from '../../../workbench/ai/lane/laneClient'
import { setAssistantModelPref } from '../../../workbench/ai/assistantModelPref'
import { useWorkbenchStore } from '../../../workbench/workbenchStore'
import type { StoryboardDesign } from '../../../workbench/workbenchTypes'
import { chooseAgentPlacement } from '../../../ui/app-shell/shell/agentFormStore'
import { TooltipProvider } from '../../../design'
import type { LanePart } from '../../../../electron/shared/agentLane/laneContracts'
import { installPointerCatalog } from '../nodePointer/nodePointerLabKit'
import { LabLocaleGate } from '../labLocaleGate'
import { holdDesignLabReady } from '../labReadyHold'
import { labHostState } from '../v4/agentPanelV4LabHost'

export const POINTED_CELL_WIDTH = 1440
export const POINTED_CELL_HEIGHT = 900

export type LabLocale = 'zh-CN' | 'en'

const files = import.meta.glob('../../../../marketing/assets/library/curated-*-1280.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
const picture = (name: string): string => Object.entries(files).find(([key]) => key.endsWith(`/curated-${name}-1280.webp`))![1]

const DESIGN_ID = 'lab-coffee-design'
const DOCUMENT_ID = 'lab-coffee-doc'
const SHOTS = [
  { id: 'lab-coffee-1', picture: 'sunrise-pour-over-ritual', width: 576, height: 1024, x: 0, y: 0, w: 292, zh: '晨光手冲', en: 'Sunrise pour-over' },
  { id: 'lab-coffee-2', picture: 'espresso-slow-pour', width: 1024, height: 576, x: 332, y: 0, w: 412, zh: '慢慢流下来', en: 'Slow espresso' },
  { id: 'lab-coffee-3', picture: 'desk-coffee-morning-ritual', width: 1024, height: 1024, x: 784, y: 0, w: 519, zh: '桌上那一杯', en: 'Cup on the desk' },
  { id: 'lab-coffee-4', picture: 'burnt-tongue-steady-sip', width: 576, height: 1024, x: 1343, y: 0, w: 292, zh: '第一口', en: 'First sip' },
  { id: 'lab-coffee-5', picture: 'thermal-data-overlay-smart-mug', width: 1024, height: 576, x: 332, y: 290, w: 412, zh: '还是热的', en: 'Still hot' },
] as const

const projectName = (locale: LabLocale): string => (locale === 'en' ? 'Slow morning · 30s ad' : '慢一点 · 咖啡广告 30 秒')

function design(locale: LabLocale): StoryboardDesign {
  const shots = SHOTS.map((shot, index) => ({ shotId: `s${index + 1}`, index: index + 1, shotKind: 'image' as const, durationSec: 3, anchorIds: [], prompt: locale === 'en' ? shot.en : shot.zh }))
  return { id: DESIGN_ID, documentId: DOCUMENT_ID, title: projectName(locale), committed: true, status: 'draft', createdAt: 1, updatedAt: 1, sourceDocumentUpdatedAt: 1, plan: { title: projectName(locale), anchors: [], shots } } as unknown as StoryboardDesign
}

function canvasNodes(locale: LabLocale): GenerationCanvasNode[] {
  return SHOTS.map((shot, index) => {
    const url = picture(shot.picture)
    const result = { id: `${shot.id}-v1`, type: 'image' as const, url, thumbnailUrl: url, createdAt: index + 1 }
    return {
      id: shot.id, kind: 'image', title: locale === 'en' ? shot.en : shot.zh, prompt: '', categoryId: 'shots', status: 'success',
      position: { x: shot.x, y: shot.y }, size: { width: shot.w, height: Math.round(shot.w * shot.height / shot.width) },
      result, history: [result],
      meta: { modelKey: 'gpt-image-2', modelVendor: 'apimart', imageWidth: shot.width, imageHeight: shot.height, storyboardDesignId: DESIGN_ID, shotId: `s${index + 1}` },
    } as unknown as GenerationCanvasNode
  })
}

/** 目录里多两个会说话的模型（一个看不了图、一个看得了），并且选好其中一个：不选就发不出去。只是名字，没有谁会真去叫它们。 */
function chooseAssistantModel(blind: boolean): void {
  const { modelCatalog } = (window as unknown as { nomiDesktop: { modelCatalog: { listModels: (params?: { kind?: string }) => Array<Record<string, unknown>> } } }).nomiDesktop
  const others = modelCatalog.listModels
  const brain = { vendorKey: 'apimart', kind: 'text', enabled: true, published: true, availability: { usable: true } }
  const brains = [
    { ...brain, modelKey: 'deepseek-v4-pro', labelZh: 'DeepSeek V4 Pro', meta: { supportsTools: true }, cannotSeePictures: true },
    { ...brain, modelKey: 'claude-sonnet-5-5', labelZh: 'Claude Sonnet 5.5', meta: { supportsTools: true, supportsImageInput: true } },
  ]
  modelCatalog.listModels = (params) => [...others(params), ...(!params?.kind || params.kind === 'text' ? brains : [])]
  setAssistantModelPref({ vendorKey: brain.vendorKey, modelKey: brains[blind ? 0 : 1]!.modelKey })
}

/** 助手那一头：开着的一条对话，里面是预先放好的几句；点发送只把那句话接在后面。 */
async function openLane(before: readonly (readonly LanePart[])[]): Promise<void> {
  let items = [...before]
  let push: ((snapshot: ReturnType<typeof labHostState>) => void) | null = null
  const workspaceId = 'lab-pointed-things'
  const snapshot = () => ({ ...labHostState({ items }), workspaceId })
  laneClient.connect({
    onProjection: (listener) => { push = listener; return () => { push = null } },
    send: async (command) => {
      if (command.kind === 'workspace-open') { push?.(snapshot()); return { ok: true as const, workspaceId } }
      if (command.kind === 'prompt') {
        items = [...items, [{ sequence: 0, entrySeq: 0, contentIndex: 0, kind: 'user', text: command.text }]]
        push?.(snapshot())
      }
      return { ok: true as const }
    },
  } as Parameters<typeof laneClient.connect>[0])
  await laneClient.open({ projectId: workspaceId, immutableProjectUuid: workspaceId, projectGeneration: 1 })
}

/** 打开时对话里已经有的几句：预先放好的，不是谁答的。片段的号是排进时间轴那一刻才有的，所以要现拿。 */
export type LabTalk = (clipOf: (shot: number) => string) => readonly (readonly LanePart[])[]

function clipOfShot(shot: number): string {
  const clips = useWorkbenchStore.getState().timeline.tracks.flatMap((track) => track.clips)
  return clips.find((clip) => clip.sourceNodeId === SHOTS[shot - 1]!.id)!.id
}

async function seed(locale: LabLocale, talk: LabTalk | undefined, blind: boolean): Promise<void> {
  installPointerCatalog()
  chooseAssistantModel(blind)
  await Promise.all(SHOTS.map((shot) => { const image = new Image(); image.src = picture(shot.picture); return image.decode().catch(() => undefined) }))
  const draft = { ...useWorkbenchStore.getState().workbenchDocuments[0]!, id: DOCUMENT_ID, title: projectName(locale) }
  useWorkbenchStore.setState({
    workspaceMode: 'generation', workbenchDocuments: [draft], activeDocumentId: DOCUMENT_ID, activeStoryboardId: DESIGN_ID, activeCategoryId: 'shots', storyboardDesignsByDocumentId: { [DOCUMENT_ID]: [design(locale)] },
    projectAgentDockCollapsed: false, projectAgentDraft: '', projectAgentAttachments: [], creationActiveSkill: null,
  })
  useGenerationViewStore.setState({ view: 'canvas', inspectorKey: null })
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: canvasNodes(locale), edges: [], groups: [] }, 'lab-pointed-things')
  chooseAgentPlacement('generation', 'dock')
  await arrangeStoryboardToTimeline({ storyboardDesignId: DESIGN_ID })
  useWorkbenchStore.getState().setTimelinePanelCollapsed(false)
  await openLane(talk?.(clipOfShot) ?? [])
}

/** 整页取景台。`talk` = 打开时对话里已经有的几句；给了 `children` 就只摆它，片子还是这一部；`blind` = 选着的模型看不了图。 */
export function PointedThingsStage({ locale = 'zh-CN', talk, blind = false, children }: { locale?: LabLocale; talk?: LabTalk; blind?: boolean; children?: React.ReactNode }): JSX.Element {
  const [seeded, setSeeded] = React.useState(false)
  React.useEffect(() => {
    const release = holdDesignLabReady('pointed-things:seed')
    let gone = false
    void seed(locale, talk, blind).then(() => {
      if (gone) return
      setSeeded(true)
      window.setTimeout(() => { useWorkbenchStore.getState().requestCanvasFit('shots'); window.setTimeout(release, 700) }, 300)
    })
    return () => { gone = true; release(); laneClient.connect(undefined) }
  }, [talk, locale, blind])
  return (
    <LabLocaleGate locale={locale}>
      <TooltipProvider>
        <div data-design-lab-stage="pointed-things" className="relative overflow-hidden" style={{ width: `min(${POINTED_CELL_WIDTH}px, 100vw)`, height: `min(${POINTED_CELL_HEIGHT}px, 100vh)` }}>
          {seeded ? children ?? <WorkbenchShell generation={<GenerationCanvas />} projectId="lab-pointed-things" projectName={projectName(locale)} /> : null}
        </div>
      </TooltipProvider>
    </LabLocaleGate>
  )
}
