import { deepFreeze } from "../jsonUtils";
import { z, type ZodTypeAny } from "zod";
import { toRuntimeJsonSchema, toStandardModelSchema } from "../shared/agentCapabilities/modelVisibleJsonSchema";

import type { CapabilityContract } from "../shared/agentCapabilities/capabilityContract";
import { CANVAS_READ_CAPABILITY, MAX_CANVAS_TEXT_NODE_CHARACTERS } from "../shared/agentCapabilities/canvasRead";
import { CANVAS_WRITE_CAPABILITY, canvasWriteResultSchema, canvasWriteSemanticInputSchema, nodeWriteResultSchema } from "../shared/agentCapabilities/canvasWrite";
import { flattenDiscriminatedUnion, operationRequirements } from "../shared/agentCapabilities/flatModelInput";
import { CANVAS_DELETE_CAPABILITY, canvasDeletePiInputSchema, canvasDeleteSemanticInputSchema, canvasDeleteResultSchema } from "../shared/agentCapabilities/canvasDelete";
import { DOCUMENT_READ_CAPABILITY, documentReadResultSchema } from "../shared/agentCapabilities/documentRead";
import { DOCUMENT_WRITE_CAPABILITY, documentWriteResultSchema } from "../shared/agentCapabilities/documentWrite";
import {
  MODEL_ONBOARDING_REMOVE_CAPABILITY,
  MODEL_ONBOARDING_SETUP_CAPABILITY,
  MODEL_ONBOARDING_TRY_CAPABILITY,
} from "../shared/agentCapabilities/modelOnboarding";
import { ASSET_READ_CAPABILITY } from "../shared/agentCapabilities/assetRead";
import { EXPORT_READ_CAPABILITY, exportReadPiInputSchemaForAlias } from "../shared/agentCapabilities/exportCapabilities";
import { TIMELINE_READ_CAPABILITY, type TimelineReadResult, splitPreview, timelineEditPlanSchema, timelineEditPlanModelSchema, timelineOperationRequirements } from "../shared/agentCapabilities/timelineRead";
import { TIMELINE_WRITE_CAPABILITY, timelineWritePiInputSchemaForAlias } from "../shared/agentCapabilities/timelineWrite";
import { TRANSCRIPT_READ_CAPABILITY } from "../shared/agentCapabilities/transcriptRead";
import {
  MCP_LEASE_FIELD_NAMES,
  MCP_LEASE_PROPERTIES,
  mcpToolDescription,
  mcpAnnotationsFor,
  prepareMcpArguments,
  resolveMcpSpec,
  toSemanticInput,
  type McpProfileTool,
} from "../shared/agentCapabilities/modelFacingTools";
import { mcpProfileToolFor, specsForCapability } from "../shared/agentCapabilities/modelFacingToolRegistry";
import { findUnsupportedSchemaFeatures, outputSchemaFromZod, transportSchemaFromZod, type SchemaLike } from "./mcpTransportSchemaFromZod";
import { buildCanonicalMcpToolResult, type CanonicalMcpToolResult } from "./mcpCanonicalToolResult";
import { emitMcpToolCatalogChanged } from "./mcpToolCatalogChanges";

type AnyCapabilityContract = CapabilityContract<unknown, unknown>;
type McpCapabilityAuthority = {
  readonly kind: "project_session";
  readonly requiredScope: string;
};

type McpCapabilityPortBinding = {
  readonly kind: AnyCapabilityContract["execution"]["port"];
  readonly access: "read" | "write" | "paid";
};

type McpCapabilityCall = {
  readonly semanticInput: unknown;
  readonly transport: Record<string, unknown>;
};

/**
 * Explicit adapter registration. Contracts never become MCP tools merely by appearing in the
 * shared contract registry: the transport must bind a concrete authority mode, port access,
 * wire schema, and call projection here. The resolver owns safe-result presentation and derives
 * it only from the canonical contract output schema.
 */
