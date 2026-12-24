import React from 'react'
import { useTranslation } from 'react-i18next'
import type { NomiSelectOption } from '../../../../design'
import { useModelOptionsState, type ModelOptionsState } from '../../../../config/useModelOptions'
import type { DeconstructionShotTableDocument } from '../../../../../electron/shared/canvas/shotTable'
import { declaredImageInputSupport } from '../../../../../electron/shared/modelAvailability'
import { CONNECT_VENDOR_OPTION_VALUE } from '../../../common/useDedupedModelSelect'

export const identityOf = (option: { vendor?: string; modelKey?: string }): string => `${option.vendor ?? ''}::${option.modelKey ?? ''}`

export type DeconstructLeg = 'vision' | 'transcribe'

export type DeconstructLegChoice = {
  options: NomiSelectOption[]
  /** 表上选的模型已不在清单里（停用 / 删了 / 供应商断开）：不悄悄换，标红、拆解按钮不可点，等用户换一个。 */
  stale: boolean
  /** 读图腿确认一个能读图的模型都没有（非加载中、非读取失败）：下拉里只剩「去接入」。 */
  noModel: boolean
  /** 目录仍在首帧加载中。 */
  loading: boolean
  /** 目录读取失败时的真实报错（此时不误判成「未接入平台」或「已失效」）。 */
  catalogError: string | null
}

function readCatalogError(state: Partial<ModelOptionsState>, fallback: string): string | null {
  const hasFailure = state.status === 'api_unreachable'
    || (Boolean(state.error || state.healthError) && state.status !== 'stale_kept')
  if (!hasFailure) return null
  return state.statusMessage || state.error?.message || state.healthError?.message || fallback
}

/** 一条腿的选项与状态；拆解栏的主按钮也读它（选的模型失效时不让拆）。 */
export function useDeconstructLegChoice(leg: DeconstructLeg, table: DeconstructionShotTableDocument): DeconstructLegChoice {
  const { t } = useTranslation()
  const textState = useModelOptionsState('text') as Partial<ModelOptionsState>
  const transcribeState = useModelOptionsState('audio', 'transcribe') as Partial<ModelOptionsState>
  const chosen = leg === 'vision' ? table.source.visionModel : table.source.transcribeModel
  const activeState = leg === 'vision' ? textState : transcribeState
  const loading = activeState.loading === true || activeState.status === 'loading'
  const catalogError = loading ? null : readCatalogError(activeState, t('runtime.modelCatalog.loadFailed'))
  const settled = !loading && !catalogError
  return React.useMemo<DeconstructLegChoice>(() => {
    const textOptions = textState.options ?? []
    const transcribeOptions = transcribeState.options ?? []
    const source = leg === 'vision'
      ? textOptions.filter((option) => option.modelKey && declaredImageInputSupport({ modelKey: option.modelKey, modelAlias: option.modelAlias, meta: option.meta }) !== 'unsupported')
      : transcribeOptions
    const rows: NomiSelectOption[] = source
      .filter((option) => option.vendor && option.modelKey)
      .map((option) => ({ value: identityOf(option), label: option.vendorName ? `${option.label} · ${option.vendorName}` : option.label }))
    const noModel = settled && activeState.status !== 'stale_kept' && leg === 'vision' && rows.length === 0
    // 选中的那个模型被停用 / 删了：只在目录已稳定且无读取失败时才判失效；加载中 / 失败时不误报并保留名字。
    const chosenId = chosen ? identityOf({ vendor: chosen.vendorKey, modelKey: chosen.modelKey }) : ''
    const chosenMissing = Boolean(chosen) && !rows.some((row) => row.value === chosenId)
    const stale = settled && chosenMissing
    if (chosen && chosenMissing) {
      rows.push({
        value: chosenId,
        label: chosen.modelKey,
        ...(stale ? { trailing: t('shotTable.node.modelUnavailable'), trailingTone: 'danger' as const } : {}),
      })
    }
    if (noModel) rows.push({ value: CONNECT_VENDOR_OPTION_VALUE, label: t('shotTable.node.noVisionModel'), trailing: t('generationCommon.parameters.connectVendorAction'), trailingTone: 'accent' })
    const auto = { value: '', label: t(leg === 'vision' ? 'shotTable.visionAuto' : 'shotTable.node.transcribeAuto') }
    if (!settled && !chosen && rows.length === 0) {
      return { options: rows, stale: false, noModel: false, loading, catalogError }
    }
    return { options: noModel && !chosen ? rows : [auto, ...rows], stale, noModel, loading, catalogError }
  }, [activeState.status, catalogError, chosen, leg, loading, settled, t, textState.options, transcribeState.options])
}
