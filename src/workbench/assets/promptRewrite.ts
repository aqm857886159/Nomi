import i18n from '../../i18n'
import { cleanRewriteOutput } from '../creation/aiRewrite/rewritePrompt'
import { hasMentions } from './promptMentions'
import { buildTranslatePrompt, cleanTranslationOutput, detectTranslateDirection, protectMentions, restoreMentions, splitOuterWhitespace } from './promptTranslate'

export type PromptIntent = 'image' | 'video' | 'translate'

/** 组改写指令。导出供单测——铁律有没有真进 prompt 必须可验，否则「加了 rubric」只是句口号（W4）。 */
export function buildOptimizePrompt(original: string, idea: string, isVideo: boolean, hasReferences = false): string {
  const kind = i18n.t(isVideo ? 'generationCommon.optimizer.videoKind' : 'generationCommon.optimizer.imageKind')
  return [
    i18n.t('generationCommon.optimizer.intro', {
      kind,
      resultType: i18n.t(isVideo ? 'generationCommon.optimizer.videoResult' : 'generationCommon.optimizer.imageResult'),
    }),
    `"""\n${original || i18n.t('generationCommon.optimizer.blank')}\n"""`,
    idea ? i18n.t('generationCommon.optimizer.idea', { idea }) : '',
    i18n.t(isVideo ? 'generationCommon.optimizer.videoDetails' : 'generationCommon.optimizer.imageDetails'),
    // W4：视频镜额外注入污染词铁律（director-shot-translation 同源）——运镜/动作描述最容易在这翻车。
    isVideo ? i18n.t('generationCommon.optimizer.pollutionRule') : '',
    hasReferences ? i18n.t('generationCommon.optimizer.keepReferences') : '',
    i18n.t('generationCommon.optimizer.outputRule'),
  ]
    .filter(Boolean)
    .join('\n')
}

/** The model only sees numbered tokens. Keep the originals in this request's closure. */
export function preparePromptRewrite(original: string, idea: string, intent: PromptIntent) {
  const { lead, core, trail } = splitOuterWhitespace(original)
  const guarded = protectMentions(core)
  const translating = intent === 'translate'
  const direction = detectTranslateDirection(core)
  if (translating && !direction) return null
  const prompt = translating && direction
    ? buildTranslatePrompt(guarded.text, direction, guarded.mentions.length)
    : buildOptimizePrompt(guarded.text, idea, intent === 'video', guarded.mentions.length > 0)
  return {
    prompt,
    read(raw: string): { text: string } | { error: string } {
      const output = translating ? cleanTranslationOutput(raw) : cleanRewriteOutput(raw, guarded.text)
      const restored = restoreMentions(output, guarded.mentions)
      // Translation can move a reference. Inline review keeps the real chips fixed between the compared text runs.
      if (!restored.ok || hasMentions(output) || (!translating && protectMentions(restored.prompt).mentions.some((m, i) => m !== guarded.mentions[i]))) {
        return { error: i18n.t(translating ? 'generationCommon.translator.placeholderMismatch' : 'generationCommon.optimizer.mismatch') }
      }
      return { text: output ? lead + restored.prompt + trail : '' }
    },
  }
}
