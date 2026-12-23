import { OPERATION_CANCEL_CAPABILITY as operation, RUN_CANCEL_CAPABILITY as run } from "../cancellation";
import type { VerbDeclaration } from "../verbDeclaration";

export function cancellationVerbs(): VerbDeclaration[] {
  return [{
    name: operation.aliases.mcp, contractId: operation.id, schema: operation.inputSchema,
    profiles: ["mcp"], profileReason: "headlessHost", effect: "irreversible", nextAction: "none",
    describe: {
      does: "Cancel one generation draft.",
      useWhen: "The user wants to discard a draft.",
      notWhen: "To stop a production run use nomi_run_cancel.",
      params: "Copy operationId from the draft.",
    },
    promptGuidelines: ["Pass operationId from the draft. For an uncertain submission use nomi_operation_control with action=reconcile."],
    examples: [{ when: "Discard a draft.", arguments: { operationId: "op-1" } }],
  }, {
    name: run.aliases.mcp, contractId: run.id, schema: run.inputSchema,
    profiles: ["mcp"], profileReason: "headlessHost", effect: "irreversible", nextAction: "none",
    describe: {
      does: "Cancel a production run.",
      useWhen: "The user wants to terminate the run.",
      notWhen: "To discard one generation draft use nomi_operation_cancel.",
      params: "Copy projectId and runId from the run.",
    },
    promptGuidelines: ["Pass projectId and runId. Finished artifacts stay in the project. For a temporary stop use nomi_run_control with action=pause."],
    examples: [{ when: "Terminate a run.", arguments: { projectId: "p-1", runId: "r-1" } }],
  }];
}
