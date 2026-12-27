// Agent 工具入参被拒收 → **一份** issue 清单 → **一个**格式器（2026-11-07）。
//
// 用户原话（11-07）：「经常出现什么参数不对 重试等问题」。拆开看是三个校验点各说各的话：
//   · pi 的形状校验（`@earendil-works/pi-schema`）：`Validation failed for tool "X"`
//     ——默认不说近似键或合法枚举，后面再回显入参；
//   · 契约 parse（Zod）：裸 issue JSON，或只有「expected one of …」；
//   · 准入层（模型档案）：中文好句子，但字段事实只在散文里。
// 模型拿到的是三种格式，面板只能去正则其中一种。这里把三个来源先收成同一份结构化清单
// （字段路径、收到的短值、合法值或近似键、范围），再由同一个函数写成模型读的那几行；
// 面板读同一份清单的公开投影（不带收到的值），按 `kind` 出本地话。
//
// Zod / pi-schema 只取结构，不引入校验器。渲染层要读它的类型，主进程两种岛
// （NodeNext `.mts` 与 CommonJS）都要调它的函数。
import { sanitizeCapabilityErrorText, toolField } from "../agentCapabilities/capabilityErrorProjection";
import { SurfacePortWireError } from "../surfacePortBinding";
import { hasCredentialBearingDiagnostic, isToolInputIssueKind, type LaneToolPublicIssue } from "./laneToolFailureEnvelope";

export type { LaneToolPublicIssue } from "./laneToolFailureEnvelope";

/** 进模型那一份：公开投影 + 两样只给模型的东西（收到的短值、我们自己写的约束原话）。 */
export interface ToolInputIssue extends LaneToolPublicIssue {
  /** 收到的值，**只在它是短标量时**带（数字、布尔、null、≤32 字的字符串）。模型刚自己发的，不是新泄露。 */
  readonly received?: string;
  /** 我们契约里写的约束原话（英文，给模型）；填错固定词时是那一格自己的说明。不进公开信封。 */
  readonly note?: string;
}

/** 一次拒收最多列几条。`anyOf` 每个分支各报一条，不封顶会刷屏。 */
const TOOL_INPUT_ISSUE_LIMIT = 8;
/** 「这一层可填的字段」最多列几个。 */
const ALLOWED_FIELD_LIMIT = 24;
const RECEIVED_TEXT_LIMIT = 32;

type JsonSchemaNode = Readonly<{
  type?: unknown;
  properties?: Readonly<Record<string, JsonSchemaNode>>;
  additionalProperties?: unknown;
  items?: unknown;
  anyOf?: readonly JsonSchemaNode[];
  oneOf?: readonly JsonSchemaNode[];
  allOf?: readonly JsonSchemaNode[];
  enum?: readonly unknown[];
  const?: unknown;
  description?: string;
}>;

// ── 近似键 ────────────────────────────────────────────────────────────────

/** Levenshtein 距离。 */
function editDistance(left: string, right: string): number {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let diagonal = previous[0]!;
    previous[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const candidateCost = Math.min(previous[j]! + 1, previous[j - 1]! + 1, diagonal + (left[i - 1] === right[j - 1] ? 0 : 1));
      diagonal = previous[j]!;
      previous[j] = candidateCost;
    }
  }
  return previous[right.length]!;
}

// 点号也折掉：模型 id 的版本号两种写法都有（`doubao-seedream-4.5` ↔ `doubao-seedream-4-5-251128`，2026-11-08 真实轨迹）。
// 字段键里本来没有点号，这一条对它们不改任何结果。
/** 近似比较用的折叠：小写，去掉 `_` `-` `.` 空白。全仓近似键的唯一折法（模型名字查表的「近似写法」也用它）。 */
export const foldKey = (key: string): string => key.toLowerCase().replace(/[_\-.\s]/g, "");
const folded = foldKey;

