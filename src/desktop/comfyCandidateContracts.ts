export type ComfyWorkflowMutationResult =
  | { ok: true; modelKey: string; kind: string; taskKind: string; vendorKey: string; revisionId: string }
  | { ok: false; error: string }
