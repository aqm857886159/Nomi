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
function modelPickerIn(scope: ParentNode | null | undefined): HTMLElement | null {
  return scope?.querySelector<HTMLElement>(modelPickerSelector()) ?? null
}

/**
 * 替人点一下下拉的触发钮，和真点一样：焦点落到触发钮上。只派 click 不移焦点时，下拉开着、焦点还在别处，
 * Esc 和上下键送不到下拉（Mantine Combobox 只在触发钮上收这两种键），人只能拿鼠标点开别处才关得掉。
 */
function pressTrigger(trigger: HTMLElement): void {
  trigger.scrollIntoView({ block: 'nearest' })
  trigger.focus({ preventScroll: true })
  trigger.click()
}

/** 「换个模型」：打开这个范围里的模型下拉。 */
export function openModelPickerIn(scope: ParentNode | null | undefined): boolean {
  const trigger = modelPickerIn(scope)
  if (!trigger) return false
  pressTrigger(trigger)
  return true
}

/**
 * Agent 条「换个模型」：失败出在对话自己的模型上，打开这块面板输入框旁的模型选择器（已经开着就不再点，免得点关）。
 * 面板里找不到选择器时去设置 › 模型——那里同样能换，不留一颗点了没反应的按钮。
 */
export function openComposerModelPickerFrom(anchor: Element | null | undefined): void {
  const trigger = anchor?.closest('[data-v4-panel]')?.querySelector<HTMLElement>('[data-v4-control="model"]')
  if (!trigger) {
    openModelAccess()
    return
  }
  if (trigger.getAttribute('aria-expanded') !== 'true') pressTrigger(trigger)
}

/** 「去模型接入」：原地打开设置 › 模型，不跳离当前页面。 */
export function openModelAccess(): void {
  window.dispatchEvent(new CustomEvent('nomi-open-settings', { detail: { tab: 'models' } }))
}

const nextFrame = () => new Promise<void>((resolve) => { requestAnimationFrame(() => resolve()) })

/** 节点还没挂上屏时，每隔这么多帧再对焦一次（生成页第一次打开要先懒加载，那一帧派的对焦没人接）。 */
const REFOCUS_EVERY_FRAMES = 30

/**
 * 对某个节点「换个模型」（节点失败卡、任务中心）：`focus` 让这个节点的底栏出现（任务中心：切到画布、选中、居中——画布只渲染看得见的节点；节点卡：选中），
 * 等它那颗模型下拉真出现再点开；约 2 秒内没出现就停在节点上（人已经到了对的地方），不编报错。
 */
export async function openNodeModelPickerWhenReady(nodeId: string, options: Readonly<{
  focus: (nodeId: string) => void
  waitFrame?: () => Promise<void>
  maxAttempts?: number
}>): Promise<boolean> {
  const { focus, waitFrame = nextFrame, maxAttempts = 120 } = options
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const node = document.querySelector(`[data-node-id="${CSS.escape(nodeId)}"]`)
    if (modelPickerIn(node)) return openModelPickerIn(node)
    // 节点在屏上但没选中时，底栏（模型下拉住在那里）没挂载——同样要先对焦。
    if (attempt % REFOCUS_EVERY_FRAMES === 0) focus(nodeId)
    await waitFrame()
  }
  return false
}
