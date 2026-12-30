// 从对话里去左边那份分镜：助手写的时候自己过去的，和他点了指向过去的，对话都跟着。
import { useWorkbenchStore } from '../../workbenchStore'
import { machineHold, shownForm, type AgentFormSurface } from '../../../ui/app-shell/shell/agentFormStore'
import { yieldChatToCanvas } from './revealNodeFromChat'

/** 他在 `from` 页开着对话，翻到分镜页也还开着（只管此刻，不改他存的摆法）。 */
export function carryChatToStoryboard(from: AgentFormSurface): void {
  if (shownForm(from) !== 'collapsed') machineHold('storyboard', 'open')
}

/** 点一下指向 = 打开那份分镜。对话浮在上面会压住镜头行，先让开，底下留「回到对话」。 */
export function revealStoryboardFromChat(target: Readonly<{ designId: string; documentId: string; label: string }>): void {
  const store = useWorkbenchStore.getState()
  carryChatToStoryboard(store.workspaceMode)
  store.openStoryboardDesign(target.designId, target.documentId)
  if (shownForm('storyboard') === 'float') yieldChatToCanvas({ surface: 'storyboard', nodeId: target.designId, label: target.label })
}
