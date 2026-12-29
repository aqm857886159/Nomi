/** Old conversations can still show a label. Only registered verbs may dispatch. */
export const LEGACY_SHOT_WRITE = 'draft_shots'
export const SHOT_WRITES = ['add_shots', 'add_anchors', 'update_shots', 'arrange_shots'] as const
export type ShotWrite = typeof SHOT_WRITES[number]
export function isCurrentShotWrite(name: string): name is ShotWrite {
  return SHOT_WRITES.some(tool => tool === name)
}
export function isShotWrite(name: string): boolean {
  return name === LEGACY_SHOT_WRITE || name === 'nomi_operation_plan' || isCurrentShotWrite(name)
}