/**
 * 「你是不是想写这个」的**唯一判法**：返回这一档对得上的全部候选及距离，短的在前（编辑距离档先按距离、再按长度排；前两档算差 0）。
 *
 * 接近有三种，按这个顺序认，命中一档就停：
 *   ① 只差大小写 / 下划线 / 连字符 / 点号（`aspect_ratio` ↔ `aspectRatio`）；
 *   ② 前后缀匹配且写的那个至少 4 个字（`duration` → `durationSec`、`ratio` → `aspectRatio`、`frame` → `endFrame` + `startFrame`）；
 *   ③ 编辑距离 ≤ 键长的 1/3（至少 1，最多 3）——准入层原来那条阈值，原样搬过来（它是唯一 owner 了）。
 */
function rankedCloseKeys(written: string, candidates: readonly string[]): Array<{ key: string; distance: number }> {
  const target = folded(written);
  if (!target) return [];
  const unique = [...new Set(candidates)];
  const exact = unique
    .filter((candidate) => folded(candidate) === target)
    .sort((left, right) => left.length - right.length);
  if (exact.length > 0) return exact.map((key) => ({ key, distance: 0 }));
  if (target.length >= 4) {
    const contained = unique
      .filter((candidate) => {
        const other = folded(candidate);
        return other.startsWith(target) || other.endsWith(target) || (other.length >= 4 && target.startsWith(other));
      })
      .sort((left, right) => left.length - right.length);
    if (contained.length > 0) return contained.map((key) => ({ key, distance: 0 }));
  }
  const budget = Math.min(3, Math.max(1, Math.floor(written.length / 3)));
  return unique
    .map((key) => ({ key, distance: editDistance(written.toLowerCase(), key.toLowerCase()) }))
    .filter((entry) => entry.distance <= budget)
    .sort((left, right) => left.distance - right.distance || left.key.length - right.key.length);
}

/** 模型名取法：返回这一档对得上的全部候选，短的在前（编辑距离档先按距离、再按长度排）。 */
export function closeKeys(written: string, candidates: readonly string[]): string[] {
  return rankedCloseKeys(written, candidates).map((entry) => entry.key);
}

/**
 * 字段提示取法：只取明显最近的那个，第二个和它一样近就不猜——前两档都算差 0，所以 `frame` 对 `startFrame` / `endFrame` 仍不猜。
 * 模型名要「最像的几个」，直接用 `closeKeys`（同一个判法、两种取法）。
 */
export function closestKey(written: string, candidates: readonly string[]): string | undefined {
  const hits = rankedCloseKeys(written, candidates);
  if (hits.length === 0) return undefined;
  if (hits.length > 1 && hits[1]!.distance === hits[0]!.distance) return undefined;
  return hits[0]!.key;
}

// ── 小工具 ────────────────────────────────────────────────────────────────

function joinPath(segments: readonly (string | number)[]): string {
  return segments.length > 0 ? segments.map(String).join(".") : "(root)";
}

function valueAt(root: unknown, segments: readonly (string | number)[]): unknown {
  let current: unknown = root;
  for (const segment of segments) {
    if (!current || typeof current !== "object") return undefined;
    current = (current as Record<string | number, unknown>)[segment as string | number];
  }
  return current;
}

function typeNameOf(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number" && Number.isInteger(value)) return "integer";
  return typeof value;
}

/** 收到的值能不能回给模型：只认短标量。对象、数组、长字符串（多半是用户正文）一律不带。 */
function receivedOf(value: unknown): string | undefined {
  if (value === null || typeof value === "number" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "string" && value.length <= RECEIVED_TEXT_LIMIT) return JSON.stringify(value);
  return undefined;
}

function schemaBranches(node: JsonSchemaNode): JsonSchemaNode[] {
  return [node, ...(node.anyOf ?? []), ...(node.oneOf ?? []), ...(node.allOf ?? [])];
}

const fixedValues = ({ enum: values, const: only }: JsonSchemaNode): readonly unknown[] => values ?? (only === undefined ? [] : [only]);

/** 几种填法里模型写的是哪一种：排在 `segment` 前面的固定词要对得上。一种都对不上，就都算。 */
function writtenBranches(node: JsonSchemaNode, value: unknown, segment?: string): JsonSchemaNode[] {
  const branches = schemaBranches(node).filter((branch) => segment === undefined || fieldOf(branch, segment));
  const written = branches.filter((branch) => {
    const keys = Object.keys(branch.properties ?? {});
    return keys.slice(0, segment !== undefined && keys.includes(segment) ? keys.indexOf(segment) : undefined).every((key) => {
      const fixed = fixedValues(branch.properties![key]!);
      const got = valueAt(value, [key]);
      return got === undefined || fixed.length === 0 || fixed.includes(got);
    });
  });
  return written.some((branch) => branch !== node) ? written : branches;
}

