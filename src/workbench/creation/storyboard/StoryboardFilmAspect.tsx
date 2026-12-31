import { useVendorMappingsReader } from '../../generationCanvas/nodes/controls/useChannelCreateBody'
import { useMemo, type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { NomiSelect } from '../../../design'
import type { ModelOption } from '../../../config/models'
import type { StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import type { EditStoryboardPlan } from '../../generationCanvas/agent/storyboardPlanEdits'
import { overriddenAspectCount, planDefaultAspect, setPlanDefaultAspect } from '../../generationCanvas/agent/storyboardShotScope'
import { localizeAutoOption } from '../../generationCanvas/nodes/parameterOptionPresentation'
import type { StoryboardRowRuntime } from './exec/storyboardRowStatus'
import type { StoryboardDefaultModels } from './shotRow/useStoryboardDefaultModel'
import { modelDefaultAspect, projectAspectOptions, storyboardBulkAspectOptions } from './storyboardBulkAspectOptions'

export default function StoryboardFilmAspect({ plan, rows, imageModelOptions, videoModelOptions, defaultModels, onChange }: {
  plan: StoryboardPlan
  rows: readonly StoryboardRowRuntime[]
  defaultModels?: StoryboardDefaultModels
  imageModelOptions: ModelOption[]
  videoModelOptions: ModelOption[]
  onChange: EditStoryboardPlan
}): JSX.Element | null {
  const { t } = useTranslation()
  const aspect = planDefaultAspect(plan)
  const overrides = overriddenAspectCount(plan)
  const readMappings = useVendorMappingsReader()
  const options = useMemo(() => {
    const autoLabel = t('generationCommon.parameters.auto')
    const fallback = modelDefaultAspect(plan, rows, imageModelOptions, videoModelOptions, defaultModels, readMappings)
    const modelDefault = fallback
      ? t('storyboardEditor.aspectScope.modelDefaultWith', { aspect: localizeAutoOption(fallback, fallback, autoLabel).text })
      : t('storyboardEditor.aspectScope.modelDefault')
    return storyboardBulkAspectOptions(projectAspectOptions(plan, imageModelOptions, videoModelOptions, readMappings), aspect, autoLabel)
      .map(option => option.value === '' ? { ...option, label: modelDefault } : option)
  }, [plan, rows, imageModelOptions, videoModelOptions, defaultModels, readMappings, aspect, t])
  if (plan.shots.length === 0) return null
  return <>
    <span data-storyboard-aspect-default={aspect || 'model-default'}>
      <NomiSelect ariaLabel={t('storyboardEditor.aspectScope.film')} leadingLabel={t('storyboardEditor.aspectScope.film')} size="xs" value={aspect} options={options} onChange={value => onChange(latest => setPlanDefaultAspect(latest, value))} />
    </span>
    {overrides > 0 ? <span className="text-micro text-nomi-ink-40">{t('storyboardEditor.aspectScope.bulkHint', { count: overrides })}</span> : null}
  </>
}
