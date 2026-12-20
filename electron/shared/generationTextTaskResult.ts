import { isJsonRecord, readNestedRecord, trim } from "../jsonUtils";

function contentText(content: unknown): string {
  if (!Array.isArray(content)) return trim(content);
  return content.map(part => typeof part === "string" ? part : isJsonRecord(part) ? trim(part.text) : "").join("").trim();
}

/** Prefer the operation's explicit result paths over generic fields that can echo the input. */
export function extractTextTaskOutput(raw: unknown, responseMapping?: Record<string, unknown> | null): string {
  if (!isJsonRecord(raw)) return "";
  for (const field of ["text", "prompt", "content", "output"]) {
    const candidates = responseMapping?.[field];
    for (const path of Array.isArray(candidates) ? candidates : [candidates]) {
      if (!trim(path)) continue;
      const parts = trim(path).replace(/^\$\./, "").replace(/\[(\d+)\]/g, ".$1").split(".");
      const value = contentText(readNestedRecord(raw, parts));
      if (value) return value;
    }
  }
  const prompt = trim(readNestedRecord(raw, ["data", "result", "prompt"])) || trim(readNestedRecord(raw, ["result", "prompt"]));
  if (prompt) return prompt;
  if (Array.isArray(raw.choices)) {
    for (const choice of raw.choices) {
      if (!isJsonRecord(choice)) continue;
      const text = contentText(isJsonRecord(choice.message) ? choice.message.content : undefined) || trim(choice.text);
      if (text) return text;
    }
  }
  return contentText(raw.content) || trim(raw.text) || trim(raw.prompt);
}
