// 本地 ComfyUI 健康探测。设置卡读取摘要和协议，后台连接事实只取实例的系统统计。
import { getComfyuiCapabilities } from "./comfyui/capabilityStore";
import { comfyuiEndpoint, normalizeComfyuiBaseUrl } from "./comfyui/endpointResolver";
import { appFetch } from "./appFetch";
import { isJsonRecord, type JsonRecord } from "./jsonUtils";
import { readOnlyConnectionFailureStatus, type ReadOnlyConnectionStatus } from "./networkErrorDetails";

export type ComfyuiProbeResult =
  | { ok: true; summary: string; version?: string; protocol: "enhanced" | "compatibility" }
  | { ok: false; error: string };

type ComfyuiProbeDeps = { fetchImpl?: typeof fetch; timeoutMs?: number };

type SystemStatsProbe =
  | { status: "ready"; system: JsonRecord; devices: JsonRecord[] }
  | { status: Exclude<ReadOnlyConnectionStatus, "ready">; error: string };

async function readComfyuiSystemStats(
  base: string,
  { fetchImpl = appFetch, timeoutMs = 3500 }: ComfyuiProbeDeps = {},
  redirect?: RequestRedirect,
): Promise<SystemStatsProbe> {
  try {
    const response = await fetchImpl(comfyuiEndpoint(base, "systemStats"), {
      method: "GET",
      signal: AbortSignal.timeout(timeoutMs),
      redirect,
    });
    if (!response.ok) return { status: "unknown", error: `ComfyUI 返回 HTTP ${response.status}` };
    const data: unknown = await response.json();
    if (!isJsonRecord(data) || !isJsonRecord(data.system) || !Array.isArray(data.devices) || !data.devices.every(isJsonRecord)) {
      return { status: "unknown", error: "ComfyUI 返回了无法识别的系统状态" };
    }
    return { status: "ready", system: data.system, devices: data.devices };
  } catch (error) {
    const status = readOnlyConnectionFailureStatus(error);
    const message = error instanceof Error ? error.message : String(error);
    return {
      status,
      error: status === "unreachable" || /abort|timeout|ECONNREFUSED|fetch failed|network/i.test(message)
        ? "没连上（确认 ComfyUI 已在该地址启动）"
        : message,
    };
  }
}

export function configuredComfyuiProbeAddress(baseUrl: string): string | undefined {
  const value = baseUrl.trim();
  if (!value) return;
  try {
    const address = new URL(value.includes("://") ? value : `http://${value}`);
    if ((address.protocol !== "http:" && address.protocol !== "https:") ||
      address.username || address.password || address.search || address.hash) return;
  } catch {
    return;
  }
  return normalizeComfyuiBaseUrl(value);
}

/** Check the enabled instance supplied by the caller, including its configured path prefix. */
export async function probeComfyuiConnection(
  baseUrl: string,
  deps: ComfyuiProbeDeps = {},
): Promise<{ status: ReadOnlyConnectionStatus }> {
  const address = configuredComfyuiProbeAddress(baseUrl);
  if (!address) return { status: "unknown" };
  const probe = await readComfyuiSystemStats(address, deps, "error");
  return { status: probe.status };
}

/** The settings card is advisory. Its configured instance can reuse the same system-stats observation. */
export async function probeComfyuiSystemStats(
  baseUrl: string,
  observe?: (observation: Promise<{ status: ReadOnlyConnectionStatus }>) => void,
): Promise<ComfyuiProbeResult> {
  const base = normalizeComfyuiBaseUrl(baseUrl);
  const capabilitiesPromise = getComfyuiCapabilities(base, true);
  const observation = readComfyuiSystemStats(base, undefined, observe ? "error" : undefined);
  observe?.(observation.then(({ status }) => ({ status })));
  const probe = await observation;
  if (probe.status !== "ready") return { ok: false, error: probe.error };

  const { system, devices } = probe;
  const device = devices[0];
  const parts: string[] = [];
  const python = typeof system.python_version === "string" ? system.python_version.split(" ")[0] : "";
  if (python) parts.push(`Python ${python}`);
  if (device) {
    const name = typeof device.name === "string" ? device.name.replace(/^cuda:\d+\s*/i, "").trim() : "";
    if (name) parts.push(name);
    const vram = Number(device.vram_total);
    if (Number.isFinite(vram) && vram > 0) parts.push(`${Math.round(vram / 1024 / 1024 / 1024)}GB 显存`);
  }
  const version = typeof system.comfyui_version === "string" ? system.comfyui_version : undefined;
  const capabilities = await capabilitiesPromise;
  return {
    ok: true,
    summary: parts.join(" · ") || "已连上 ComfyUI",
    version,
    protocol: capabilities.featuresEndpoint ? "enhanced" : "compatibility",
  };
}
