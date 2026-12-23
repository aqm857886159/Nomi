import { createContext, useContext } from 'react'

/** The creation host opts in once, including its resident Agent portal. */
export const WorkspacePanelFrameContext = createContext(false)
export function useWorkspacePanelFrame(): boolean { return useContext(WorkspacePanelFrameContext) }
/**
 * 工作面外框（10-08 外壳拍板稿 .panel / .work）：圆角 10、纸色、外圈一道极淡的 line-soft 环。
 * 外壳底色（--nomi-chrome）包住它，层次靠底色不靠粗边框；不投影。
 */
export const workspacePanelFrame = 'overflow-clip rounded-panel bg-nomi-paper ring-1 ring-nomi-line-soft shadow-none'
/**
 * 工作面顶栏：创作页文稿面与 Agent 面板同一根高度（并排时下沿那条线连成一条）。
 * 52 = P0-U1 板 agent.header.face-46：46 的活形象上下各留 3（替换 12-02 的 h-12 / 38）。
 */
export const workspacePanelHeader = 'h-[52px] px-3 py-0 border-b border-nomi-line-soft bg-nomi-paper'
