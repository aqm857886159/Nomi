import path from "node:path";
import { extractTextTaskOutput } from "../shared/generationTextTaskResult";

import type { GenerationProviderOutput, GenerationProviderMaterializationResult, GenerationProviderTaskContext } from "./generationRuntimeAdapter";
import { receiptQueryMapping, type PaidSubmissionReceipt } from "../productionRun/paidSubmissionReceipt";
import { expectedMediaKind, requestEchoUrls, mediaKindOf, readTaskLastFrame, readTaskResponse, type ExpectedMediaKind } from "../tasks/taskResultReading";

import { firstString, isJsonRecord, readNestedRecord, type JsonRecord } from "../jsonUtils";
import { billingKindForTaskKind, type Mapping } from "../catalog/types";
import { firstMappedString, resolveTaskStatus } from "../tasks/responseParsing";
import { normalizedMode, type RememberedTask } from "./generationCatalogTaskTarget";

/** Every non-empty string in a string-or-string-array field. APIMart video
 * responses use both shapes (`videos[].url` can be an array); accepting the
 * documented and observed forms keeps materialization provider-owned. */
function urlStrings(value: unknown): string[] {
  if (typeof value === "string" && value.trim()) return [value.trim()];
  if (Array.isArray(value)) return value.filter((entry): entry is string => typeof entry === "string" && Boolean(entry.trim())).map((entry) => entry.trim());
  return [];
}

function firstUrlString(value: unknown): string | null {
  return urlStrings(value)[0] ?? null;
}

/** 一项产物里的全部地址（`url` 可能是数组）：每个地址都是这一笔的一份产物。 */
function outputUrls(value: unknown): string[] {
  const direct = urlStrings(value);
  if (direct.length) return direct;
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const item = value as JsonRecord;
  for (const key of ["url", "video_url", "image_url", "audio_url"]) {
    const nested = urlStrings(item[key]);
    if (nested.length) return nested;
  }
  return [];
}

/** Keep provider-provided names useful for data: loopback outputs without
 * allowing paths, control characters, or unbounded names into the workspace. */
function outputFileName(value: unknown): string | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const item = value as JsonRecord;
  for (const key of ["fileName", "filename", "name"]) {
    if (typeof item[key] !== "string") continue;
    const candidate = item[key].trim();
    if (!candidate || candidate.length > 120 || /[\\/\0\r\n]/.test(candidate)) continue;
    const base = path.basename(candidate);
    if (base === candidate && base !== "." && base !== "..") return base;
  }
  return undefined;
}

function outputThumbnailUrl(value: unknown): string | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const item = value as JsonRecord;
  for (const key of ["thumbnailUrl", "thumbnail_url", "poster", "poster_url"]) {
    const candidate = firstUrlString(item[key]);
    if (candidate) return candidate;
  }
  return undefined;
}

/**
 * 产物的**附带信息**（文件名 / 封面 / 供应商产物号），按 APIMart 式 `data.result.{images,videos,audios}` 结构读。
 * 它**不再是「结果地址在哪」的来源**（#1213）：地址只由 tasks/taskResultReading 读（先合同、再通用规则），
 * 这里只按地址把附带信息配上去，见 materializationOutputs。
 */
function materializationMetadata(raw: unknown): GenerationProviderOutput[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const payload = raw as JsonRecord;
  const data = payload.data && typeof payload.data === "object" && !Array.isArray(payload.data) ? payload.data as JsonRecord : payload;
  const result = data.result && typeof data.result === "object" && !Array.isArray(data.result) ? data.result as JsonRecord : data;
  const outputs: GenerationProviderOutput[] = [];
  for (const [key, kind] of [["images", "image"], ["videos", "video"], ["audios", "audio"]] as const) {
    const values = Array.isArray(result[key]) ? result[key] : [];
    for (const [index, value] of values.entries()) {
      const baseId = value && typeof value === "object" && !Array.isArray(value) && typeof (value as JsonRecord).id === "string"
        ? (value as JsonRecord).id as string
        : `${kind}-${index + 1}`;
      const fileName = outputFileName(value);
      const thumbnailUrl = kind === "video" ? outputThumbnailUrl(value) : undefined;
      for (const [k, url] of outputUrls(value).entries()) {
        const providerOutputId = k === 0 ? baseId : `${baseId}-${k + 1}`;
        outputs.push({ kind, url, providerOutputId, ...(fileName ? { fileName } : {}), ...(thumbnailUrl ? { thumbnailUrl } : {}) });
      }
    }
  }
  const directCandidates = [
    { kind: "video" as const, value: result.video_url },
    { kind: "audio" as const, value: result.audio_url },
    { kind: "image" as const, value: result.image_url ?? result.url },
  ];
  for (const candidate of directCandidates) {
    const directUrl = outputUrls(candidate.value)[0];
    if (!directUrl || outputs.some((output) => output.url === directUrl)) continue;
    const fileName = outputFileName(candidate.value) || outputFileName(result);
    outputs.push({ kind: candidate.kind, url: directUrl, ...(fileName ? { fileName } : {}) });
    break;
  }
  return outputs;
}

/**
 * 引擎 B 的产物：地址来自唯一读法（readTaskResponse 给的 assetUrls），种类按地址自身的媒体类型、
 * 认不出时按这条任务期望的种类；文件名 / 封面 / 产物号按地址从附带信息里配。
 */