function fieldOf(branch: JsonSchemaNode, segment: string): JsonSchemaNode | undefined {
  if (branch.properties && Object.prototype.hasOwnProperty.call(branch.properties, segment)) return branch.properties[segment];
  if (/^\d+$/.test(segment) && branch.items && typeof branch.items === "object" && !Array.isArray(branch.items)) return branch.items as JsonSchemaNode;
  return branch.additionalProperties && typeof branch.additionalProperties === "object" ? branch.additionalProperties as JsonSchemaNode : undefined;
}

/** 沿实例路径走模型可见的 JSON Schema，拿到那一层的 schema。同一格在几种填法里都有，就并在一起。 */
function schemaNodeAt(schema: unknown, segments: readonly (string | number)[], args: unknown): JsonSchemaNode | undefined {
  let node = schema as JsonSchemaNode | undefined;
  for (const [depth, raw] of segments.entries()) {
    if (!node) return undefined;
    const found: JsonSchemaNode[] = writtenBranches(node, valueAt(args, segments.slice(0, depth)), String(raw)).map((branch) => fieldOf(branch, String(raw))!);
    node = found.length > 1 ? { anyOf: found.flatMap(schemaBranches) } : found[0];
  }
  return node;
}

/** 固定词填错：能填什么、最像哪个；那一格自己有说明就一起回，只列能填什么，模型不知道它想写的该放哪儿。 */
function notAllowed(schema: unknown, segments: readonly (string | number)[], args: unknown, allowed: readonly string[], received?: string): ToolInputIssue {
  const value = valueAt(args, segments);
  const nearest = typeof value === "string" ? closestKey(value, allowed) : undefined;
  const node = schema === undefined ? undefined : schemaNodeAt(schema, segments, args);
  const note = node && schemaBranches(node).find((branch) => branch.description)?.description;
  return { path: joinPath(segments), kind: "not_allowed", allowed, ...(nearest ? { nearest } : {}), ...(received ? { received } : {}), ...(note ? { note } : {}) };
}

/** 那一层能填的字段名（声明顺序）。 */
function fieldsAt(schema: unknown, segments: readonly (string | number)[], args: unknown): string[] {
  const node = schemaNodeAt(schema, segments, args);
  return node ? [...new Set(writtenBranches(node, valueAt(args, segments)).flatMap((branch) => Object.keys(branch.properties ?? {})))] : [];
}

function unknownFieldIssue(objectPath: readonly (string | number)[], key: string, schema: unknown, args: unknown): ToolInputIssue {
  const allowed = schema === undefined ? [] : fieldsAt(schema, objectPath, args);
  const nearest = allowed.length > 0 ? closestKey(key, allowed) : undefined;
  return {
    path: joinPath([...objectPath, key]), kind: "unknown_field",
    ...(allowed.length > 0 ? { allowed: allowed.slice(0, ALLOWED_FIELD_LIMIT) } : {}),
    ...(nearest ? { nearest } : {}),
  };
}

