export type ClipNodeVisualMode = 'compact' | 'editing'

export function resolveClipNodeVisualMode(input: {
  hasClips: boolean
  editingOpen: boolean
  selectedClip: boolean
}): ClipNodeVisualMode {
  return input.hasClips && input.editingOpen && input.selectedClip ? 'editing' : 'compact'
}
