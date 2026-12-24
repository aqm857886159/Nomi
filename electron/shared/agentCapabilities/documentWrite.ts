import { z } from "zod";

import type { DocumentAnchorRef } from "../capabilityTargeting";
import { SurfacePortWireError } from "../surfacePortBinding";
import type { CapabilityContract } from "./capabilityContract";

export const DOCUMENT_WRITE_ALIASES = Object.freeze({
  insert: "insert_at_cursor",
  replace: "replace_selection",
  append: "append_to_end",
} as const);

/** Executable only after the write has been bound to a document anchor. */
export const documentWriteMutationSchema = z
  .object({
    operation: z.enum(["insert", "replace", "append"]),
    content: z.string().min(1),
  })
  .strict();

export const documentWriteSemanticInputSchema = documentWriteMutationSchema.extend({
  operation: z.enum([...documentWriteMutationSchema.shape.operation.options, DOCUMENT_WRITE_ALIASES.replace]),
});

const selectionRange = z
  .object({
    kind: z.literal("range"),
    from: z.number().int().safe().nonnegative(),
    to: z.number().int().safe().nonnegative(),
    selectedTextHash: z.string().min(1),
  })
  .strict()
  .refine(({ from, to }) => from < to);

/** A non-document turn or disk writer has no position (null): it can only append or replace the whole script.
 * An insert needs a real position, and only a real range can turn selection intent into a replace mutation.
 * The editor checks its text and revision against the live document at execution. */
export function bindDocumentWrite(value: unknown, anchor: null): { input: DocumentWholeWrite; anchor: DocumentAnchorRef };
export function bindDocumentWrite(value: unknown, anchor: DocumentAnchorRef | null): { input: DocumentWriteMutation; anchor: DocumentAnchorRef };
export function bindDocumentWrite(value: unknown, anchor: DocumentAnchorRef | null): { input: DocumentWriteMutation; anchor: DocumentAnchorRef } {
  const { operation, content } = documentWriteSemanticInputSchema.parse(value);
  if (operation === DOCUMENT_WRITE_ALIASES.replace) {
    const range = selectionRange.safeParse(anchor);
    if (!range.success) throw new SurfacePortWireError("document_position_unavailable");
    return { input: { operation: "replace", content }, anchor: range.data };
  }
  const target: DocumentAnchorRef = anchor === null ? { kind: "whole-document" } : anchor;
  if (!target || typeof target.kind !== "string") throw new SurfacePortWireError("capability_input_invalid");
  if (operation === "insert" && target.kind === "whole-document") throw new SurfacePortWireError("document_position_unavailable");
  return { input: { operation, content }, anchor: target };
}

/** Safe write receipt. Editor/provider internals never cross the capability boundary. */
export const documentWriteResultSchema = z
  .object({
    applied: z.literal(true),
    revision: z.number().int().nonnegative(),
    contentHash: z.string().min(1),
  })
  .strict();

export type DocumentWriteInput = z.infer<typeof documentWriteSemanticInputSchema>;
/** Public verbs and method aliases cannot request an unscoped replacement. */
export type DocumentWriteVerbOperation = Exclude<DocumentWriteInput["operation"], "replace">;
export type DocumentWriteMutation = z.infer<typeof documentWriteMutationSchema>;
/** What can be written without a position. An insert is not one of them. */
export type DocumentWholeWrite = DocumentWriteMutation & { operation: "append" | "replace" };
export type DocumentWriteResult = z.infer<typeof documentWriteResultSchema>;

export function documentWriteOperationForAlias(alias: string): DocumentWriteVerbOperation | undefined {
  if (alias === DOCUMENT_WRITE_ALIASES.insert) return "insert";
  if (alias === DOCUMENT_WRITE_ALIASES.replace) return DOCUMENT_WRITE_ALIASES.replace;
  if (alias === DOCUMENT_WRITE_ALIASES.append) return "append";
  return undefined;
}

export const DOCUMENT_WRITE_CAPABILITY = {
  id: "document.write",
  version: 1,
  // 两个模型入口共用 where，方法别名也保留选区意图，直到绑定目标。
  aliases: {
    pi: "write_script",
    mcp: "nomi_document_edit",
    method: DOCUMENT_WRITE_ALIASES.insert,
  },
  additionalAliases: {
    method: Object.freeze([DOCUMENT_WRITE_ALIASES.replace, DOCUMENT_WRITE_ALIASES.append]),
  },
  inputSchema: documentWriteSemanticInputSchema,
  outputSchema: documentWriteResultSchema,
  effect: "reversible_write",
  effectClass: "reversible_local",
  execution: {
    port: "document",
    availability: "renderer_required",
  },
  exposure: "mcp_safe",
  requiredScope: "document:write",
  targetKind: "document",
} as const satisfies CapabilityContract<DocumentWriteInput, DocumentWriteResult>;