export type McpCapabilityAdapter = {
  readonly contract: AnyCapabilityContract;
  readonly authority: McpCapabilityAuthority;
  readonly port: McpCapabilityPortBinding;
  /** Canonical derived execution schema. The resolver publishes its standard model projection
   * and retains this view for mcpProtocol validation, so deferred constraints are never weakened. */
  readonly transportInputSchema: SchemaLike;
  readonly parseCall: (args: Record<string, unknown>) => McpCapabilityCall;
  /**
   * 描述符声明的容忍钩子，**在传输层校验之前**跑（`mcpProtocol.ts`）。
   *
   * 只有从共享描述符派生的适配器有它——手写适配器没有描述符可读，那正是它们还剩多少的度量。
   */
  readonly prepareArguments?: (args: unknown) => Record<string, unknown>;
  /** Composite semantic tools can return a read/approval projection rather than one legacy output union. */
  readonly outputSchema?: ZodTypeAny;
  /** A capability may have one semantic MCP intent per safe operation. */
  readonly mcpName?: string;
  readonly description?: string;
  readonly operationGuidance?: string;
  readonly operationSchema?: SchemaLike;
};

type McpCapabilityTool = {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: SchemaLike;
  readonly runtimeInputSchema: SchemaLike;
  readonly outputSchema?: SchemaLike;
  readonly method: string;
  readonly build: (args: Record<string, unknown>) => Record<string, unknown>;
  /** 见 `McpCapabilityAdapter.prepareArguments`。协议层在校验参数之前调用它。 */
  readonly prepareArguments?: (args: unknown) => Record<string, unknown>;
  readonly presentResult: (result: unknown) => CanonicalMcpToolResult & { isError?: true };
  readonly annotations: McpProfileTool["annotations"];
};

type McpCapabilityResolver = {
  readonly list: () => readonly McpCapabilityTool[];
  readonly resolve: (alias: string) => McpCapabilityTool | undefined;
};

/** Clone transport JSON before freezing so registration callers cannot mutate the resolver later. */
export function immutableSchemaSnapshot(schema: SchemaLike, modelVisible = true): SchemaLike {
  const snapshot = JSON.parse(JSON.stringify(schema)) as SchemaLike;
  return deepFreeze(modelVisible ? toStandardModelSchema(snapshot) : snapshot);
}

function isMcpExposable(adapter: McpCapabilityAdapter): boolean {
  if (!adapter.contract.aliases.mcp) return false;
  if (adapter.contract.exposure === "internal_only") return false;
  // Generic self-asserted mcp_safe registrations remain hidden. The exact
  // module-owned adapter identity is the registration brand.
  return Object.isFrozen(adapter) && MCP_SAFE_ADAPTERS.has(adapter);
}

const leaseField = { leaseHandle: z.string().trim().min(1), projectId: z.string().trim().min(1).optional() };

// ── 从共享描述符派生一个对外适配器（方案 §3.1，阶段 5a） ──────────────────────
//
// 上一版这里的每个适配器都自己带三样东西：一份手抄的 JSON Schema、一份 zod 入参、
// 一段 `parseCall` 里的动作名映射（`"read"` → `read_timeline`）。三样都是第二份真相源，
// 而第三样是**最贵的那一份**：外部宿主读到的动作名，Nomi 自己的日志、收据、错误里
// 一个都搜不到；渲染层还得再写一遍反向映射才能把调用接回领域端口
// （`capabilityApplyHandler.ts` 曾有三处，同 commit 一起删）。
//
// 派生之后这三样都没有了：schema 由 `projectMcpTool` 从同一批说明书机械合并，
// 动作名**就是**内部别名，`parseCall` 只剩「剥租约 → 认领别名 → 契约 parse」三步。
function derivedAdapter(
  contract: AnyCapabilityContract,
  binding: Readonly<{
    authority: McpCapabilityAuthority;
    port: McpCapabilityPortBinding;
    outputSchema?: ZodTypeAny;
  }>,
): McpCapabilityAdapter & { readonly description: string } {
  const tool = mcpProfileToolFor(contract.id);
  if (!tool) throw new Error(`No model-facing descriptor projects ${contract.id} to MCP`);
  const schema = immutableSchemaSnapshot(tool.runtimeInputSchema as SchemaLike, false);
  const unsupported = findUnsupportedSchemaFeatures(toStandardModelSchema(schema));
  if (unsupported.length) {
    throw new Error(`Unsupported derived MCP transport schema for ${contract.id}: ${unsupported.join("; ")}`);
  }
  return Object.freeze({
    contract,
    description: tool.description,
    authority: Object.freeze(binding.authority),
    port: Object.freeze(binding.port),
    transportInputSchema: schema,
    ...(binding.outputSchema ? { outputSchema: binding.outputSchema } : {}),
    parseCall(args: Record<string, unknown>) {
      return parseDerivedCall(contract, tool, args);
    },
    prepareArguments(args: unknown) {
      return prepareMcpArguments(tool, args);
    },
  });
}

