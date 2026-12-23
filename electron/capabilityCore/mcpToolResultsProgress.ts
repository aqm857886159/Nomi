import { desktopT } from "../desktopStrings";
import type { ResultLocale } from "./mcpToolResults";

const str = (value: unknown): string => (typeof value === "string" ? value : "");

/** A1 · 长任务的进度起始帧（参数回显版「已受理 · kling · video」）；null = 该工具不发。 */
export function buildProgressStartMessage(
  toolName: string,
  args: Record<string, unknown>,
  locale: ResultLocale = "zh-CN",
): string | null {
  if (toolName === "nomi_run_start") {
    return [desktopT("run.creating", {}, locale), str(args.playbook) || null]
      .filter(Boolean)
      .join(" · ");
  }
  return null;
}
