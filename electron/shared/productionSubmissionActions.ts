/**
 * One decision for tool receipts and the permission to offer a spend confirmation.
 *
 * `not_sent` and `rejected` both allow another try, but they are different facts: `not_sent` means no byte left this
 * machine; `rejected` means the provider received the order and refused it. Never report the second as the first.
 */
export function submissionActions(input: {
  status: string; errorCode?: string; providerTaskId?: string; materialized?: boolean; retryCount?: number;
}) {
  const refused = input.status !== "needs_attention" ? undefined
    : input.errorCode === "provider_not_reached" ? "not_sent" as const
    : input.errorCode === "provider_rejected" ? "rejected" as const : undefined;
  const answered = !!input.providerTaskId || input.errorCode === "output_retrieval_failed";
  const phase = input.materialized ? "succeeded"
    : input.status === "submission_unknown" ? "submission_unknown"
    : answered ? "accepted"
    : refused ?? "submitting";
  return {
    phase,
    accepted: refused ?? (answered ? "accepted" : "unknown"),
    allowedActions: [
      ...(input.providerTaskId ? ["query"] : ["inspect_provider"]),
      ...(refused && (input.retryCount ?? 0) < 1 ? ["retry"] : []),
      "request_new_attempt",
    ],
    // A request is not approval: a new attempt must still pass the human spend gate.
    newAttemptRequiresUserConfirmation: true,
  } as const;
}

export type SubmissionActionProjection = ReturnType<typeof submissionActions>;

/** Settled with no order at the provider: it never left this machine, or the provider refused it on the spot. */
export function endedBeforeAcceptance(actions: Pick<SubmissionActionProjection, "accepted">): boolean {
  return actions.accepted === "not_sent" || actions.accepted === "rejected";
}