const derivedLeaseEnvelope = z.object({ ...leaseField }).passthrough();

function parseDerivedCall(
  contract: AnyCapabilityContract,
  tool: McpProfileTool,
  args: Record<string, unknown>,
): McpCapabilityCall {
  // App 级能力没有租约信封（`CapabilityContract.scope === "app"`）：它的对象不住在某个项目里。
  const { leaseHandle, projectId } = contract.scope === "app"
    ? { leaseHandle: undefined, projectId: undefined }
    : derivedLeaseEnvelope.parse(args);
  const spec = resolveMcpSpec(tool, args);
  if (!spec) {
    const allowed = Object.entries(tool.discriminators)
      .map(([field, values]) => `${field}: ${values.join(", ")}`)
      .join("; ");
    throw new Error(
      `${tool.name} received no recognised action${allowed ? ` (allowed — ${allowed})` : ""}. `
      + "Send one of the listed values; every other field is required by, or only meaningful to, one of them.",
    );
  }
  // 模型填的那一部分 = 入参剥掉三类**声明出来的**差异：租约、别名已经定死的判别字段、
  // 以及「外部才有」的传输寻址字段（`documentId`）。剩下的必须原样通过说明书自己的
  // strict schema——多一个字段就是模型编的，当场拒收，不静默丢掉。
  const declaredDifference = new Set([
    ...MCP_LEASE_FIELD_NAMES,
    ...Object.keys(tool.discriminators),
    ...tool.transportOnlyFields,
  ]);
  const modelArgs: Record<string, unknown> = {};
  const transportRest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (MCP_LEASE_FIELD_NAMES.includes(key)) continue;
    transportRest[key] = value;
    if (declaredDifference.has(key)) continue;
    modelArgs[key] = value;
  }
  const semanticInput = contract.inputSchema.parse(toSemanticInput(spec, spec.schema.parse(modelArgs) as Record<string, unknown>)) as Record<string, unknown>;
  // 交给 dispatcher 的是**契约的语义输入** + 租约/传输寻址字段，不是模型原样的动词参数：`write_script` 的
  // `where` 在这里已经翻成 `document.write` 的 `operation`（#777 上曾把 `where` 原样递给执行层 → `capability_input_invalid`）。
  const transportOnly = Object.fromEntries(Object.entries(transportRest).filter(([key]) => tool.transportOnlyFields.includes(key)));
  return {
    semanticInput,
    transport: {
      ...(leaseHandle ? { leaseHandle } : {}),
      ...(projectId ? { projectId } : {}),
      ...transportOnly,
      ...semanticInput,
    },
  };
}

/** Composite MCP tools retain their published operation/lease envelope, but every
 * semantic field comes from the same descriptor consumed by laneToolCatalog.
 * Fail at assembly if an owner disappears; never silently publish a loose schema.
 */
function contractModelSchema(name: string, schema: z.ZodTypeAny | undefined): z.AnyZodObject {
  // 手写传输的对外工具按契约的**方法词表**（undo_timeline_edit / inspect_export_job …）取字段形状，
  // 不再按内部动词名取——PR B 起内部动词（`undo` / `check_job`）与传输方法不同名，外部契约照旧。
  if (!(schema instanceof z.ZodObject)) throw new Error(`Missing object model schema: ${name}`);
  return schema;
}

/** A root $ref hides the entire parameter list in hosts that resolve it as a
 * replacement. Compose the flat signature with JSON Schema 2020-12 conditions
 * on MCP only. The original parser still supplies precise runtime field errors. */
