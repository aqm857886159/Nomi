import i18n from '../../../i18n'
import { narrateFailureText } from '../../observability/narrate'
import type { ArchetypeMode, ModelArchetype } from '../nodes/controls/archetypeMeta'
import { listPlacementInputs } from '../nodes/controls/referenceList'
import type { ResolvedGenerationReferences } from './generationReferenceResolver'

// 按整个渠道判：只接首帧的渠道遇到单独的尾帧，现算方式可能已经是文生。
// 旧稿保留着首尾用途，首尾是同一张图时也不能按去重后的数量判断。
export function isLastFrameUnsupported(
  archetype: ModelArchetype,
  mode: ArchetypeMode,
  meta: Record<string, unknown>,
  references: Partial<ResolvedGenerationReferences>,
): boolean {
  if (!archetype.modes.some(m => m.maxTotalReferences === 1 && m.slots.some(slot => slot.kind === 'first_frame'))
    || archetype.modes.some(m => m.slots.some(slot => slot.kind === 'last_frame'))) return false
  const { list, firstFrameEmpty, parked } = listPlacementInputs(meta, mode)
  const active = (value: unknown) => {
    const url = typeof value === 'string' ? value.trim() : ''
    return Boolean(url && !parked.has(url))
  }
  return Boolean(references.connections?.some(input => input.edgeMode === 'last_frame'))
    || active(references.lastFrameUrl) || active(meta.lastFrameUrl)
    || (firstFrameEmpty && list.some(active))
}

export function unsupportedLastFrameRefusal() {
  const code = 'reference-unsendable' as const
  const params = { subject: i18n.t('generationCommon.parameters.lastFrame') }
  const hint = narrateFailureText({ key: 'generationCommon.observability.error.referenceUnsendable.hint', params })
  return { code, params, hint }
}
