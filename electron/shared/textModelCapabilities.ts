import type { TextModelProtocol } from "./modelFacts.generated.js";

/** Explicit tool-calling capability declaration (`true` / `false`), or `undefined` when undeclared. */
export function declaredToolCallsSupport(meta: unknown): boolean | undefined {
  if (!meta || typeof meta !== "object") return undefined;
  const value = (meta as { supportsToolCalls?: unknown }).supportsToolCalls;
  return typeof value === "boolean" ? value : undefined;
}

/** Missing metadata preserves existing API models; explicit false is authoritative. */
export function modelSupportsToolCalls(meta: unknown): boolean {
  return declaredToolCallsSupport(meta) !== false;
}

/**
 * Single-source strict tool-calling resolution matching pi-ai wire behavior:
 *   - openai-compatible: false by default on relays unless compat.supportsStrictMode === true;
 *   - openai-responses: compat.supportsStrictMode === true (pi-ai defaults false);
 *   - anthropic: compat.supportsStrictTools === true (pi-ai defaults false);
 *   - google-generative-ai: explicit compat.supportsStrictMode when boolean, otherwise Gemini major >= 3 (VALIDATED mode).
 */
export function resolveStrictToolCallingSupport(config: {
  kind: TextModelProtocol;
  modelId: string;
  compat?: Record<string, unknown>;
}): { supported: boolean; source: "explicit-compat" | "relay-safe-default" | "google-native-version" } {
  if (config.kind === "anthropic") {
    const declared = config.compat?.supportsStrictTools;
    return typeof declared === "boolean"
      ? { supported: declared, source: "explicit-compat" }
      : { supported: false, source: "relay-safe-default" };
  }
  const declared = config.compat?.supportsStrictMode;
  if (typeof declared === "boolean") return { supported: declared, source: "explicit-compat" };
  if (config.kind === "google-generative-ai") {
    const match = /(?:^|\/)gemini-(\d+)/i.exec(config.modelId.trim());
    const major = match ? Number(match[1]) : undefined;
    return { supported: major !== undefined && major >= 3, source: "google-native-version" };
  }
  return { supported: false, source: "relay-safe-default" };
}
