import { useTranslation } from 'react-i18next'
import type { ModelOption } from '../../../../config/models'
import { peekVendorDisplayName } from '../../../../config/modelCatalogCache'
import { modelDisplayLabel } from '../../../common/useDedupedModelSelect'
import { useSavedModelChip, type UnavailableModelChip } from '../../../generationCanvas/nodes/retiredModelChip'
import { pickRetiredSuccessor } from '../../../generationCanvas/nodes/sameCapabilityAlternative'
import { effectiveStoryboardModelOption, type EffectiveStoryboardModel } from './shotRowModel'

export type StoryboardModelAvailability = {
  /** 模型框里那一行原来的名字（已下线 / 停用 / 没接）。 */
  unavailableModel: UnavailableModelChip | undefined
  pausedSentence: string | undefined
  /** 记着的那一家没接（断开、删掉）：点生成之前就说是谁没接。不替他换，换谁由他在模型框里点。 */
  notConnected: string | undefined
  blocked: boolean
  blockedReason: string | undefined
}

/** 这一镜、这一帧记着的模型现在能不能用。镜头行、首帧那一格、生成按钮和快捷键都读这一份。 */
export function useStoryboardModelAvailability(
  choice: EffectiveStoryboardModel, options: readonly ModelOption[], orderedVendorKeys: readonly string[],
): StoryboardModelAvailability {
  const { t } = useTranslation()
  const unavailableModel = useSavedModelChip({
    selectedOption: effectiveStoryboardModelOption(options, choice, orderedVendorKeys),
    vendorKey: choice.modelVendor,
    modelKey: choice.modelKey,
    candidateCount: options.length,
  })
  const pausedSentence = unavailableModel?.paused ? t('common.modelPaused') : undefined
  const retiredBlocked = Boolean(unavailableModel?.retired) && !pickRetiredSuccessor(options, { vendorKey: choice.modelVendor, modelKey: choice.modelKey })
  const vendor = choice.modelVendor ? peekVendorDisplayName(choice.modelVendor)?.trim() : undefined
  const model = unavailableModel && modelDisplayLabel(unavailableModel)
  const notConnected = !unavailableModel || unavailableModel.retired || unavailableModel.paused
    ? undefined
    : vendor
      ? t('storyboardEditor.composerBar.notConnectedVendor', { model, vendor })
      : t('storyboardEditor.composerBar.notConnected', { model })
  const blockedReason = notConnected ?? (choice.requiresModelSelection || retiredBlocked ? t('generationCommon.composer.modelUnavailable') : pausedSentence)
  return { unavailableModel, pausedSentence, notConnected, blocked: blockedReason !== undefined, blockedReason }
}