function editPublication(contract: z.ZodTypeAny, guidanceInput: { detail?: string; example?: Record<string, unknown> }) {
  const { detail, example } = guidanceInput;
  const { discriminator, groups } = operationRequirements(contract);
  const constrained = groups.filter(group => group.required.length);
  const operationSchema = constrained.reduceRight<SchemaLike | undefined>((otherwise, { operations, required }) => ({
    if: { properties: { [discriminator]: { enum: operations } } },
    then: { required },
    ...(otherwise && { else: otherwise }),
  }), undefined);
  const guidance = constrained.flatMap(({ operations, required }) =>
    operations.map(operation => operation + " requires " + required.join(", ")));
  const sample = example && JSON.stringify({ leaseHandle: "…", ...contract.parse(example) });
  return { operationGuidance: [sample, ...guidance, detail].filter(Boolean).join(". "), operationSchema };
}

const timelineEditInput = <T extends z.ZodTypeAny>(plan: T) => z.discriminatedUnion("operation", [
  z.object({ ...leaseField, operation: z.literal("preview"), plan }).strict(),
  z.object({ ...leaseField, operation: z.literal("apply"), plan }).strict(),
  contractModelSchema("undo_timeline_edit", timelineWritePiInputSchemaForAlias("undo_timeline_edit")).required({ expectedRevision: true }).extend({ ...leaseField, operation: z.literal("undo") }).strict(),
]);
const exportJobMcpInput = contractModelSchema("inspect_export_job", exportReadPiInputSchemaForAlias("inspect_export_job"))
  .extend({ ...leaseField, operation: z.enum(["status", "verify"]) }).strict();
// Retain full paths on nested Zod issues at runtime. Flatten only for publication.
const timelineEditMcpInput = timelineEditInput(timelineEditPlanSchema);
// tools/list 字节有只减不增的上限：只把字段名再说一遍的说明不发给外部客户端。带单位、取值、先后关系的都留着。
export const TIMELINE_EDIT_NAME_ONLY_NOTES: ReadonlySet<unknown> = new Set(["Text zoom", "Typeface",
  "Mix patch", "View patch", "Caption preset ID", "Text color override (#RRGGBB)"]);
const timelineEditTransportSchema = transportSchemaFromZod(
  flattenDiscriminatedUnion(timelineEditInput(timelineEditPlanModelSchema), { name: "nomi_timeline_edit", discriminatorDescription: "Action" }),
  { label: "timelineEdit", modelVisible: false, omitNotes: TIMELINE_EDIT_NAME_ONLY_NOTES },
);
const exportJobTransportSchema = transportSchemaFromZod(exportJobMcpInput, { label: "exportJob", modelVisible: false });

// Only nomi_read(target=timeline) consumes this adapter. It has no standalone registration.
export const TIMELINE_READ_MCP_ADAPTER = derivedAdapter(TIMELINE_READ_CAPABILITY, {
  authority: { kind: "project_session", requiredScope: TIMELINE_READ_CAPABILITY.requiredScope },
  port: { kind: "timeline", access: "read" },
});

export function presentTimelineRead(result: unknown) {
  return buildCanonicalMcpToolResult<TimelineReadResult, unknown>(TIMELINE_READ_CAPABILITY.outputSchema, result, (read) =>
    read.operation === "preview_timeline" ? splitPreview(read) : { metadata: read });
}

const TIMELINE_EDIT_MCP_ADAPTER: McpCapabilityAdapter = Object.freeze({
  contract: TIMELINE_WRITE_CAPABILITY,
  authority: Object.freeze({ kind: "project_session", requiredScope: "timeline:write" }),
  port: Object.freeze({ kind: "timeline", access: "write" }),
  transportInputSchema: timelineEditTransportSchema,
  description: "Apply one edit at the read revision.\nUndo your reversible change by returned changeId.\nUse integer frames at the timeline fps for all positions and durations.\nRead the timeline first. Plan from that read and pass its revision as baseRevision.",
  ...editPublication(timelineEditMcpInput, { detail: timelineOperationRequirements }),
  outputSchema: z.unknown(),
  parseCall(args) {
    const input = timelineEditMcpInput.parse(args);
    const { leaseHandle, projectId, operation } = input;
    if (operation === "preview" || operation === "apply") {
      const plan = input.plan;
      return {
        semanticInput: { operation: operation === "preview" ? "propose_edit_plan" : "apply_edit_plan", ...plan },
        transport: { leaseHandle, ...(projectId ? { projectId } : {}), operation, plan },
      };
    }
    const undo = input as Record<string, unknown>;
    return {
      semanticInput: { operation: "undo_timeline_edit", changeId: undo.changeId, expectedRevision: undo.expectedRevision, ...(undo.reason ? { reason: undo.reason } : {}) },
      transport: input,
    };
  },
});

