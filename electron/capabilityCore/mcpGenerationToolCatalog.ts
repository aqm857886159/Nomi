import { operationCancellation } from './mcpCancellation'
import { LOCAL_EDIT_ANNOTATIONS, READ_ONLY_ANNOTATIONS } from '../shared/agentCapabilities/modelFacingTools'
/**
 * 语义 MCP 生成工具的声明式目录。从 mcpGenerationTools.ts 抽出（R9 巨壳拆分）。
 *
 * 这里是纯契约：工具名、描述、入参 schema，以及把 MCP 入参折成方法调用的 build。它随
 * 「对外暴露什么工具」而变，不随 handler 的实现而变，所以单独成文件。handler、operation
 * store 与派发逻辑仍住 mcpGenerationTools.ts。
 *
 * Reconciliation vocabulary is owned by shared/agentCapabilities/generationPlanSchemas.
 */
import { z } from "zod";
import { toRuntimeJsonSchema } from "../shared/agentCapabilities/modelVisibleJsonSchema";
import { generationPlanInputSchema, GENERATION_RECONCILE_OUTCOMES } from "../shared/agentCapabilities/generationPlanSchemas";
import {
  assertPaidBoundaryExternalSurface,
  paidBoundaryAnnotations,
} from "../shared/agentCapabilities/paidBoundary";

const gstr = (value: unknown): string => (typeof value === "string" ? value : "");

// Public model names are opaque. The generation owner resolves the complete handle
// against the live catalog. Explicit candidates retain their execution identity.
const create = generationPlanInputSchema.options[1].omit({ operation: true, newPlan: true });
const edit = generationPlanInputSchema.options[2].shape;
const identity = { providerId: true, modelId: true } as const;
const selection = { model: create.shape.modelId };
// Emit recursive JSON parameters here first so shots, patches and storyboard
// fields reference #/properties/parameters instead of a nested continuity path.
export const generationCreateMcpSchema = create.pick({ parameters: true }).merge(create.omit(identity)).extend({
  ...selection,
  shots: z.array(create.shape.shots.unwrap().element.omit(identity).extend(selection)).optional(),
});
const generationTransportSchema = generationCreateMcpSchema.extend({
  leaseHandle: z.string(),
  projectId: z.string().optional(),
  operationId: edit.operationId.optional(),
  shotId: edit.shotId.describe("Copy shots[].shotId."),
  patch: edit.patch.unwrap().omit(identity).extend(selection).optional(),
}).refine(args => args.startSegment === undefined || !args.operationId, {
  path: ["startSegment"], message: "Continue the script without operationId. Each batch creates a new draft.",
});
const { $schema: _dialect, ...generationInputSchema } = toRuntimeJsonSchema(generationTransportSchema);

function hostFields({ model, ...fields }: { model?: string }) {
  return model === undefined ? fields : { ...fields, modelId: model };
}

function buildOperationPlan(args: Record<string, unknown>) {
  const { projectId, leaseHandle, operationId, shotId, patch, shots, ...fields } = generationTransportSchema.parse(args);
  if (operationId) return {
    projectId, leaseHandle, operationId, patch: patch && hostFields(patch),
    ...(shotId !== undefined ? { shotId } : {}),
  };
  return { projectId, leaseHandle, ...hostFields(fields), ...(shots && { shots: shots.map(hostFields) }) };
}

const operationAddress = {
  projectId: { type: "string" }, leaseHandle: { type: "string" }, operationId: { type: "string" },
} as const;
const operationParams = (args: Record<string, unknown>) => ({
  projectId: args.projectId, leaseHandle: args.leaseHandle, operationId: args.operationId,
});

export const OPERATION_WAIT_MS = { type: "integer", minimum: 0, maximum: 30_000 } as const;