function materializationOutputs(raw: unknown, assetUrls: readonly string[], wantedKind: ExpectedMediaKind | null): GenerationProviderOutput[] {
  const metadata = materializationMetadata(raw);
  // 产物号是这一份在本笔里的身份（落盘去重键 = 任务号 + 产物号）：同一笔里两份不能同号，否则第二份会落成第一份的文件。
  const taken = new Set<string>();
  return assetUrls.map((url, index) => {
    const known = metadata.find((item) => item.url === url);
    // 种类跟着任务走（知道要什么时）：地址扩展名只在不知道期望时作证据（V-1213：扩展名曾把视频任务改判成 image）。
    const kind = wantedKind ?? mediaKindOf(url) ?? known?.kind ?? "image";
    const preferred = known?.providerOutputId ?? `${kind}-${index + 1}`;
    let providerOutputId = preferred;
    for (let suffix = index + 1; taken.has(providerOutputId); suffix += 1) providerOutputId = `${preferred}#${suffix}`;
    taken.add(providerOutputId);
    return {
      ...(known ?? {}),
      kind,
      url,
      providerOutputId,
    };
  });
}

/**
 * 引擎 B 的取产物：按这条任务的 query 合同（没有就 null = 只用通用规则）经唯一读法取地址，再配附带信息。
 * echoUrls = 这笔任务请求里出现过的地址（提交时发出去的封存 body + 账本里冻结合同的参数），回显的一律不当产物。
 */
export function readMaterializationOutputs(
  raw: unknown,
  query: { responseMapping: JsonRecord | null; statusMapping?: Record<string, string[]> } | null,
  wantedKind: ExpectedMediaKind | null,
  echoUrls: ReadonlySet<string>,
): GenerationProviderOutput[] {
  const reading = readTaskResponse({ response: raw, responseMapping: query?.responseMapping ?? null, statusMapping: query?.statusMapping, wantedKind, echoUrls });
  return materializationOutputs(raw, reading.assetUrls, wantedKind);
}

/** An async acknowledgement may echo the submitted prompt before a result exists. */
export function directRefinement(raw: unknown, mapping: Mapping) {
  const responseMapping = mapping.create.response_mapping ?? null;
  if (!isJsonRecord(raw) || !extractTextTaskOutput(raw, responseMapping)) return undefined;
  const status = firstString(firstMappedString(raw, responseMapping, "status"), raw.status, readNestedRecord(raw, ["data", "status"]));
  if (status && resolveTaskStatus(raw, responseMapping, mapping.statusMapping, []).status !== "succeeded") return undefined;
  return { raw, responseMapping };
}

/** A synchronous response may have a billing/request id as well as the finished result. */
export function catalogDirectReceipt(receipt: PaidSubmissionReceipt | undefined, parameters: unknown) {
  if (receipt?.source !== "catalog" || !receipt.mapping) return undefined;
  const mapping = receipt.mapping;
  const format = { responseMapping: mapping.create.response_mapping ?? null, statusMapping: mapping.statusMapping };
  if (mapping.taskKind === "prompt_refine") return directRefinement(receipt.rawAcceptance, mapping);
  return readMaterializationOutputs(receipt.rawAcceptance, format, expectedMediaKind(receipt.model.kind), requestEchoUrls(parameters)).length ? format : undefined;
}

/** 只认封存回执中按原任务号另取 JSON 产物的 GET。状态和产物同址的通道仍只读一次。 */
export function separateCatalogResult(receipt: PaidSubmissionReceipt | undefined) {
  if (receipt?.source !== "catalog" || receipt.remoteTaskId !== receipt.taskId) return;
  const { query, result } = receiptQueryMapping(receipt) ?? {};
  if (!query || !result || result.path === query.path || result.method !== "GET") return;
  if (!result.path.includes("{{providerMeta.task_id}}") || !result.response_mapping?.assets) return;
  if (result.body != null || result.process || result.localEngine || result.multipart || result.mediaResponse ||
    result.audioResponse || result.request_transform || result.response_transform) return;
  return result;
}

export function materializeCatalogResult(
  input: { raw?: unknown; context: GenerationProviderTaskContext },
  remembered: RememberedTask | undefined,
  resolveMapping: () => Mapping | undefined,
  vendorKey: string,
): GenerationProviderMaterializationResult {
  const { raw, context } = input;
  const receipt = context?.acceptance;
  const direct = receipt ? catalogDirectReceipt(receipt, context.parameters) : remembered?.directText;
  // A uniform query endpoint alone cannot tell us the expected output kind.
  const taskKind = receipt?.mapping?.taskKind ?? remembered?.taskKind ?? normalizedMode(context?.mode);
  let mapping = receipt?.mapping;
  if (!direct && !mapping) {
    try { mapping = resolveMapping(); } catch { /* Unknown route: only generic response shapes are available. */ }
  }
  const operation = separateCatalogResult(receipt) ?? mapping?.query;
  const query = direct ?? (operation ? { responseMapping: operation.response_mapping ?? null, statusMapping: mapping?.statusMapping } : null);
  const kind = taskKind ? billingKindForTaskKind(taskKind) : undefined;
  if (kind === "text") {
    const text = extractTextTaskOutput(raw, query?.responseMapping ?? mapping?.create.response_mapping);
    return { outputs: [], ...(text ? { text } : {}), raw };
  }
  const echoUrls = new Set([...(remembered?.echoUrls ?? []), ...requestEchoUrls(context?.parameters)]);
  const outputs = readMaterializationOutputs(raw, query, kind ? expectedMediaKind(kind) : null, echoUrls);
  const [first, ...rest] = outputs;
  const lastFrame = first?.kind === "video"
    ? readTaskLastFrame({ vendorKey, parameters: context?.parameters, createBody: mapping?.create.body, response: raw, videoUrl: first.url, echoUrls })
    : undefined;
  return { outputs: lastFrame ? [{ ...first, lastFrame }, ...rest] : outputs, raw };
}
