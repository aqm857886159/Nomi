import React from 'react'
import { useTranslation } from 'react-i18next'
import type { NomiSelectOption } from '../../../../design'
import type { ModelOption } from '../../../../config/models'
import { useModelOptionsState, type ModelOptionsState } from '../../../../config/useModelOptions'
import { usePausedFeature } from '../../../../desktop/pausedFeatureStore'
import type { DeconstructModelChoice } from './shotTableModelChoice'
import { declaredImageInputSupport } from '../../../../../electron/shared/modelAvailability'
import { CONNECT_VENDOR_OPTION_VALUE } from '../../../common/useDedupedModelSelect'
import { modelChannelLabel } from '../../../common/modelChannelLabel'

export const identityOf = (option: { vendor?: string; modelKey?: string }): string => `${option.vendor ?? ''}::${option.modelKey ?? ''}`

export type DeconstructLeg = 'vision' | 'transcribe'

export type DeconstructLegChoice = {
  options: NomiSelectOption[]
  /** 过滤后的可执行模型原行（同源提供给读图单镜目录价估算，不另抄能力过滤）。 */
  eligibleOptions: readonly ModelOption[]
  /** 表上选的模型已不在清单里（停用 / 删了 / 供应商断开）：不悄悄换，标红、拆解按钮不可点，等用户换一个。 */
  stale: boolean
  /** 读图腿确认一个能读图的模型都没有（非加载中、非读取失败）：下拉里只剩「去接入」。 */
  noModel: boolean
  /** 目录仍在首帧加载中。 */
  loading: boolean
  /** 目录读取失败时的真实报错（此时不误判成「未接入平台」或「已失效」）。 */
  catalogError: string | null
}

export type VideoSplitPrimaryAction =
  | Readonly<{ kind: 'connect' }>
  | Readonly<{ kind: 'split'; disabled: boolean }>

/** 共享判据（引导图 33 与拆解栏同一份）：确认无读图模型时优先给「连接模型」，绝不放行去撞后端报错。 */
export function resolveVideoSplitPrimaryAction(input: {
  noModel: boolean
  loading: boolean
  paused: boolean
  stale?: boolean
  sourceAvailable?: boolean
}): VideoSplitPrimaryAction {
  if (input.noModel && !input.paused) return { kind: 'connect' }
  const disabled = input.loading || input.paused || Boolean(input.stale) || input.sourceAvailable === false
  return { kind: 'split', disabled }
}

function readCatalogError(state: Partial<ModelOptionsState>, fallback: string): string | null {
  const hasFailure = state.status === 'api_unreachable'
    || state.status === 'incomplete'
    || state.status === 'stale_kept'
    || Boolean(state.error || state.healthError)
  if (!hasFailure) return null
  return state.statusMessage || state.error?.message || state.healthError?.message || fallback
}

/** 一条腿的选项与状态；拆解栏与「拆片子第一次」共用同一份读图可用性真源。 */
export function useDeconstructLegChoice(
  leg: DeconstructLeg,
  table?: { source: DeconstructModelChoice },
): DeconstructLegChoice {
  const { t } = useTranslation()
  const activeState = useModelOptionsState(leg === 'vision' ? 'text' : 'audio', leg === 'vision' ? undefined : 'transcribe') as Partial<ModelOptionsState>
  const chosen = leg === 'vision' ? table?.source.visionModel : table?.source.transcribeModel
  const loading = activeState.loading === true || activeState.status === 'loading'
  const catalogError = loading ? null : readCatalogError(activeState, t('runtime.modelCatalog.loadFailed'))
  const settled = !loading && !catalogError
  return React.useMemo<DeconstructLegChoice>(() => {
    const options = activeState.options ?? []
    const source = leg === 'vision'
      ? options.filter((option) => option.modelKey && declaredImageInputSupport({ modelKey: option.modelKey, modelAlias: option.modelAlias, meta: option.meta }) !== 'unsupported')
      : options
    const eligibleOptions = source.filter((option) => Boolean(option.vendor && option.modelKey))
    const rows: NomiSelectOption[] = eligibleOptions
      .map((option) => ({ value: identityOf(option), label: modelChannelLabel(option) }))
    const noModel = settled && leg === 'vision' && rows.length === 0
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
      return { options: rows, eligibleOptions, stale: false, noModel: false, loading, catalogError }
    }
    return { options: noModel && !chosen ? rows : [auto, ...rows], eligibleOptions, stale, noModel, loading, catalogError }
  }, [catalogError, chosen, leg, loading, settled, t, activeState.options])
}

/** 首次示范和拆解栏用同一份模型选择。改用云端只替代转写，不能绕过读图错误。 */
export function useDeconstructActions(source: DeconstructModelChoice, sourceAvailable: boolean) {
  const { t } = useTranslation()
  const paused = usePausedFeature('deconstruct')
  const vision = useDeconstructLegChoice('vision', { source })
  const transcribe = useDeconstructLegChoice('transcribe', { source })
  const selected = source.transcribeModel ? transcribe : undefined
  const stale = vision.stale || transcribe.stale
  const loading = vision.loading || Boolean(selected?.loading)
  const unavailable = Boolean(vision.catalogError || selected?.catalogError)
  const action = resolveVideoSplitPrimaryAction({
    noModel: vision.noModel, loading, paused, sourceAvailable, stale: stale || unavailable,
  })
  const blockedReason = paused ? t('common.featurePaused') : action.kind === 'connect' ? undefined
    : loading ? t('runtime.modelCatalog.loading')
    : unavailable ? t('runtime.modelCatalog.loadFailed')
    : stale ? t('shotTable.node.staleBlocked') : undefined
  const cloudBlocked = paused || vision.loading || vision.stale || Boolean(vision.catalogError)
  return { vision, action, paused, stale, blockedReason, cloudBlocked }
}