const EXPORT_JOB_MCP_ADAPTER: McpCapabilityAdapter = Object.freeze({
  contract: EXPORT_READ_CAPABILITY,
  authority: Object.freeze({ kind: "project_session", requiredScope: "export:read" }),
  port: Object.freeze({ kind: "export", access: "read" }),
  transportInputSchema: exportJobTransportSchema,
  outputSchema: z.unknown(),
  parseCall(args) {
    const input = exportJobMcpInput.parse(args);
    return { semanticInput: { operation: input.operation === "status" ? "inspect_export_job" : "verify_render", jobId: input.jobId }, transport: input };
  },
});

const MEDIA_QUERY_MCP_ADAPTER: McpCapabilityAdapter = derivedAdapter(ASSET_READ_CAPABILITY, {
  authority: { kind: "project_session", requiredScope: "asset:read" },
  port: { kind: "asset", access: "read" },
  outputSchema: z.unknown(),
});

// 布局读写不再对外发布（设计正本 §7：`layout_*` 删——42 句话术里没有一句要它）；契约留给渲染层 RPC。

const MCP_EDITING_METHODS = Object.freeze(new Set([
  TIMELINE_READ_CAPABILITY.id,
  TIMELINE_WRITE_CAPABILITY.id,
  DOCUMENT_WRITE_CAPABILITY.id,
  EXPORT_READ_CAPABILITY.id,
  ASSET_READ_CAPABILITY.id,
]));

export function isMcpEditingMethod(method: string): boolean {
  return MCP_EDITING_METHODS.has(method as typeof TIMELINE_READ_CAPABILITY.id);
}

export function createMcpCapabilityResolver(registrations: readonly McpCapabilityAdapter[]): McpCapabilityResolver {
  const exposed = registrations.filter(isMcpExposable);
  const tools = Object.freeze(
    exposed.map((adapter): McpCapabilityTool => {
      const name = adapter.mcpName ?? adapter.contract.aliases.mcp;
      if (!name) throw new Error(`Missing MCP alias for ${adapter.contract.id}`);
      // 描述只有一个 owner（`verbDeclarations.ts`）：传输目录还是手写的那些契约（`mcpHandwrittenTransport`）
      // 也从同一批声明派生描述，不再读契约上的第二份文案。应用内外写法不同的（改时间轴），外部那段由适配器自己说。
      const specs = specsForCapability(adapter.contract.id);
      const description = [adapter.operationGuidance, adapter.description ?? mcpToolDescription(adapter.contract, specs)]
        .filter(Boolean).join("\n");
      const inputSchema = immutableSchemaSnapshot({ ...adapter.transportInputSchema, ...adapter.operationSchema });
      const runtimeInputSchema = immutableSchemaSnapshot(adapter.transportInputSchema, false);
      const method = adapter.contract.id;
      const parseCall = adapter.parseCall;
      const outputSchema = adapter.outputSchema ?? adapter.contract.outputSchema;
      const advertisedOutput = outputSchemaFromZod(outputSchema);
      // Hosts may flatten conditional requirements to optional parameters.
      // Include the same contract at the read/edit boundary, separately from
      // the canonical JSON. This conveys input shape, never permission to edit.
      const editContracts = adapter.port.access === "read" && adapter.port.kind === "canvas" ? exposed.flatMap(edit =>
        edit.port.kind === adapter.port.kind && edit.port.access === "write" && edit.operationGuidance
          ? [`${edit.mcpName ?? edit.contract.aliases.mcp} input requirements: ${edit.operationGuidance}`] : []) : [];
      return Object.freeze({
        name,
        description,
        inputSchema,
        runtimeInputSchema,
        ...(advertisedOutput ? { outputSchema: deepFreeze(advertisedOutput) } : {}),
        method,
        build: (args) => parseCall(args).transport,
        ...(adapter.prepareArguments ? { prepareArguments: adapter.prepareArguments } : {}),
        presentResult: (result) => {
          const payload = buildCanonicalMcpToolResult(outputSchema, result);
          const output = payload.structuredContent;
          if (method === MODEL_ONBOARDING_REMOVE_CAPABILITY.id && output && typeof output === "object"
            && "ok" in output && output.ok === false) return { ...payload, isError: true as const };
          if (payload.content.length > 1) return payload;
          for (const text of editContracts) payload.content.push({ type: "text", text });
          return payload;
        },
        annotations: mcpAnnotationsFor(adapter.contract, specs),
      });
    }),
  );
  const byAlias = new Map<string, McpCapabilityTool>();
  for (const tool of tools) {
    if (byAlias.has(tool.name)) throw new Error(`Duplicate explicit MCP capability alias: ${tool.name}`);
    byAlias.set(tool.name, tool);
  }
  const resolver = Object.freeze({
    list: () => tools,
    resolve: (alias: string) => byAlias.get(alias),
  });
  emitMcpToolCatalogChanged();
  return resolver;
}

