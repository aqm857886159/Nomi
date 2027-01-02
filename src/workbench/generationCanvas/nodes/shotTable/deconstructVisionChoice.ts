import React from 'react'
import { getDesktopBridge } from '../../../../desktop/bridge'
import type { ModelOption } from '../../../../config/models'
import type { DeconstructionShotTableDocument } from '../../../../../electron/shared/canvas/shotTable'
import type { DeconstructionEstimate } from '../../../../../electron/shared/contracts/spendQuote'
import { getAssistantModelPref } from '../../../ai/assistantModelPref'
import { resolveUsableAssistantModelPref } from '../../../ai/resolveUsableAssistantModelPref'

type VisionIdentity = NonNullable<DeconstructionShotTableDocument['source']['visionModel']>

/** 表上是显式身份；没有才带助手的软偏好，主进程决定最后使用谁。报价、整表拆解和单镜重读共用。 */
export async function visionLegPayload(chosen: VisionIdentity | undefined, persistPreference = true) {
  if (chosen) return { vision: chosen }
  const preferred = await resolveUsableAssistantModelPref({ persist: persistPreference })
  return preferred?.vendorKey ? { visionPreferred: preferred } : {}
}

function subscribePreference(onChange: () => void) {
  window.addEventListener('nomi:assistant-model-changed', onChange)
  return () => window.removeEventListener('nomi:assistant-model-changed', onChange)
}
function preferenceKey() { return JSON.stringify(getAssistantModelPref()) }

/** 首拆按钮上的估价。目录、选的模型或助手偏好一变，旧估价立即作废；只接收对应这次输入的主进程结果。 */
export function useDeconstructEstimate({ visionModel: chosen, transcribeModel }: Pick<DeconstructionShotTableDocument['source'], 'visionModel' | 'transcribeModel'>, catalog: readonly ModelOption[]): DeconstructionEstimate | null {
  const preference = React.useSyncExternalStore(subscribePreference, preferenceKey, preferenceKey)
  const vendorKey = chosen?.vendorKey
  const modelKey = chosen?.modelKey
  const requested = React.useMemo(() => vendorKey !== undefined && modelKey !== undefined ? { vendorKey, modelKey } : undefined, [vendorKey, modelKey])
  const transcribeKey = transcribeModel && JSON.stringify(transcribeModel)
  const key = JSON.stringify([requested, requested ? null : preference, transcribeKey])
  const [resolution, setResolution] = React.useState<{ key: string; catalog: readonly ModelOption[]; estimate: DeconstructionEstimate | null }>()
  React.useEffect(() => {
    const ask = getDesktopBridge()?.video?.estimateDeconstruction
    if (!ask) return
    let active = true
    void visionLegPayload(requested, false).then(vision => ask({ ...vision, ...(transcribeKey ? { transcribe: JSON.parse(transcribeKey) } : {}) })).then(
      estimate => { if (active) setResolution({ key, catalog, estimate }) },
      () => { if (active) setResolution({ key, catalog, estimate: null }) },
    )
    return () => { active = false }
  }, [requested, transcribeKey, key, catalog])
  return resolution?.key === key && resolution.catalog === catalog ? resolution.estimate : null
}
