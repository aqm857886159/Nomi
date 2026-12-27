import i18n from '../../i18n'
import { cleanRewriteOutput } from '../creation/aiRewrite/rewritePrompt'
import { hasMentions } from './promptMentions'
import { buildTranslatePrompt, cleanTranslationOutput, detectTranslateDirection, protectMentions, restoreMentions, splitOuterWhitespace } from './promptTranslate'

export type PromptIntent = 'image' | 'video' | 'translate'

/** 只是帮他往下写、没说要改什么（或者框还空着）：写出来的字接在后面，他写好的一个字不动。 */
export const isPromptContinued = (original: string, idea: string): boolean => !original.trim() || !idea.trim()

/** 组写法要求。导出供单测：铁律有没有真进 prompt 必须可验（W4）。`shot` 是分镜里这一镜写的字。 */
export function buildWritePrompt({ original, idea = '', isVideo, hasReferences = false, shot = '' }: {
  original: string; idea?: string; isVideo: boolean; hasReferences?: boolean; shot?: string
}): string {
  const blank = !original.trim()
  const continued = isPromptContinued(original, idea)
  return [
    i18n.t(blank ? 'generationCommon.optimizer.blankIntro' : continued ? 'generationCommon.optimizer.continueIntro' : 'generationCommon.optimizer.intro', {
      kind: i18n.t(isVideo ? 'generationCommon.optimizer.videoKind' : 'generationCommon.optimizer.imageKind'),
      resultType: i18n.t(isVideo ? 'generationCommon.optimizer.videoResult' : 'generationCommon.optimizer.imageResult'),
    }),
    blank ? '' : `"""\n${original}\n"""`,
    idea ? i18n.t('generationCommon.optimizer.idea', { idea }) : '',
    shot.trim() ? i18n.t('generationCommon.optimizer.shot', { shot: shot.trim() }) : '',
    i18n.t(isVideo ? 'generationCommon.optimizer.videoDetails' : 'generationCommon.optimizer.imageDetails'),
    // W4：视频镜额外注入污染词铁律（director-shot-translation 同源）——运镜/动作描述最容易在这翻车。
    isVideo ? i18n.t('generationCommon.optimizer.pollutionRule') : '',
    hasReferences && !continued ? i18n.t('generationCommon.optimizer.keepReferences') : '',
    continued && !blank ? i18n.t('generationCommon.optimizer.continueRule', { example: '⟦1⟧' }) : i18n.t('generationCommon.optimizer.outputRule'),
  ]
    .filter(Boolean)
    .join('\n')
}

/** 英文两个词之间补一个空格；他自己已经打了空格、换了行就不补。 */
const joinsWords = (before: string, next: string) => /[\w,.;:!?)"'’”]$/.test(before) && /^[\w"'“(]/.test(next)

/** The model only sees numbered tokens. Keep the originals in this request's closure. */
export function preparePromptRewrite(original: string, idea: string, intent: PromptIntent, shot = '') {
  const { lead, core, trail } = splitOuterWhitespace(original)
  const guarded = protectMentions(core)
  const translating = intent === 'translate'
  const direction = detectTranslateDirection(core)
  if (translating && !direction) return null
  const continued = !translating && isPromptContinued(core, idea)
  const prompt = translating && direction
    ? buildTranslatePrompt(guarded.text, direction, guarded.mentions.length)
    : buildWritePrompt({ original: guarded.text, idea, isVideo: intent === 'video', hasReferences: guarded.mentions.length > 0, shot })
  return {
    prompt,
    read(raw: string): { text: string } | { error: string } {
      const mismatch = () => ({ error: i18n.t(translating ? 'generationCommon.translator.placeholderMismatch' : 'generationCommon.optimizer.mismatch') })
      const output = translating ? cleanTranslationOutput(raw) : cleanRewriteOutput(raw, guarded.text)
      if (continued) {
        // 有的模型会把前文也抄一遍。
        const next = core && output.startsWith(guarded.text) ? output.slice(guarded.text.length) : output
        if (!restoreMentions(next, []).ok || hasMentions(next)) return mismatch()
        return { text: next.trim() && !trail && joinsWords(core, next) ? ` ${next}` : next.trim() && next }
      }
      const restored = restoreMentions(output, guarded.mentions)
      // Translation can move a reference. Inline review keeps the real chips fixed between the compared text runs.
      if (!restored.ok || hasMentions(output) || (!translating && protectMentions(restored.prompt).mentions.some((m, i) => m !== guarded.mentions[i]))) return mismatch()
      return { text: output ? lead + restored.prompt + trail : '' }
    },
  }
}