export const CANVAS_READ_MCP_ADAPTER: McpCapabilityAdapter = derivedAdapter(CANVAS_READ_CAPABILITY, {
  authority: { kind: "project_session", requiredScope: CANVAS_READ_CAPABILITY.requiredScope },
  port: { kind: "canvas", access: "read" },
});

// 画布语义写在 MCP 上**只有一个名字**：CANVAS_WRITE_CAPABILITY.aliases.mcp。
// 曾经并列的 nomi_canvas_plan 与 nomi_canvas_edit 在 tools/list 里 description / inputSchema /
// method 字节级完全相同，只有名字不同 —— 宿主没有任何依据选哪个，正是 P1 说的并行版发生在公开面上。
// 合成一个之后，operation 枚举就是全部合法动作。
//
// 对外画布写面是**手写传输**（与 `nomi_timeline_edit` / `nomi_export_job` 同一族，`check:tool-face` 的
// `mcp-transport-catalog` 棘轮登记）：一契约一工具，`operation` 是契约自己的判别字段（含分镜写入——它们在内部面
// 归 `add_shots`，MCP 侧的生成面还没收编，这里切了外部宿主就没地方写分镜），schema 从契约语义输入扁平派生；
// 描述从 `link_canvas_nodes` / `tidy_canvas` / `make_artifact` / `write_node_text` 声明派生（`createMcpCapabilityResolver`）。
// 外部画布面按动词拆名与 #754（接模型 4 工具）同一刀定，不在这里另造第 21 个动词声明去凑数。
const canvasEditMcpInput = z.object({ ...leaseField }).passthrough();
// 发布走与动词声明同一个发布器（`toPublishedJsonSchema`：record 字段带值类型、枚举带说明），只在外面套租约字段。
const canvasEditTransportSchema = (() => {
  const { $schema: _dialect, ...published } = toRuntimeJsonSchema(
    flattenDiscriminatedUnion(canvasWriteSemanticInputSchema, { name: "nomi_canvas_edit", discriminatorDescription: "Canvas action.", mergeEnumFields: ["operation"] }),
  ) as { $schema?: string; properties?: Record<string, unknown>; required?: string[] } & Record<string, unknown>;
  const schema = {
    ...published,
    properties: { ...MCP_LEASE_PROPERTIES, ...(published.properties ?? {}) },
    required: [...MCP_LEASE_FIELD_NAMES.filter((name) => name === "leaseHandle"), ...(published.required ?? [])],
  };
  const unsupported = findUnsupportedSchemaFeatures(toStandardModelSchema(schema as SchemaLike));
  if (unsupported.length) throw new Error(`Unsupported canvas.write MCP transport schema: ${unsupported.join("; ")}`);
  return schema as SchemaLike;
})();
export const CANVAS_EDIT_MCP_ADAPTER: McpCapabilityAdapter = Object.freeze({
  contract: CANVAS_WRITE_CAPABILITY,
  authority: Object.freeze({ kind: "project_session", requiredScope: CANVAS_WRITE_CAPABILITY.requiredScope }),
  port: Object.freeze({ kind: "canvas", access: "write" }),
  transportInputSchema: canvasEditTransportSchema,
  ...editPublication(canvasWriteSemanticInputSchema, { example: {
    operation: "create_canvas_nodes", summary: "Add text",
    nodes: [{ clientId: "n", kind: "text", title: "Intro", prompt: "Rain" }],
  } }),
  outputSchema: z.union([
    ...canvasWriteResultSchema.options,
    nodeWriteResultSchema.extend({
      operation: z.literal("set_node_text"),
      replacedText: z.string().min(1).max(MAX_CANVAS_TEXT_NODE_CHARACTERS),
      replacedTextTruncated: z.literal(true).optional(),
    }),
  ]),
  parseCall(args) {
    const { leaseHandle, projectId, ...semanticArgs } = canvasEditMcpInput.parse(args);
    const semanticInput = canvasWriteSemanticInputSchema.parse(semanticArgs);
    return {
      semanticInput,
      transport: { ...semanticArgs, leaseHandle, ...(projectId ? { projectId } : {}) },
    };
  },
});