function dedupe(issues: readonly ToolInputIssue[]): ToolInputIssue[] {
  const seen = new Set<string>();
  const out: ToolInputIssue[] = [];
  for (const issue of issues) {
    const key = `${issue.path}\u0000${issue.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(safeToolIssue(issue));
    if (out.length >= TOOL_INPUT_ISSUE_LIMIT) break;
  }
  return out;
}

// ── 来源一：Zod（契约 parse） ─────────────────────────────────────────────

/** Zod v3 issue 的结构子集（只取结构，不 import zod）。 */
type ZodLikeIssue = Readonly<{
  code: string;
  path: readonly (string | number)[];
  message: string;
  expected?: unknown;
  received?: unknown;
  options?: readonly unknown[];
  values?: readonly unknown[];
  keys?: readonly string[];
  minimum?: unknown;
  maximum?: unknown;
  type?: string;
}>;

/** 一个异常是不是 ZodError（按结构认：跨包、跨岛的 `instanceof` 不可靠）。 */
export function zodIssuesOfError(error: unknown): readonly ZodLikeIssue[] | undefined {
  if (!error || typeof error !== "object") return undefined;
  const candidate = error as { name?: unknown; issues?: unknown };
  if (candidate.name !== "ZodError" || !Array.isArray(candidate.issues)) return undefined;
  return candidate.issues.filter((item): item is ZodLikeIssue =>
    Boolean(item && typeof item.code === "string" && Array.isArray(item.path)));
}

export function issuesFromZod(zodIssues: readonly ZodLikeIssue[], args: unknown, schema?: unknown): ToolInputIssue[] {
  const out: ToolInputIssue[] = [];
  // 执行期抛出的 ZodError 校验的是契约语义输入，不是模型发来的那份参数——那时手里没有 args，
  // 「值不在」不能当「缺字段」读，只认 Zod 自己说的 `received: "undefined"`。
  const known = args !== undefined;
  for (const issue of zodIssues) {
    const path = joinPath(issue.path);
    const value = known ? valueAt(args, issue.path) : undefined;
    const received = receivedOf(value);
    switch (issue.code) {
      case "invalid_type":
        out.push(issue.received === "undefined" || (known && value === undefined && issue.received === undefined)
          ? { path, kind: "missing", ...(typeof issue.expected === "string" ? { expected: issue.expected } : {}) }
          : { path, kind: "wrong_type", ...(typeof issue.expected === "string" ? { expected: issue.expected } : {}),
            ...(typeof issue.received === "string" ? { receivedType: issue.received } : known ? { receivedType: typeNameOf(value) } : {}),
            ...(received ? { received } : {}) });
        break;
      case "invalid_value":
      case "invalid_enum_value":
      case "invalid_union_discriminator": {
        const options = issue.options ?? issue.values;
        out.push(notAllowed(schema, issue.path, args, Array.isArray(options) ? options.map(String) : [], received));
        break;
      }
      case "invalid_literal":
        out.push({ path, kind: "not_allowed", allowed: [String(issue.expected)], ...(received ? { received } : {}) });
        break;
      case "unrecognized_keys":
        for (const key of issue.keys ?? []) out.push(unknownFieldIssue(issue.path, key, schema, args));
        break;
      case "too_small":
        if (issue.type === "array") out.push({ path, kind: "too_few", ...(typeof issue.minimum === "number" ? { min: issue.minimum } : {}) });
        else if (issue.type === "string" && issue.minimum === 1) out.push({ path, kind: "missing", expected: "string" });
        else if (issue.type === "number" || issue.type === "bigint") out.push({ path, kind: "out_of_range", ...(typeof issue.minimum === "number" ? { min: issue.minimum } : {}), ...(received ? { received } : {}) });
        else out.push({ path, kind: "invalid" });
        break;
      case "too_big":
        if (issue.type === "array") out.push({ path, kind: "too_many", ...(typeof issue.maximum === "number" ? { max: issue.maximum } : {}) });
        else if (issue.type === "number" || issue.type === "bigint") out.push({ path, kind: "out_of_range", ...(typeof issue.maximum === "number" ? { max: issue.maximum } : {}), ...(received ? { received } : {}) });
        else out.push({ path, kind: "invalid" });
        break;
      default:
        // 我们自己写的约束（`a new shot needs a prompt …`）：原话就是最好的说明。缺字段的那一种按缺字段认。
        out.push(known && value === undefined && issue.code === "custom"
          ? { path, kind: "missing", note: issue.message }
          : { path, kind: "invalid", ...(issue.code === "custom" ? { note: issue.message } : {}) });
    }
  }
  return dedupe(out);
}

// ── 来源二（pi 1.7.0）：`@earendil-works/pi-schema` 的结构化 `ValidationError` ────────

function pointerSegments(pointer: string): string[] {
  if (!pointer) return [];
  return pointer.replace(/^\//, "").split("/").map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"));
}

/** `pi-schema@1.7.0` `compile(...).parse(...)` 返回的错误项（零依赖结构子集）。 */
export type PiSchemaLikeError = Readonly<{
  path: string;
  keyword: string;
  message: string;
}>;

function schemaAllowedValuesAt(schema: unknown, segments: readonly string[], args: unknown, message: string): string[] {
  const node = schemaNodeAt(schema, segments, args);
  const choices = node ? schemaBranches(node).flatMap(fixedValues).map(String) : [];
  if (choices.length > 0) return [...new Set(choices)];
  const match = /^expected one of (\[[\s\S]*\])$/.exec(message);
  if (match) {
    try {
      const parsed = JSON.parse(match[1]!) as unknown;
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch { /* truncated >20 list; fall through */ }
  }
  const single = /^expected (.+)$/.exec(message);
  if (single) {
    try { return [String(JSON.parse(single[1]!))]; } catch { return [single[1]!]; }
  }
  return [];
}

function schemaNumberAt(schema: unknown, segments: readonly string[], args: unknown, keyword: string): number | undefined {
  const node = schemaNodeAt(schema, segments, args);
  const limits = node ? schemaBranches(node).map((branch) => (branch as Record<string, unknown>)[keyword]) : [];
  return limits.find((limit) => typeof limit === "number");
}

export function issuesFromPiSchema(errors: readonly PiSchemaLikeError[], args: unknown, schema: unknown): ToolInputIssue[] {
  const out: ToolInputIssue[] = [];
  for (const error of errors) {
    const segments = pointerSegments(error.path);
    // 该给一串、却只给了一个：报那一格本身，不报它里面的第几项。
    const wrapped = segments.findIndex((segment, index) => {
      const holder = segments.slice(0, index);
      const given = /^\d+$/.test(segment) ? valueAt(args, holder) : undefined;
      const node = given === undefined || Array.isArray(given) ? undefined : schemaNodeAt(schema, holder, args);
      return node !== undefined && schemaBranches(node).some(({ type }) => type === "array" || (Array.isArray(type) && type.includes("array")));
    });
    if (wrapped >= 0) {
      const given = valueAt(args, segments.slice(0, wrapped));
      const received = receivedOf(given);
      out.push({ path: joinPath(segments.slice(0, wrapped)), kind: "wrong_type", expected: "array", receivedType: typeNameOf(given), ...(received ? { received } : {}) });
      continue;
    }
    const path = joinPath(segments);
    const value = valueAt(args, segments);
    const received = receivedOf(value);
    switch (error.keyword) {
      case "required":
      case "dependentRequired":
        out.push({ path, kind: "missing" });
        break;
      case "additionalProperties":
      case "unevaluatedProperties":
        if (segments.length > 0) {
          out.push(unknownFieldIssue(segments.slice(0, -1), segments[segments.length - 1]!, schema, args));
        } else {
          out.push({ path, kind: "invalid" });
        }
        break;
      case "enum":
      case "const": {
        const allowed = schemaAllowedValuesAt(schema, segments, args, error.message);
        if (typeof value === "string" && allowed.includes(value)) break; // 值本身没错，错的是前面选了哪一种，那一格自己会报
        out.push(notAllowed(schema, segments, args, allowed, received));
        break;
      }
      case "anyOf":
      case "oneOf": {
        if (error.message.startsWith("expected one of ")) {
          out.push(notAllowed(schema, segments, args, schemaAllowedValuesAt(schema, segments, args, error.message), received));
        } else {
          out.push({ path, kind: "invalid", ...(received ? { received } : {}) });
        }
        break;
      }
      case "type": {
        const expected = /^expected (.+), got /.exec(error.message)?.[1] ?? "";
        out.push({ path, kind: "wrong_type", ...(expected ? { expected } : {}), receivedType: typeNameOf(value), ...(received ? { received } : {}) });
        break;
      }
      case "minItems": {
        const min = schemaNumberAt(schema, segments, args, "minItems") ?? (/expected at least (\d+)/.exec(error.message) ? Number(RegExp.$1) : undefined);
        out.push({ path, kind: "too_few", ...(min !== undefined ? { min } : {}) });
        break;
      }
      case "maxItems": {
        const max = schemaNumberAt(schema, segments, args, "maxItems") ?? (/expected at most (\d+)/.exec(error.message) ? Number(RegExp.$1) : undefined);
        out.push({ path, kind: "too_many", ...(max !== undefined ? { max } : {}) });
        break;
      }
      case "minimum":
      case "exclusiveMinimum": {
        const min = schemaNumberAt(schema, segments, args, error.keyword) ?? (/expected >=? (-?\d+(?:\.\d+)?)/.exec(error.message) ? Number(RegExp.$1) : undefined);
        out.push({ path, kind: "out_of_range", ...(min !== undefined ? { min } : {}), ...(received ? { received } : {}) });
        break;
      }
      case "maximum":
      case "exclusiveMaximum": {
        const max = schemaNumberAt(schema, segments, args, error.keyword) ?? (/expected <=? (-?\d+(?:\.\d+)?)/.exec(error.message) ? Number(RegExp.$1) : undefined);
        out.push({ path, kind: "out_of_range", ...(max !== undefined ? { max } : {}), ...(received ? { received } : {}) });
        break;
      }
      case "minLength": {
        const limit = schemaNumberAt(schema, segments, args, "minLength") ?? (/expected at least (\d+)/.exec(error.message) ? Number(RegExp.$1) : undefined);
        out.push(limit === 1 ? { path, kind: "missing", expected: "string" } : { path, kind: "invalid" });
        break;
      }
      default:
        out.push({ path, kind: "invalid", ...(received ? { received } : {}) });
    }
  }
  return dedupe(out);
}

// ── 来源三：准入层（模型档案的参数事实） ─────────────────────────────────

/** `executionContract.ParameterRejection` 的结构子集（不 import 主进程那一层）。 */
type ParameterRejectionLike = Readonly<{
  code: string;
  path: string;
  allowedKeys?: readonly string[];
  closestKey?: string;
  expectedType?: string;
  allowedValues?: readonly (string | number | boolean)[];
  min?: number;
  max?: number;
  allowedVariantIds?: readonly string[];
  useField?: string;
}>;

export function issuesFromParameterRejection(rejection: ParameterRejectionLike): ToolInputIssue[] {
  const path = rejection.path || "(root)";
  switch (rejection.code) {
    case "unknown_parameter":
      return [{ path, kind: "unknown_field",
        ...(rejection.allowedKeys?.length ? { allowed: rejection.allowedKeys.slice(0, ALLOWED_FIELD_LIMIT) } : {}),
        ...(rejection.useField ? { nearest: rejection.useField, note: `this belongs in the draft field ${rejection.useField}, not in parameters` }
          : rejection.closestKey ? { nearest: rejection.closestKey } : {}) }];
    case "parameter_type_mismatch":
      return [{ path, kind: "wrong_type", ...(rejection.expectedType ? { expected: rejection.expectedType } : {}) }];
    case "parameter_not_in_enum":
      return [{ path, kind: "not_allowed", allowed: (rejection.allowedValues ?? []).map(String) }];
    case "parameter_out_of_range":
      return [{ path, kind: "out_of_range", ...(rejection.min !== undefined ? { min: rejection.min } : {}), ...(rejection.max !== undefined ? { max: rejection.max } : {}) }];
    case "missing_required_parameter":
      return [{ path, kind: "missing" }];
    case "unknown_variant":
      return [{ path, kind: "not_allowed", allowed: [...(rejection.allowedVariantIds ?? [])],
        ...(rejection.allowedVariantIds?.length === 0 ? { note: "this model has no variants; omit variantId" } : {}) }];
    case "mode_input_missing":
      return [{ path, kind: "missing", ...(rejection.min !== undefined ? { expected: `at least ${rejection.min} reference(s)` } : {}) }];
    default:
      return [{ path, kind: "invalid" }];
  }
}

// ── 唯一的格式器 ──────────────────────────────────────────────────────────

const list = (values: readonly string[]): string => values.join(", ");

/** 一条 issue → 模型读的那一行（英文，模型只读文本）。 */
export function renderToolInputIssue(raw: ToolInputIssue): string {
  const issue = safeToolIssue(raw);
  const got = issue.received ? ` (received ${issue.received})` : "";
  let line: string;
  switch (issue.kind) {
    case "unknown_field":
      line = issue.nearest ? `no such field here; did you mean "${issue.nearest}"?` : "no such field here; remove it.";
      if (issue.allowed?.length) line += ` Fields allowed here: ${list(issue.allowed)}.`;
      break;
    case "not_allowed":
      line = `value${got} is not allowed.`;
      if (issue.nearest) line += ` Did you mean "${issue.nearest}"?`;
      if (issue.allowed?.length) line += ` Use one of: ${list(issue.allowed)}.`;
      break;
    case "wrong_type":
      // 收到的类型不知道（准入层只说期望什么）就不写「received another type」：0 也是数字，那句话是假的。
      line = `expected ${issue.expected ?? "another type"}${issue.receivedType ? `, received ${issue.receivedType}` : ""}${got}.`;
      break;
    case "missing":
      line = `required, but missing${issue.expected ? ` (expected ${issue.expected})` : ""}.`;
      break;
    case "out_of_range":
      line = issue.min !== undefined && issue.max !== undefined ? `must be between ${issue.min} and ${issue.max}${got}.`
        : issue.min !== undefined ? `must be at least ${issue.min}${got}.`
          : issue.max !== undefined ? `must be at most ${issue.max}${got}.`
            : issue.expected ? `is out of range (expected ${issue.expected})${got}.`
              : `is out of range${got}.`;
      break;
    case "too_few":
      line = `needs at least ${issue.min ?? 1} item(s).`;
      break;
    case "too_many":
      line = `allows at most ${issue.max ?? "fewer"} item(s).`;
      break;
    default:
      line = `is invalid${got}.`;
  }
  if (issue.note) line += ` ${issue.note.replace(/\.?$/, ".")}`;
  return `  - ${issue.path}: ${line}`;
}

/**
 * 窗口里拒收几格的那个错：清单跟着错误走（外部助手那边照它列「可选」），软件里的助手读的那句由同一份写出来。
 * 别在外面自己拼 `fields`——拼出来的一句话过不了桥，外部助手只会听到「参数不合法」。
 */
export function inputIssuesRefusal(issues: readonly ToolInputIssue[]): SurfacePortWireError {
  const fields = issues.map(issue => renderToolInputIssue(issue).replace(/^ {2}- /, "")).join(" ");
  return new SurfacePortWireError({ code: "capability_input_invalid", fields, issues });
}

/** 公开那一份：去掉收到的值和只给模型的原话（面板 / 对外 MCP / 转录信封都只拿这一份）。 */
export function publicToolInputIssues(issues: readonly ToolInputIssue[]): LaneToolPublicIssue[] {
  return dedupe(issues).map(({ received: _received, note: _note, ...rest }) => rest);
}

/** Both SDKs and RPC use this closed set of facts. Do not spread a validator issue. */
export function safeToolIssue(issue: ToolInputIssue): ToolInputIssue {
  const clean = (value: string | undefined, max?: number) =>
    value && hasCredentialBearingDiagnostic(value) ? "" : sanitizeCapabilityErrorText(value, max);
  const choices = Array.isArray(issue.allowed) ? issue.allowed.map(item => clean(item, 160)).filter(Boolean) : [];
  const expected = clean(issue.expected, 240);
  const received = clean(issue.received, 64);
  const receivedType = toolField(issue.receivedType);
  const nearest = clean(issue.nearest, 160);
  const note = clean(issue.note, 320);
  return {
    path: toolField(issue.path) || "(root)",
    kind: isToolInputIssueKind(issue.kind) ? issue.kind : "invalid",
    ...(expected ? { expected } : {}),
    ...(received && !/[<>]|\[redacted\]/.test(received) ? { received } : {}),
    ...(receivedType ? { receivedType } : {}),
    ...(nearest ? { nearest } : {}),
    ...(choices.length ? { allowed: choices } : {}),
    ...(note ? { note } : {}),
    ...(Number.isFinite(issue.min) ? { min: issue.min } : {}),
    ...(Number.isFinite(issue.max) ? { max: issue.max } : {}),
  };
}

/** MCP SDK exposes flattened AJV messages. Parse only the known facts, never a free-form reason. */
export function issuesFromJsonSchema(
  errors: readonly { message: string }[], args: unknown, schema: unknown,
): ToolInputIssue[] {
  const out: ToolInputIssue[] = [];
  for (const error of errors) {
    for (const part of error.message.split(/,\s+(?=data(?:\b|\/))/)) {
      const match = /^data(\/\S+)?\s+(.+)$/.exec(part.trim());
      if (!match) continue;
      const segments = pointerSegments(match[1] ?? "");
      const path = joinPath(segments);
      const rule = match[2]!;
      const required = /^must have required property '([^']+)'$/.exec(rule);
      const type = /^must be (string|number|integer|object|array|null|boolean)$/.exec(rule);
      const range = /^must be ([<>]=? -?[\d.]+)$/.exec(rule);
      const length = /^must NOT have (fewer|more) than (\d+) (characters|items)$/.exec(rule);
      if (required) out.push({ path: joinPath([...segments, required[1]!]), kind: "missing" });
      else if (rule === "must NOT have additional properties") {
        const value = valueAt(args, segments);
        const keys = fieldsAt(schema, segments, args);
        const unknown = value && typeof value === "object" ? Object.keys(value).filter(key => !keys.includes(key)) : [];
        for (const key of unknown.slice(0, 3)) out.push(unknownFieldIssue(segments, key, schema, args));
        if (!unknown.length) out.push({ path, kind: "unknown_field", allowed: keys });
      } else if (rule === "must be equal to one of the allowed values" || rule === "must be equal to constant") {
        out.push(notAllowed(schema, segments, args, schemaAllowedValuesAt(schema, segments, args, "")));
      } else if (type) out.push({ path, kind: "wrong_type", expected: type[1]! });
      else if (range || length) {
        if (range) {
          const boundMatch = /^([<>]=?)\s+(-?[\d.]+)$/.exec(range[1]!);
          const op = boundMatch?.[1];
          const num = boundMatch ? Number(boundMatch[2]) : Number.NaN;
          out.push({
            path,
            kind: "out_of_range",
            expected: range[1]!,
            ...(op === ">=" && Number.isFinite(num) ? { min: num } : {}),
            ...(op === "<=" && Number.isFinite(num) ? { max: num } : {}),
          });
        } else {
          const num = Number(length![2]);
          const isMore = length![1] === "more";
          out.push({
            path,
            kind: "out_of_range",
            expected: `${isMore ? "≤ " : "≥ "}${length![2]}`,
            ...(Number.isFinite(num) ? (isMore ? { max: num } : { min: num }) : {}),
          });
        }
      }
      else out.push({ path, kind: "invalid" });
    }
  }
  return dedupe(out);
}

function names(value: unknown): string[] {
  if (typeof value === "string") return value.split(/[;,]/).map(item => item.trim()).filter(Boolean);
  return Array.isArray(value) ? value.filter(item => typeof item === "string" || typeof item === "number").map(String) : [];
}

/** One ingress for exceptions, typed lane issues and loopback RPC field facts. */
export function issuesFromToolError(error: unknown, args?: unknown, schema?: unknown): ToolInputIssue[] {
  const zod = zodIssuesOfError(error);
  if (zod) return issuesFromZod(zod, args, schema);
  if (!error || typeof error !== "object") return [];
  const record = error as Record<string, unknown>;
  const details = record.details && typeof record.details === "object" ? record.details as Record<string, unknown> : record;
  const out: ToolInputIssue[] = [];
  function add(path: string, row: Record<string, unknown>) {
    const allowed = names(row.allowedValues ?? row.allowed);
    const reason = row.kind ?? row.reason;
    const kind = reason === "required" ? "missing" : isToolInputIssueKind(reason) ? reason
      : allowed.length || row.expected ? "not_allowed" : "invalid";
    out.push(safeToolIssue({ ...row, path, kind, allowed }));
  }
  if (Array.isArray(details.issues)) {
    for (const raw of details.issues.slice(0, TOOL_INPUT_ISSUE_LIMIT)) {
      if (!raw || typeof raw !== "object") continue;
      const path = raw.field ?? raw.path;
      add(Array.isArray(path) ? path.join(".") : path, raw);
    }
  }
  if (!out.length) {
    // `fields` 是名单才算字段名；它也可能是一整句人话（窗口的拒收），按逗号拆出来的「字段」一个都不存在。
    const fields = Array.isArray(details.fields) ? details.fields : undefined;
    for (const name of [details.field, fields, details.rejectedFields, details.path].flatMap(names)) {
      add(name.split(" ")[0]!, details);
    }
  }
  return dedupe(out);
}
