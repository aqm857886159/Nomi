import { desktopT } from "../../desktopStrings";
import type { McpDisplayLocale } from "../mcpToolDisplayTitles";

/**
 * 生成提示词（图 / 视频 / 音频 prompt）的唯一语言规则。
 *
 * 2026-09-10 d2bb622c1 的原意是「用户要直接阅读和修改提示词，外语提示词等于逼他们查词典」；
 * 按该原意，生成提示词跟随用户的语言（默认以当前界面语言为准，用户明说要别的语言时照用户），
 * 只在此处计算一份，由主进程 `buildLanguageRule` 放进共享身份；各面的专长层不再各说一遍。
 */
export function buildGenerationPromptLanguageRule(locale: McpDisplayLocale): string {
  return desktopT("agent.generationLanguage", {}, locale);
}
