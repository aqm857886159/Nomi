// 素材文件存活判定读的「项目内容」——唯一的装配口（判定本身在 `assetResultDeletion.ts#isProjectFileReferenced`）。
//
// 一份项目的内容 = ①写进项目文件的那一份（`readCurrentWorkbenchProjectContent`，和存盘同一个投影，写盘多一个字段这里自动多扫一个）
//                + ②这个项目会话里还没落进项目文件、但马上要用的东西（助手输入框、找回的未发草稿、还没落地的结果）
//                + ③这条片子留过的每一版用着的文件（历史版本，`timeline/versions/`）——删了，退回那一版画面就缺
//                + ④会话撤销材料（时间轴撤销 / 重做栈、删节点时摘下的片段）——只在会话还活着时算；关项目那一刻撤销栈马上清零，不算。
// 画布撤销日志不进来：它由「撤销窗口过去才真删」的日志位置机制管（`pendingAssetDeletions.ts`），进扫描会让任何删除都要等到关项目。
//
// 拿不到完整内容（画布还没载入、载入的不是目标项目、装配抛错）一律返回 null，判定把 null 当「有人用」。
// 哪些会话字段算 ②③④、哪些不装引用，由 `PROJECT_SESSION_FIELD_ROLES` 一张表说了算（和组成载荷的那段放在一起：`project/workbenchProjectContent.ts`）；普查测试保证每个「项目寿命」字段都在表里。
import { logRendererError } from '../../desktop/rendererLog'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useWorkbenchStore } from '../workbenchStore'
import { PROJECT_SESSION_FIELD_ROLES, readCurrentWorkbenchProjectContent, type ProjectSessionFieldRole } from '../project/workbenchProjectContent'
import type { WorkbenchProjectPayload } from '../project/projectRecordSchema'
import { loadTimeline } from '../timeline/kernel/timelineSavedForm'
import { useTimelineVersionStore } from '../timeline/versions/timelineVersionStore'
import { projectTimelines, resolveTimelinePlaybackUrls, useSavedLinks, type SavedLinks } from '../timeline/timelinePlaybackUrl'

/**
 * 不在渲染层 store 里、刻意不算「活引用」的四份持久数据（2026-11-17 协调裁定）。普查测试钉住它们装引用的形状：
 * 以后有人往里加地址，测试红，先回这里重判。
 * @internal 只给测试用
 */
export const MAIN_PROCESS_RECORDS_NOT_LIVE: Readonly<Record<string, string>> = {
  agentConversationHistory: '助手已发出的对话历史：转录里只存素材身份 claim（assetId + version），记的是过去说过什么；文件不在时那条消息画「附件不可用」（electron/agentLane/laneDesktopAttachments.ts），不会从历史里消失',
  productionRunLedger: '制作运行的产物台账：记的是过去哪次运行产出了什么；文件不在时那次产物的预览打不开，台账本身还在',
  agentQueuedInputs: '助手运行中排队、还没发出的输入（主进程里）：同样按 claim 存；它在用户中止时才回到渲染层输入框，时刻由用户决定，清扫排不到它后面——已知限制：原结果被删、文件回收后，这条输入发出去时附件不可用',
  agentUnsentInputs: '上次没发出去的话（项目里的 .nomi/agent-unsent.json）：清扫没打开过的项目时不读它——已知限制：它指着的文件在这期间被删，重开后话和附件都还摆着，按发送时说那个文件不在项目里了、什么都不发出去',
}

/** versions = 留过的每一版用着的地址，单列一份，好说清「是历史版本还用着」；null = 没读到，判定当「有人用」。 */
type ProjectLivenessContent = { nodes: readonly GenerationCanvasNode[]; rest: unknown; versions: readonly string[] | null }

/** 片段上写的可能还是网页链接，正在放的是存下来的那份：两个都算。 */
const versionAddresses = (files: readonly string[] | null, saved: SavedLinks) => files && files.flatMap((file) => [file, saved.get(file)?.url ?? file])

/** 会话还活着（删除当场、撤销挤出、列表）还是马上结束（关项目 / 换项目那一次释放：撤销栈随后清零）。 */
export type ProjectSessionMoment = 'alive' | 'ending'

function pickRoles(store: string, state: object, accept: (role: ProjectSessionFieldRole) => boolean): Record<string, unknown> {
  const roles = PROJECT_SESSION_FIELD_ROLES[store] ?? {}
  const picked: Record<string, unknown> = {}
  for (const [field, role] of Object.entries(roles)) {
    if (accept(role)) picked[field] = (state as Record<string, unknown>)[field]
  }
  return picked
}

/** 找回的未发助手草稿是窗口寿命（按项目 UUID 挂着），关闭的项目也要算它。 */
function recoveredAgentDrafts(): unknown {
  return useWorkbenchStore.getState().projectAgentRecoveredDrafts
}

/**
 * 此刻已加载项目的完整内容；画布没载入、载入的不是这个项目、装配出错 → null（判定当「有人用」）。
 * saved：窗口已经认回来的之外，再加这几条「网页链接 → 存下来的那份」（刚打开的几秒窗口还没认完）。
 */
export function readLoadedProjectLivenessContent(projectId: string, moment: ProjectSessionMoment, saved?: SavedLinks): ProjectLivenessContent | null {
  const canvas = useGenerationCanvasStore.getState()
  if (!canvas.isReady || !projectId || canvas.projectId !== projectId) return null
  try {
    const { generationCanvas, ...content } = readCurrentWorkbenchProjectContent()
    const { nodes, ...canvasRest } = generationCanvas
    const workbench = useWorkbenchStore.getState()
    const links: SavedLinks = new Map([...useSavedLinks.getState().local, ...saved ?? []])
    const pending = (role: ProjectSessionFieldRole) => role === 'pending' || (moment === 'alive' && role === 'session-undo')
    return {
      nodes,
      rest: {
        content: { ...content, generationCanvas: canvasRest },
        // 片段上写的可能还是网页链接，正在放的却是存下来的那份：放着的就算有人用。
        playing: projectTimelines(workbench.timeline, nodes).map((one) => resolveTimelinePlaybackUrls(one, nodes, links)),
        workbenchSession: pickRoles('useWorkbenchStore', workbench, pending),
        canvasSession: pickRoles('useGenerationCanvasStore', canvas, pending),
        recoveredAgentDrafts: recoveredAgentDrafts(),
      },
      versions: versionAddresses(useTimelineVersionStore.getState().files, links),
    }
  } catch (error) {
    logRendererError('asset-liveness-content-unreadable', error)
    return null
  }
}

/** 关闭的项目：读盘得到的整份内容（去掉待删清单本身）+ 它留过的每一版用着的 + 窗口里挂着的这个项目的未发草稿。写着网页链接的片段，用的是它存下来的那份。 */
export function closedProjectLivenessContent(payload: WorkbenchProjectPayload, versionFiles: readonly string[] | null, saved: SavedLinks): ProjectLivenessContent {
  const { generationCanvas, pendingAssetDeletions: _toDelete, ...content } = payload
  const { nodes, ...canvasRest } = generationCanvas
  const playing = projectTimelines(loadTimeline(content.timeline).timeline, nodes).map((one) => resolveTimelinePlaybackUrls(one, nodes, saved))
  return { nodes, rest: { content: { ...content, generationCanvas: canvasRest }, playing, recoveredAgentDrafts: recoveredAgentDrafts() }, versions: versionAddresses(versionFiles, saved) }
}
