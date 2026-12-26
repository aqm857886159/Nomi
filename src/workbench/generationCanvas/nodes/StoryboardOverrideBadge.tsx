import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { findModelOptionByIdentifier } from '../../../config/modelOptionResolvers'
import type { ModelOption } from '../../../config/models'
import { translateModelDisplayText } from '../../../i18n/modelDisplayText'
import { IconX } from '../../../vendor/tablerIcons'
import { modelOptionDisplayLabel, modelProviderLabel } from '../../common/useDedupedModelSelect'
import { modeDisplayLabel } from '../../creation/storyboard/shotRow/shotReferenceCells'
import { effectiveShotValue, resolveShotArchetypeMode } from '../../creation/storyboard/shotRow/shotRowModel'
import { storyboardComposerControls } from '../../creation/storyboard/shotRow/storyboardComposerModel'
import type { PlanShot } from '../agent/storyboardPlan'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { overriddenShotFields } from '../model/storyboardOverrides'
import { controlDisplayValue } from './composerHeadlineSummary'
import { controlValueToString, isParameterControl } from './controls/parameterControlModel'

function resolvedLabel(label: string, ...keys: (string | undefined | null)[]): string | null {
  const text = label.trim()
  return text && !keys.includes(text) ? text : null
}

/** Resolve the row once. A menu can suggest a replacement, but an override describes the saved choice. */
function overrideLabels(shot: PlanShot, node: GenerationCanvasNode, options: readonly ModelOption[], fields: string[], t: TFunction) {
  const identity = (field: string) => {
    const value = effectiveShotValue(shot, node, field)
    return typeof value === 'string' ? value.trim() : ''
  }
  const modelKey = identity('modelKey')
  const vendor = identity('modelVendor')
  const modeId = identity('modeId')
  const kind = shot.shotKind === 'image' ? 'image' : 'video'
  const catalog = options.filter(option => !option.kind || option.kind === kind)
  const option = vendor ? findModelOptionByIdentifier(catalog, modelKey, vendor) : null
  const { archetype, mode } = resolveShotArchetypeMode(option, { modeId, variantId: identity('variantId') }) ?? {}
  const meta = {
    ...node.meta, modelKey, modelVendor: vendor,
    archetype: { ...(node.meta?.archetype as object), modeId },
  }
  const validMode = modeId ? mode?.id === modeId : !fields.includes('modeId')
  const controls = option && validMode && fields.some(field => field.startsWith('params.'))
    ? storyboardComposerControls({ ...option, modelKey: option.modelKey || option.value }, meta, kind)
    : []

  return (field: string): string | null => {
    if (field === 'prompt') return node.prompt ?? ''
    if (!option) return null
    if (field === 'modelKey') {
      if (!option.label?.trim() && !option.variant?.familyLabel) return null
      return resolvedLabel(modelOptionDisplayLabel(catalog, option), modelKey, option.value, option.modelKey, option.modelAlias)
    }
    if (field === 'modelVendor') return resolvedLabel(modelProviderLabel({ option, vendor }), vendor)
    if (field === 'modeId') return mode && mode.id === modeId ? resolvedLabel(modeDisplayLabel(mode), modeId) : null
    if (field === 'variantId') {
      const variant = archetype?.variants?.find(candidate => candidate.id === identity('variantId'))
      return variant ? resolvedLabel(translateModelDisplayText(variant.label), variant.id) : null
    }

    const control = controls.find(candidate => field === `params.${candidate.key}`)
    if (!control) return null
    const value = controlValueToString(node.meta?.[control.key])
    if (!value) return null
    if (isParameterControl(control) && control.type === 'boolean') {
      if (value === 'true') return t('agentResident.toolParameterOn')
      if (value === 'false') return t('agentResident.toolParameterOff')
      return null
    }
    // An unknown enum would otherwise be echoed verbatim by the compact summary.
    if (control.options.length && !control.options.some(item =>
      (typeof item === 'string' ? item : controlValueToString(item.value)) === value,
    )) return null
    return controlDisplayValue(control, meta, t('generationCommon.parameters.auto')) || null
  }
}

/** Resolution controls for canvas edits in the storyboard row. */
export function StoryboardOverrideBadge({ node, shot, modelOptions = [], onResolve }: {
  node: GenerationCanvasNode
  shot: PlanShot
  modelOptions?: readonly ModelOption[]
  onResolve: (field: string, action: 'adopt' | 'discard') => void
}): JSX.Element | null {
  const { t } = useTranslation()
  const fields = overriddenShotFields(node)
  if (!fields.length) return null
  const unavailable = t('common.unavailable')
  const labelFor = overrideLabels(shot, node, modelOptions, fields, t)
  return (
    <div className="flex min-w-0 flex-col gap-1" data-storyboard-overrides={node.id}>
      {fields.map(field => {
        const value = labelFor(field)
        return (
          <div key={field} className="flex min-w-0 flex-wrap items-center gap-2" data-storyboard-override-field={field}>
            <button type="button" onClick={() => onResolve(field, 'adopt')} className="inline-flex min-h-6 items-center gap-1 rounded-nomi-sm px-1.5 text-micro text-nomi-ink-60 hover:bg-nomi-ink-10">
              {t('storyboardEditor.overrides.adopt')}
            </button>
            <button type="button" onClick={() => onResolve(field, 'discard')} className="inline-flex min-h-6 items-center gap-1 rounded-nomi-sm px-1.5 text-micro text-nomi-ink-60 hover:bg-nomi-ink-10">
              <IconX size={12} stroke={1.5} aria-hidden />{t('storyboardEditor.overrides.discard')}
            </button>
            <span className="w-full truncate text-micro text-nomi-ink-40" title={value ?? unavailable}>
              {value === null ? unavailable : t('storyboardEditor.overrides.effective', { value })}
            </span>
          </div>
        )
      })}
    </div>
  )
}
