import type { McpDisplayLocale } from "../mcpToolDisplayTitles";

/**
 * 生成提示词（图 / 视频 / 音频 prompt）的唯一语言规则。
 *
 * 2026-09-10 d2bb622c1 的原意是「用户要直接阅读和修改提示词，外语提示词等于逼他们查词典」；
 * 按该原意，生成提示词跟随用户的语言（默认以当前界面语言为准，用户明说要别的语言时照用户），
 * 只在此处计算一份，供主进程 `buildLanguageRule` 与画布专长层 `buildStaticAgentSystemPrompt` 共用。
 */
export function buildGenerationPromptLanguageRule(locale: McpDisplayLocale): string {
  return locale === "en"
    ? "Write every image/video/audio generation prompt in the user's language (English by default, matching this UI, unless the user explicitly requests another language) so the user can read and edit those prompts directly."
    : "送进生成模型的提示词（图/视频/音频的生成 prompt）使用用户的语言书写（默认以当前简体中文界面为准，用户明确要求其他语言时按用户要求），方便用户直接阅读和修改。";
}
