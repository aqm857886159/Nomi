// 创作者自己那台 ComfyUI 的只读出口：查一单的历史、取它的产物。只认会话里填的那个地址，不跟跳转。
import { comfyuiHistoryTransform } from "../catalog/comfyuiLocal";
import { hardenedFetch } from "../hardenedFetch";
import type { ComfyProductionRunnerDependencies } from "./comfyuiConnector";

/** The server has not given us a result. Once it has, import errors must not enable resubmission. */
export class ComfyHistoryUndeterminedError extends Error {}

export function comfyOrigin(address: string | undefined): { baseUrl: string; origin: string } {
  const baseUrl = String(address || "http://127.0.0.1:8188").trim().replace(/\/+$/, "");
  const parsed = parseUrl(baseUrl, "comfy_origin_invalid");
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("comfy_origin_invalid");
  }
  return { baseUrl, origin: parsed.origin };
}

function parseUrl(url: string, code: string): URL {
  try {
    return new URL(url);
  } catch {
    throw new Error(code);
  }
}

export function comfyHistoryOf(address: string | undefined): Pick<ComfyProductionRunnerDependencies, "readHistory" | "readView"> {
  const target = comfyOrigin(address);
  return {
    readHistory: async (promptId) => {
      const url = parseUrl(`${target.baseUrl}/history/${encodeURIComponent(promptId)}`, "comfy_url_invalid");
      const fetched = await hardenedFetch(url.toString(), {
        allowRedirect: false,
        maxBytes: 8 * 1024 * 1024,
        allowContentTypes: ["application/json", "text/json", "text/plain"],
      });
      let raw: unknown;
      try {
        raw = JSON.parse(fetched.bytes.toString("utf8"));
      } catch {
        throw new Error("comfy_history_invalid_response");
      }
      const normalized = comfyuiHistoryTransform(raw, { baseUrl: target.baseUrl });
      if (normalized && typeof normalized === "object" && !Array.isArray(normalized)) {
        const record = normalized as Record<string, unknown>;
        if (typeof record.error === "string" && record.error.trim()) return { status: "failed" as const, error: record.error };
        const output = (["image_url", "video_url", "model_url"] as const)
          .map((key) => ({ key, url: record[key] }))
          .find((entry) => typeof entry.url === "string" && entry.url.trim());
        if (output) {
          const contentType =
            output.key === "video_url" ? "video/*" : output.key === "model_url" ? "model/gltf-binary" : "image/*";
          return { status: "succeeded" as const, outputs: [{ url: output.url as string, contentType }] };
        }
      }
      return { status: "queued" as const };
    },
    readView: async (url) => {
      const parsed = parseUrl(url, "comfy_view_url_invalid");
      if (parsed.origin !== target.origin) throw new Error("comfy_view_origin_mismatch");
      const fetched = await hardenedFetch(parsed.toString(), {
        allowRedirect: false,
        maxBytes: 25 * 1024 * 1024,
        allowContentTypes: ["image/", "video/", "audio/", "model/", "application/octet-stream"],
      });
      return { bytes: fetched.bytes, contentType: fetched.contentType };
    },
  };
}

/** Only a positive membership result proves the same prompt is still queued or running. */
export async function comfyPromptInQueue(address: string | undefined, promptId: string): Promise<boolean> {
  const target = comfyOrigin(address);
  const response = await hardenedFetch(`${target.baseUrl}/queue`, {
    allowRedirect: false,
    maxBytes: 8 * 1024 * 1024,
    allowContentTypes: ["application/json", "text/json", "text/plain"],
  });
  const queue = JSON.parse(response.bytes.toString("utf8")) as { queue_pending?: unknown; queue_running?: unknown };
  return [queue.queue_pending, queue.queue_running].some((rows) =>
    Array.isArray(rows) && rows.some((row: unknown) => Array.isArray(row) && row[1] === promptId));
}
