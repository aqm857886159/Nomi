import { AUDIO_SWITCH_KEYS } from '../../../../electron/shared/modelArchetypes/channelFacts'
import type { ArchetypeMode } from '../../../../electron/shared/modelArchetypes/types'
import { readShotDialogue } from '../../../../electron/shared/storyboard/shotDialogue'

/**
 * 这一次出的视频会不会念对白，只看当前模型档案声明的声音开关：关着就不念。
 * 没有这个开关的算会念：一直出声的那些模型就没有开关，对白又不在提示词里，不接上去他写的那句就没了，也没有地方告诉他。
 */
export function modeSpeaksDialogue(mode: ArchetypeMode | null | undefined, params: Record<string, unknown> = {}): boolean {
  const control = mode?.params.find((candidate) => candidate.type === 'boolean' && AUDIO_SWITCH_KEYS.has(candidate.key))
  return !control || (params[control.key] ?? control.defaultValue) === true
}

/** 生成提交层的对白附加段；持久化提示词仍不混入台词，避免编辑态与执行态互相覆盖。 */
export function buildDialoguePromptSuffix(
  mode: ArchetypeMode | null | undefined,
  params: Record<string, unknown>,
  dialogue: unknown,
): string | undefined {
  if (!readShotDialogue(dialogue)?.words.trim() || !modeSpeaksDialogue(mode, params)) return undefined
  return `对白：${String(dialogue).trim()}`
}