export const MCP_GENERATION_TOOL_CATALOG = [
  {
    // T5 · 起/改一份可编辑的生成草稿（不提交、不花额度）。无 operationId=新建(create)；有 operationId+patch=改(plan)。
    name: "nomi_operation_plan",
    annotations: LOCAL_EDIT_ANNOTATIONS,
    title: "编辑生成草稿",
    description: "Draft only, no charge. Copy model from nomi_read(target=models). Use {\"leaseHandle\":\"…\",\"prompt\":\"Sunrise\"}, shots or scriptText. Long briefs auto-plan shots. If scriptBatch.hasMore, repeat with startSegment=scriptBatch.nextStartSegment and no operationId. Edit with operationId and patch. Multi-shot edits need top-level shotId.",
    inputSchema: generationInputSchema,
    // create（无 operationId）→ nomi_operation_create；patch（有 operationId）→ nomi_submit_generation_plan。
    method: "nomi_operation_create",
    resolveMethod: (args: Record<string, unknown>): string =>
      gstr(args.operationId) ? "nomi_submit_generation_plan" : "nomi_operation_create",
    build: buildOperationPlan,
  },
  {
    // T6 · 预览草稿将用的模型/模式/参数/参考 + 定价；不调用模型、不封存（RO，编译预演相位）。
    name: "nomi_operation_preview",
    title: "预览生成方案与价格",
    description: "预览模型、模式、参数、参考、不支持字段与定价；不调用模型，未知价不显示为 0。",
    inputSchema: {
      type: "object",
      properties: operationAddress,
      required: ["leaseHandle", "operationId"],
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
    method: "nomi_preview_execution",
    build: operationParams,
  },
  {
    // T7 · request reuses the signed policy decision or asks once. decide accepts signed proof.
    name: "nomi_operation_gate",
    title: "确认生成费用",
    description: "request: place draft nodes, open the spend confirmation card (or direct policy handoff), and return immediately with operationId. Once submitted: no decide or resubmit.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        leaseHandle: { type: "string" },
        operationId: { type: "string" },
        waitMs: OPERATION_WAIT_MS,
        phase: { type: "string", enum: ["request", "decide"], description: "decide only for a pending challenge with signed proof." },
        attempt: { type: "integer", minimum: 1 },
        receiptId: { type: "string" },
        receiptToken: { type: "string" },
      },
      required: ["leaseHandle", "operationId", "phase"],
      if: { required: ["waitMs"] },
      then: { properties: { phase: { enum: ["request"] } } },
      additionalProperties: false,
    },
    // 注解**派生**自付费契约的 `effectClass:"spend"`，不在这里手写（阶段 5a：以前一个注解都没带，
    // 而漏标不会报错——宿主因此把一次花钱的调用当成和一次读一样普通）。
    annotations: paidBoundaryAnnotations(),
    method: "nomi_request_generation_gate",
    resolveMethod: (args: Record<string, unknown>): string => (gstr(args.phase) === "decide" ? "nomi_decide_generation_gate" : "nomi_request_generation_gate"),
    build: (args: Record<string, unknown>) =>
      gstr(args.phase) === "decide"
        ? { projectId: args.projectId, leaseHandle: args.leaseHandle, operationId: args.operationId, attempt: args.attempt, receiptId: args.receiptId, receiptToken: args.receiptToken }
        : { projectId: args.projectId, leaseHandle: args.leaseHandle, operationId: args.operationId },
  },
  {
    // T8 · 在计划已封存且确认有效后开始单次生成（$ 提交）。前置 approvedReceiptId 有效，与 T7 分家（形状约束3）。
    name: "nomi_operation_execute",
    title: "执行已确认的生成",
    description: "执行已批准的方案，重放幂等。",
    inputSchema: {
      type: "object",
      properties: { waitMs: OPERATION_WAIT_MS, projectId: { type: "string" }, leaseHandle: { type: "string" }, operationId: { type: "string" }, receiptId: { type: "string" }, receiptToken: { type: "string" } },
      required: ["leaseHandle", "operationId"],
      additionalProperties: false,
    },
    annotations: paidBoundaryAnnotations(),
    method: "nomi_start_generation",
    build: (args: Record<string, unknown>) => ({ projectId: args.projectId, leaseHandle: args.leaseHandle, operationId: args.operationId, receiptId: args.receiptId, receiptToken: args.receiptToken }),
  },
  {
    name: "nomi_operation_control",
    annotations: LOCAL_EDIT_ANNOTATIONS,
    title: "核对生成任务",
    description: "reconcile requires outcome (found or not_found). Never resubmit an unknown result. Discard drafts with nomi_operation_cancel.",
    inputSchema: {
      type: "object",
      properties: {
        ...operationAddress,
        action: { type: "string", enum: ["reconcile"] },
        outcome: { type: "string", enum: [...GENERATION_RECONCILE_OUTCOMES] },
      },
      required: ["leaseHandle", "operationId", "action", "outcome"],
      additionalProperties: false,
    },
    method: "nomi_reconcile_generation",
    build: (args: Record<string, unknown>) => ({ ...operationParams(args), outcome: args.outcome }),
  },
  {
    ...operationCancellation,
    title: "取消生成草稿",
    method: "nomi_cancel_generation",
    build: operationParams,
  },
] as const;

// 装配期闸（R28）：付费边界上的每个别名都必须被一个带 `destructiveHint` 的对外工具认领，
// 反过来任何路由到付费别名的工具都必须带上它。判据住 `paidBoundary.ts`（唯一那处），
// 这里只是把目录交给它核。加第二个 `effect:"paid"` 契约而忘了对外接线 → App 起不来，
// 而不是像阶段 5a 之前那样安静地少一条防线。
assertPaidBoundaryExternalSurface(
  MCP_GENERATION_TOOL_CATALOG.map((tool) => ({
    name: tool.name,
    routedMethods: [
      tool.method,
      // 多态工具按 phase 分支路由（`resolveMethod`）。分支目标同样在付费边界上时，
      // 它一样要被核到——所以这里把两个可能的分支都实喂一次，而不是只报静态的 `method`。
      ...("resolveMethod" in tool
        ? (["request", "decide"] as const).map((branch) =>
          (tool as { resolveMethod: (args: Record<string, unknown>) => string })
            .resolveMethod({ phase: branch }))
        : []),
    ],
    ...("annotations" in tool ? { annotations: tool.annotations } : {}),
  })),
);
