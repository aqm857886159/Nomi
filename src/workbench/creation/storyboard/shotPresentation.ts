import i18n from '../../../i18n'
import { translateModelDisplayText } from '../../../i18n/modelDisplayText'
import { getAllowedModelsByKind } from '../../../config/models'
import { savedModelName } from '../../generationCanvas/nodes/retiredModelChip'
import { peekCatalogLabelByModelOnly } from '../../../config/modelCatalogCache'
import { projectPromptForDisplay } from '../../../../electron/shared/storyboard/promptMentions'
import { admitNumber } from '../../../../electron/shared/videoCapabilities/paramValue'

/** Shared identity for storyboard rows and approval rows; no persistence or model-specific branches. */
export function shotPresentation(shot: {
  title?: unknown; prompt?: unknown; modelKey?: unknown; modelId?: unknown;
  modelVendor?: unknown; vendor?: unknown;
  variantId?: unknown; params?: unknown; parameters?: unknown; durationSec?: unknown;
  shotKind?: unknown; kind?: unknown;
}, index: number): { title: string; description: string } {
  const text = typeof shot.title === 'string' && shot.title.trim() ? shot.title : typeof shot.prompt === 'string' ? shot.prompt : ''
  const title = Array.from(projectPromptForDisplay(text, []).trim().split(/[。！？.!?\n]/u)[0] ?? '').slice(0, 20).join('')
  const raw = shot.params ?? shot.parameters
  const params = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  const model = shot.modelKey ?? shot.modelId
  // 时长经值门读：数字或规范数字串才印成「Ns」，认不出的写法不印（以前 "5s" 会印成 "5ss"）。
  const duration = admitNumber(shot.durationSec ?? params.duration ?? params.duration_seconds)
  const kind = shot.shotKind ?? shot.kind
  const vendor = shot.modelVendor ?? shot.vendor
  const option = typeof vendor === 'string' ? getAllowedModelsByKind(kind === 'image' ? 'image' : 'video')
    .find(entry => entry.vendor === vendor && (entry.modelKey ?? entry.value) === model) : undefined
  // 点了哪家的镜头按存下的身份叫名字（查不到写「原来的模型」，不露 id）；没点哪家的是一份还没落定的写法，原样显示。
  const modelName = typeof model !== 'string' || !model ? ''
    : option?.label ?? (vendor == null || vendor === ''
      ? peekCatalogLabelByModelOnly(vendor, model) || model
      : typeof vendor === 'string' ? savedModelName(vendor, model) : model)
  return {
    title: title || String(i18n.t('agentResident.shotNumber', { index })),
    description: [modelName,
      params.resolution ?? shot.variantId,
      duration !== undefined ? `${duration}s` : '',
      params.aspect_ratio ?? params.aspectRatio,
    ].filter(value => typeof value === 'string' && value.trim()).join(' · '),
  }
}

/** 画面格、生成按钮和确认清单共用同一句输入提示。 */
export function missingSlotText(label?: string): string {
  return label
    ? i18n.t('storyboardEditor.row.missingRequired', { slot: translateModelDisplayText(label) })
    : i18n.t('storyboardEditor.row.missingRequiredHint')
}

export function needsReferenceText(name: string): string {
  return i18n.t('storyboardEditor.batch.needsReference', { name })
}
