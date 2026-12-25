/** Recognize shot writes in transcripts, including historical calls. Never authorizes dispatch. */
export function isShotWrite(name: string): boolean {
  return name === 'draft_shots' || name === 'add_shots' || name === 'add_anchors'
    || name === 'update_shots' || name === 'nomi_operation_plan'
}