const canvasMaintenanceMcpInput = contractModelSchema("delete_canvas_nodes", canvasDeletePiInputSchema).partial().extend({
  ...leaseField, operation: z.enum(["delete_canvas_nodes", "undo_canvas_delete"]),
  confirmation: z.boolean().optional(), changeId: z.string().trim().min(1).optional(),
}).strict();
const canvasMaintenanceTransportSchema = transportSchemaFromZod(canvasMaintenanceMcpInput, { label: "canvasMaintenance", modelVisible: false });
const CANVAS_MAINTENANCE_MCP_ADAPTER: McpCapabilityAdapter = Object.freeze({
  contract: CANVAS_DELETE_CAPABILITY,
  authority: Object.freeze({ kind: "project_session", requiredScope: CANVAS_DELETE_CAPABILITY.requiredScope }),
  port: Object.freeze({ kind: "canvas", access: "write" }),
  description: "Delete specific canvas nodes (operation=delete_canvas_nodes with nodeIds and confirmation) or undo a prior delete (operation=undo_canvas_delete with changeId). Requires leaseHandle. Destructive on delete; for creating, linking, editing, or tidying nodes use nomi_canvas_edit.",
  transportInputSchema: canvasMaintenanceTransportSchema,
  outputSchema: canvasDeleteResultSchema,
  parseCall(args) {
    const input = canvasMaintenanceMcpInput.parse(args);
    const { leaseHandle, projectId, ...transport } = input;
    const semantic = input.operation === "delete_canvas_nodes"
      ? canvasDeleteSemanticInputSchema.parse({ operation: input.operation, nodeIds: input.nodeIds, ...(input.reason ? { reason: input.reason } : {}) })
      : { operation: input.operation, changeId: input.changeId };
    return { semanticInput: semantic, transport: { leaseHandle, ...(projectId ? { projectId } : {}), ...transport } };
  },
});
const DOCUMENT_READ_MCP_ADAPTER: McpCapabilityAdapter = derivedAdapter(DOCUMENT_READ_CAPABILITY, {
  authority: { kind: "project_session", requiredScope: DOCUMENT_READ_CAPABILITY.requiredScope },
  port: { kind: "document", access: "read" },
  outputSchema: documentReadResultSchema,
});
const DOCUMENT_EDIT_MCP_ADAPTER: McpCapabilityAdapter = derivedAdapter(DOCUMENT_WRITE_CAPABILITY, {
  authority: { kind: "project_session", requiredScope: DOCUMENT_WRITE_CAPABILITY.requiredScope },
  port: { kind: "document", access: "write" },
  outputSchema: documentWriteResultSchema,
});

