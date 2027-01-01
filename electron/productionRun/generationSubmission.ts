import type { ProductionRunRuntimeEnvelopeStore, RuntimeEnvelopeSealInput } from "./productionRunRuntimeEnvelope";
import { SubmissionReceiptUnknownError, createSubmissionOutbox, notSentIfOccupied, type SubmissionOutboxDependencies, type SubmissionOutboxRequest } from "./submissionOutbox";

export type RunOwnedGenerationSubmissionInput = {
  request: SubmissionOutboxRequest;
  envelope: RuntimeEnvelopeSealInput;
};

export type RunOwnedGenerationSubmissionDependencies = Omit<SubmissionOutboxDependencies, "afterDispatch" | "queuePermit"> & {
  envelopeFor: (input: { runId: string; jobId: string }) => ProductionRunRuntimeEnvelopeStore;
};

export function createRunOwnedGenerationSubmission(deps: RunOwnedGenerationSubmissionDependencies) {
  const outbox = createSubmissionOutbox({
    ...deps,
    queuePermit: undefined,
    persistAcceptance: (receipt, input, onSaved) =>
      deps.envelopeFor({ runId: input.run.runId, jobId: input.job.jobId }).markProviderAccepted({ providerTaskId: receipt.taskId, acceptance: receipt }, onSaved),
    afterDispatch: async (result, input) => {
      await deps.envelopeFor({ runId: input.run.runId, jobId: input.job.jobId }).markProviderAccepted({ providerTaskId: result.providerTaskId, rawReceipt: result });
    },
  });

  async function submit(input: RunOwnedGenerationSubmissionInput) {
    const envelope = deps.envelopeFor({ runId: input.request.runId, jobId: input.request.jobId });
    try {
      envelope.seal(input.envelope);
    } catch (error) {
      throw notSentIfOccupied(error);
    }
    try {
      return await outbox.submit(input.request);
    } catch (error) {
      if (error instanceof SubmissionReceiptUnknownError) envelope.markSubmittedUnknown();
      throw error;
    }
  }

  return { submit };
}

