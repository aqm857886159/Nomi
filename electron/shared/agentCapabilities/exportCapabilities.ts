import { z } from "zod";
import { taskReferenceSchema } from './taskReference';

import type { CapabilityContract } from "./capabilityContract";
import { EXPORT_JOB_STATUSES } from "../contracts/exportTypes";

const revisionSchema = z.string().trim().min(1).max(64);
const exportJobIdSchema = z.string().trim().min(1).max(160);
const exportStatusSchema = z.enum(EXPORT_JOB_STATUSES);

const exportTimelinePiInputSchema = z
  .object({
    expectedRevision: revisionSchema,
    outputName: z.string().trim().min(1).max(120).optional(),
    aspectRatio: z.enum(["16:9", "9:16", "1:1", "4:5", "3:4", "4:3", "21:9"]).optional(),
    resolution: z.enum(["720p", "1080p"]).optional(),
    quality: z.enum(["small", "standard", "high"]).optional(),
  })
  .strict();
const exportJobPiInputSchema = z.object({ jobId: exportJobIdSchema, domain: z.literal('export').optional() }).strict();

export const exportReadSemanticInputSchema = z.discriminatedUnion("operation", [
  exportJobPiInputSchema.extend({ operation: z.literal("inspect_export_job") }),
  exportJobPiInputSchema.extend({ operation: z.literal("verify_render") }),
]);

export const exportWriteSemanticInputSchema = z.discriminatedUnion("operation", [
  exportTimelinePiInputSchema.extend({ operation: z.literal("export_timeline") }),
  exportJobPiInputSchema.extend({ operation: z.literal("cancel_export_job") }),
]);

export type ExportReadInput = z.infer<typeof exportReadSemanticInputSchema>;
export type ExportWriteInput = z.infer<typeof exportWriteSemanticInputSchema>;

const exportSummarySchema = z.string().trim().min(1).max(256);
const safeOutputReceiptSchema = z
  .object({
    available: z.boolean(),
    contentDecoded: z.boolean().optional(),
    summary: exportSummarySchema.optional(),
    bytes: z.number().int().safe().nonnegative().optional(),
    durationMs: z.number().finite().nonnegative().optional(),
  })
  .strict();
const safeFailureSchema = z
  .object({
    category: z.string().trim().min(1).max(64),
    /** 给创作者看的整句：哪一段、为什么、怎么办。 */
    message: z.string().trim().min(1).max(4_000).optional(),
  })
  .strict();

export const exportReadResultSchema = z.discriminatedUnion("operation", [
  z
    .object({
      operation: z.literal("inspect_export_job"),
      taskRef: taskReferenceSchema.optional(),
      jobId: exportJobIdSchema,
      status: exportStatusSchema,
      progress: z
        .object({
          ratio: z.number().finite().min(0).max(1),
          stage: z.string().trim().min(1).max(64),
        })
        .strict(),
      cancellable: z.boolean(),
      createdAt: z.string().max(64),
      updatedAt: z.string().max(64),
      completedAt: z.string().max(64).optional(),
      output: safeOutputReceiptSchema,
      warningCount: z.number().int().safe().nonnegative(),
      failure: safeFailureSchema.optional(),
      manifestIntegrity: z.enum(["canonical", "legacy_complete", "legacy_incomplete"]),
    })
    .strict(),
  z
    .object({
      operation: z.literal("verify_render"),
      jobId: exportJobIdSchema,
      verified: z.boolean(),
      verificationLevel: z.literal("export_job_output"),
      contentDecoded: z.boolean(),
      summary: exportSummarySchema.optional(),
      warningCount: z.number().int().safe().nonnegative().optional(),
      status: exportStatusSchema,
      bytes: z.number().int().safe().positive().optional(),
      durationMs: z.number().finite().nonnegative().nullable().optional(),
      code: z.string().trim().min(1).max(96).optional(),
      failure: z.string().trim().min(1).max(64).nullable().optional(),
      manifestIntegrity: z.enum(["canonical", "legacy_complete", "legacy_incomplete"]),
    })
    .strict(),
]);

