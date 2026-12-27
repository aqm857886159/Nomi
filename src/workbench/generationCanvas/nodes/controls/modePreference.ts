export { readModePreference, type ModePreference as StoredModePreference } from '../../../../../electron/shared/modelArchetypes/modeForInputs'

/**
 * 人手选了一个方式（底栏方式菜单、声音方式栏）——只有这 2 扇门写偏好。
 * 只改方式和来历标记，不动参数：参数按现算出的方式在读的时候收窄（不再切换时写回），删了图就回到原来存的值。
 */
export function withHumanModePreference(meta: Record<string, unknown>, archetypeId: string, modeId: string): Record<string, unknown> {
  const current = meta.archetype && typeof meta.archetype === 'object' ? meta.archetype as Record<string, unknown> : {}
  const sameArchetype = current.id === archetypeId
  return { ...meta, archetype: { ...(sameArchetype ? current : {}), id: archetypeId, modeId, modeChosenBy: 'human' } }
}
