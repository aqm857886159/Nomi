// 失败动作在界面上「去哪儿」的唯一一份：图标、换个模型（打开某个范围里那颗模型下拉）、去模型接入。
// 节点卡、分镜镜头行 / 参考卡、任务中心都从这里取，不各写一份 querySelector / CustomEvent。
import { IconListCheck, IconListDetails, IconRefresh, IconReplace, IconSettings, IconWand } from '@tabler/icons-react'
import i18n from '../../i18n'
import type { GenerationErrorAction } from './narrate'

export const FAILURE_ACTION_ICON: Readonly<Record<GenerationErrorAction, typeof IconRefresh>> = {
  retry: IconRefresh,
  'switch-model': IconReplace,
  'switch-same-capability': IconReplace,
  'open-model-access': IconSettings,
  'fix-model-kind': IconWand,
  // 「查看任务」去的是任务中心：和任务中心按钮同一个动作，用同一个图标。
  reconcile: IconListCheck,
  'view-task': IconListDetails,
  'open-recoverable': IconRefresh,
  'release-regenerate': IconRefresh,
}

const modelPickerSelector = () => `[aria-label="${i18n.t('generationCommon.parameters.model')}"]`

/** 这个范围里那颗模型下拉（节点卡、镜头行、参考卡的底栏是同一个 InlineParameterBar，读同一个无障碍名）。 */
export function modelPickerIn(scope: ParentNode | null | undefined): HTMLElement | null {
  return scope?.querySelector<HTMLElement>(modelPickerSelector()) ?? null
}

/** 「换个模型」：打开这个范围里的模型下拉。 */
export function openModelPickerIn(scope: ParentNode | null | undefined): boolean {
  const trigger = modelPickerIn(scope)
  if (!trigger) return false
  trigger.scrollIntoView({ block: 'nearest' })
  trigger.click()
  return true
}

/** 「去模型接入」：原地打开设置 › 模型，不跳离当前页面。 */
export function openModelAccess(): void {
  window.dispatchEvent(new CustomEvent('nomi-open-settings', { detail: { tab: 'models' } }))
}
