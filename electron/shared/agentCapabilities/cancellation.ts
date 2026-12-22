import { z } from "zod";
import type { CapabilityContract } from "./capabilityContract";
import { GENERATION_CONTROL_CAPABILITY } from "./generation";
import { generationStatusInputSchema } from "./generationPlanSchemas";
import { PRODUCTION_RUN_WRITE_CAPABILITY } from "./productionRun";
import { productionRunToolDescriptors } from "./productionRunDescriptors";

// The host still owns the control methods and permissions. External callers can
// only address a target here. They cannot select another action under this hint.
const cancellation = {
  version: 1, effect: "destructive", effectClass: "irreversible", exposure: "mcp_safe",
} as const;

export const OPERATION_CANCEL_CAPABILITY = {
  ...cancellation,
  id: "generation.cancel",
  aliases: { mcp: "nomi_operation_cancel" },
  inputSchema: z.object({ operationId: generationStatusInputSchema.options[1].shape.operationId.describe("Draft ID.") }).strict(),
  outputSchema: GENERATION_CONTROL_CAPABILITY.outputSchema,
  execution: GENERATION_CONTROL_CAPABILITY.execution,
  requiredScope: GENERATION_CONTROL_CAPABILITY.requiredScope,
  targetKind: GENERATION_CONTROL_CAPABILITY.targetKind,
} as const satisfies CapabilityContract<unknown, unknown>;

export const RUN_CANCEL_CAPABILITY = {
  ...cancellation,
  id: "production.run.cancel",
  aliases: { mcp: "nomi_run_cancel" },
  inputSchema: productionRunToolDescriptors.control_production_run.parameters.pick({ runId: true })
    .extend({ projectId: z.string().min(1).describe("Project containing this run.") }),
  outputSchema: PRODUCTION_RUN_WRITE_CAPABILITY.outputSchema,
  execution: PRODUCTION_RUN_WRITE_CAPABILITY.execution,
  requiredScope: PRODUCTION_RUN_WRITE_CAPABILITY.requiredScope,
  targetKind: PRODUCTION_RUN_WRITE_CAPABILITY.targetKind,
} as const satisfies CapabilityContract<unknown, unknown>;
