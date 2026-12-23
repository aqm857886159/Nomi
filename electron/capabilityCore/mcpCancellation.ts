import { OPERATION_CANCEL_CAPABILITY, RUN_CANCEL_CAPABILITY } from "../shared/agentCapabilities/cancellation";
import { mcpProfileToolFor } from "../shared/agentCapabilities/modelFacingToolRegistry";

function cancellationTool(contract: typeof OPERATION_CANCEL_CAPABILITY | typeof RUN_CANCEL_CAPABILITY) {
  const tool = mcpProfileToolFor(contract.id);
  if (!tool || !tool.annotations.destructiveHint) throw new Error(`Missing destructive MCP projection for ${contract.id}`);
  const { name, description, inputSchema, runtimeInputSchema, annotations } = tool;
  return { name, description, inputSchema, runtimeInputSchema, annotations };
}

export const operationCancellation = cancellationTool(OPERATION_CANCEL_CAPABILITY);
export const runCancellation = cancellationTool(RUN_CANCEL_CAPABILITY);
