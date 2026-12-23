import type { UpdaterErrorStage, UpdaterPhase } from '../../../electron/shared/updateReminder'
import type { UpdateDialogView } from './UpdateDialog'

/** 手动检查失败（stage=check）不开弹窗，错误只在设置→关于里说；其余有更新的状态才可能开。 */
export function isDialogPhase(phase: UpdaterPhase, errorStage: UpdaterErrorStage | null): boolean {
  return phase === 'available' || phase === 'downloading' || phase === 'downloaded' || (phase === 'error' && errorStage !== 'check')
}

/** 有详情时保留弹窗宿主，让 Mantine 在 dialogOpen 开关之间管理焦点。后台状态只决定内容。 */
export function deriveDialogView(input: {
  phase: UpdaterPhase
  errorStage: UpdaterErrorStage | null
  canAutoInstall: boolean
  macStepsShown: boolean
}): UpdateDialogView | null {
  if (!isDialogPhase(input.phase, input.errorStage)) return null
  if (input.phase === 'error') return 'failed'
  if (input.phase === 'downloading') return 'downloading'
  if (input.phase === 'downloaded') return 'ready'
  return !input.canAutoInstall && input.macStepsShown ? 'mac-steps' : 'available'
}