export const exportWriteResultSchema = z.union([
  z
    .object({
      operation: z.literal("export_timeline"),
      accepted: z.literal(false),
      code: z.enum(["stale_revision", "empty_timeline", "media_unavailable", "media_saving", "cannot_export"]),
      /** 给创作者看的整句：哪几段、为什么、怎么办。 */
      message: z.string().trim().min(1).max(4_000).optional(),
      expectedRevision: revisionSchema.optional(),
      currentRevision: revisionSchema,
    })
    .strict(),
  z
    .object({
      operation: z.literal("export_timeline"),
      accepted: z.literal(true),
      taskRef: taskReferenceSchema.optional(),
      jobId: exportJobIdSchema,
      timelineRevision: revisionSchema,
      durationFrames: z.number().int().safe().positive(),
      profile: z
        .object({
          aspectRatio: z.enum(["16:9", "9:16", "1:1", "4:5", "3:4", "4:3", "21:9"]),
          resolution: z.enum(["720p", "1080p"]),
          quality: z.enum(["small", "standard", "high"]),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("cancel_export_job"),
      taskRef: taskReferenceSchema.optional(),
      jobId: exportJobIdSchema,
      cancelled: z.boolean(),
      status: exportStatusSchema,
      code: z.literal("export_not_cancellable").optional(),
    })
    .strict(),
]);

export type ExportReadResult = z.infer<typeof exportReadResultSchema>;
export type ExportWriteResult = z.infer<typeof exportWriteResultSchema>;

export function projectExportReadResult(source: unknown, operation: ExportReadInput["operation"]): ExportReadResult {
  const result = exportReadResultSchema.parse(source);
  if (result.operation !== operation) throw new Error("export operation mismatch");
  return result;
}

export function projectExportWriteResult(source: unknown, operation: ExportWriteInput["operation"]): ExportWriteResult {
  const result = exportWriteResultSchema.parse(source);
  if (result.operation !== operation) throw new Error("export operation mismatch");
  return result;
}

export const EXPORT_READ_ALIASES = Object.freeze({ inspect: "inspect_export_job", verify: "verify_render" });
export const EXPORT_WRITE_ALIASES = Object.freeze({ start: "export_timeline", cancel: "cancel_export_job" });

export function exportReadPiInputSchemaForAlias(alias: string): z.ZodTypeAny | undefined {
  return alias === EXPORT_READ_ALIASES.inspect || alias === EXPORT_READ_ALIASES.verify
    ? exportJobPiInputSchema
    : undefined;
}

export function exportWritePiInputSchemaForAlias(alias: string): z.ZodTypeAny | undefined {
  if (alias === EXPORT_WRITE_ALIASES.start) return exportTimelinePiInputSchema;
  if (alias === EXPORT_WRITE_ALIASES.cancel) return exportJobPiInputSchema;
  return undefined;
}

export function exportReadInputForAlias(alias: string, value: unknown): ExportReadInput | undefined {
  const schema = exportReadPiInputSchemaForAlias(alias);
  if (!schema) return undefined;
  return exportReadSemanticInputSchema.parse({ operation: alias, ...schema.parse(value) });
}

export function exportWriteInputForAlias(alias: string, value: unknown): ExportWriteInput | undefined {
  const schema = exportWritePiInputSchemaForAlias(alias);
  if (!schema) return undefined;
  return exportWriteSemanticInputSchema.parse({ operation: alias, ...schema.parse(value) });
}



export const EXPORT_READ_CAPABILITY = {
  id: "export.read",
  version: 1,
  // 模型面上导出任务经 `check_job`（归 generation.run.read）读；这两个名字是传输层的方法词表。
  aliases: { mcp: "nomi_export_job", method: EXPORT_READ_ALIASES.inspect },
  additionalAliases: { method: Object.freeze([EXPORT_READ_ALIASES.verify]) },
  inputSchema: exportReadSemanticInputSchema,
  outputSchema: exportReadResultSchema,
  effect: "read",
  effectClass: "reversible_local",
  execution: { port: "export", availability: "renderer_required" },
  exposure: "mcp_safe",
  requiredScope: "export:read",
  targetKind: "export",
} as const satisfies CapabilityContract<ExportReadInput, ExportReadResult>;

export const EXPORT_WRITE_CAPABILITY = {
  id: "export.write",
  version: 1,
  // 模型可见动词是 `export_video` 与 `cancel_job`；export_timeline / cancel_export_job 是传输层的方法词表。
  aliases: { pi: "export_video", method: EXPORT_WRITE_ALIASES.start },
  additionalAliases: { pi: Object.freeze(["cancel_job"]), method: Object.freeze([EXPORT_WRITE_ALIASES.cancel]) },
  inputSchema: exportWriteSemanticInputSchema,
  outputSchema: exportWriteResultSchema,
  effect: "destructive",
  effectClass: "irreversible",
  execution: { port: "export", availability: "renderer_required" },
  exposure: "internal_only",
  requiredScope: "export:write",
  targetKind: "export",
} as const satisfies CapabilityContract<ExportWriteInput, ExportWriteResult>;
