import { desktopT, type DesktopTranslationKey } from "../desktopStrings";

export type ResultLocale = "zh-CN" | "en";

export type ResultFormatContext = { locale: ResultLocale };

export function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function rec(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** 参数回显行（样张⑧）：只回显真实收到的参数，缺的不编。 */
export function echoLine(parts: Array<string | null | undefined>): string | null {
  const kept = parts.filter((part): part is string => Boolean(part && part.trim()));
  return kept.length ? kept.join(" · ") : null;
}

export function truncate(text: string, max = 40): string {
  const trimmed = text.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
}

/** B3：信任档位人话标签（合同/状态/改档转述都用这一处）。 */
const TRUST_LABEL: Record<string, DesktopTranslationKey> = {
  key_confirm: "trust.key_confirm",
  budget_only: "trust.budget_only",
  confirm_all: "trust.confirm_all",
};

export function trustLabel(ctx: ResultFormatContext, level: string): string {
  const hint = TRUST_LABEL[level] || TRUST_LABEL.key_confirm;
  return desktopT(hint, {}, ctx.locale);
}

export type ToolOutcome = {
  /** CLI 文本（模型转述原材料）。null = 该工具维持 JSON 直出（画布低层工具）。 */
  text: string | null;
  /** structuredContent.nomiOutcome：模型可靠读取的稳定字段。null = 不附加。 */
  outcome: Record<string, unknown> | null;
};

export type RunOutcomeScope = Readonly<{
  runId: string;
  projectId: string;
  openInNomi: string;
  openLine: string;
}>;