// ── 接模型（App 级：没有 leaseHandle，见 CapabilityContract.scope） ─────────────────────
// 两个适配器都走 `derivedAdapter`：schema 与描述从同一批动词声明机械派生，`check:tool-face` 的
// `mcp-transport-catalog` 与 `check:model-schema` 的 `profile-schema-drift` 因此都无话可说——
// 这正是它们取代手写的 `nomi_integration` / `nomi_integration_manage` 的方式。
const MODEL_SETUP_MCP_ADAPTER: McpCapabilityAdapter = derivedAdapter(MODEL_ONBOARDING_SETUP_CAPABILITY, {
  authority: { kind: "project_session", requiredScope: MODEL_ONBOARDING_SETUP_CAPABILITY.requiredScope },
  port: { kind: "model-catalog", access: "write" },
  outputSchema: z.unknown(),
});

/**
 * 试跑是**付费**能力，所以它是自己一个适配器：`destructiveHint` 由 `effectClass:"spend"` 派生
 * （`mcpAnnotationsFor`），宿主因此会停下来问用户，而不是把它当成又一次接模型的本地写。
 */
const MODEL_TRY_MCP_ADAPTER: McpCapabilityAdapter = derivedAdapter(MODEL_ONBOARDING_TRY_CAPABILITY, {
  authority: { kind: "project_session", requiredScope: MODEL_ONBOARDING_TRY_CAPABILITY.requiredScope },
  port: { kind: "model-catalog", access: "write" },
  outputSchema: z.unknown(),
});

const MODEL_REMOVE_MCP_ADAPTER: McpCapabilityAdapter = derivedAdapter(MODEL_ONBOARDING_REMOVE_CAPABILITY, {
  authority: { kind: "project_session", requiredScope: MODEL_ONBOARDING_REMOVE_CAPABILITY.requiredScope },
  port: { kind: "model-catalog", access: "write" },
  outputSchema: z.unknown(),
});

const TRANSCRIPT_READ_MCP_ADAPTER: McpCapabilityAdapter = Object.freeze({
  ...derivedAdapter(TRANSCRIPT_READ_CAPABILITY, {
    authority: { kind: "project_session", requiredScope: TRANSCRIPT_READ_CAPABILITY.requiredScope },
    port: { kind: "asset", access: "read" },
  }),
  operationGuidance: JSON.stringify({ leaseHandle: "…", ...TRANSCRIPT_READ_CAPABILITY.inputSchema.parse({ operation: "find_transcript", query: "hi" }) }),
});

const MCP_SAFE_ADAPTERS = new Set<McpCapabilityAdapter>([
  CANVAS_READ_MCP_ADAPTER, CANVAS_EDIT_MCP_ADAPTER, CANVAS_MAINTENANCE_MCP_ADAPTER,
  DOCUMENT_READ_MCP_ADAPTER, DOCUMENT_EDIT_MCP_ADAPTER, TIMELINE_EDIT_MCP_ADAPTER, EXPORT_JOB_MCP_ADAPTER, MEDIA_QUERY_MCP_ADAPTER, TRANSCRIPT_READ_MCP_ADAPTER,
  MODEL_SETUP_MCP_ADAPTER, MODEL_TRY_MCP_ADAPTER, MODEL_REMOVE_MCP_ADAPTER,
]);

// Deliberately explicit: do not map CAPABILITY_CONTRACTS, Skills, manifests, or plugin metadata.
export const MCP_CAPABILITY_RESOLVER = createMcpCapabilityResolver([
  CANVAS_READ_MCP_ADAPTER,
  CANVAS_EDIT_MCP_ADAPTER,
  CANVAS_MAINTENANCE_MCP_ADAPTER,
  DOCUMENT_READ_MCP_ADAPTER,
  DOCUMENT_EDIT_MCP_ADAPTER,
  TIMELINE_EDIT_MCP_ADAPTER,
  EXPORT_JOB_MCP_ADAPTER,
  MEDIA_QUERY_MCP_ADAPTER,
  TRANSCRIPT_READ_MCP_ADAPTER,
  MODEL_SETUP_MCP_ADAPTER,
  MODEL_TRY_MCP_ADAPTER,
  MODEL_REMOVE_MCP_ADAPTER,
]);
