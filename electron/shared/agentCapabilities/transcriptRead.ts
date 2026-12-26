import { z } from "zod";

import type { CapabilityContract } from "./capabilityContract";

const canonicalIdSchema = z.string().trim().min(1).max(160);

export const transcriptStatusSchema = z.enum(["complete", "no_audio", "partial", "untranscribed", "failed"]);
export type TranscriptStatus = z.infer<typeof transcriptStatusSchema>;

export const projectedTranscriptSegmentSchema = z
  .object({
    index: z.number().int().min(0),
    start: z.number().finite().min(0),
    end: z.number().finite().min(0),
    startFrame: z.number().int().min(0),
    endFrame: z.number().int().min(0),
    text: z.string(),
    /** `词@起帧-止帧`，空格隔开。旧稿和读得太多时没有。 */
    words: z.string().optional(),
  })
  .strict();

export const findTranscriptMatchSchema = z
  .object({
    sourceAssetId: canonicalIdSchema,
    assetTitle: z.string(),
    index: z.number().int().min(0),
    start: z.number().finite().min(0),
    end: z.number().finite().min(0),
    startFrame: z.number().int().min(0),
    endFrame: z.number().int().min(0),
    text: z.string(),
  })
  .strict();

const sharedSourceAssetIdField = canonicalIdSchema
  .optional()
  .describe("Media asset ID from look_at_media; omit for primary media.");

const readTranscriptFields = {
  sourceAssetId: sharedSourceAssetIdField,
  fromFrame: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe("Start frame (inclusive, >= 0) at project fps."),
  toFrame: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("End frame (exclusive, > fromFrame) at project fps."),
  maxSegments: z
    .number()
    .int()
    .min(1)
    .max(500)
    .optional()
    .describe("Max segments per page (default 200, max 500)."),
};

function validateTranscriptRange(
  value: { fromFrame?: number; toFrame?: number },
  context: z.RefinementCtx,
): void {
  if (value.fromFrame !== undefined && value.toFrame !== undefined && value.toFrame <= value.fromFrame) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["toFrame"],
      message: "toFrame must be strictly greater than fromFrame.",
    });
  }
}

export const readTranscriptPiInputSchema = z
  .object({
    ...readTranscriptFields,
    allowDownload: z.boolean().optional().describe("User agreed to download."),
  })
  .strict()
  .superRefine(validateTranscriptRange);

const findTranscriptFields = {
  query: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .describe("Phrase or keyword to find in spoken dialogue."),
  sourceAssetId: sharedSourceAssetIdField,
  maxMatches: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe("Max matches to return (default 20, max 50)."),
};

export const findTranscriptPiInputSchema = z.object(findTranscriptFields).strict();

const readTranscriptSemanticBranch = z
  .object({
    operation: z.literal("read_transcript"),
    ...readTranscriptFields,
  })
  .strict()
  .superRefine(validateTranscriptRange);

const findTranscriptSemanticBranch = z
  .object({
    operation: z.literal("find_transcript"),
    ...findTranscriptFields,
  })
  .strict();

export const transcriptReadSemanticInputSchema = z.union([
  readTranscriptSemanticBranch,
  findTranscriptSemanticBranch,
]);

export const readTranscriptResultSchema = z
  .object({
    operation: z.literal("read_transcript"),
    sourceAssetId: canonicalIdSchema,
    assetTitle: z.string(),
    fps: z.number().finite().positive(),
    status: transcriptStatusSchema,
    complete: z.boolean(),
    hasAudio: z.boolean().nullable(),
    language: z.string().nullable(),
    totalSegments: z.number().int().min(0),
    returnedSegments: z.number().int().min(0),
    truncated: z.boolean(),
    nextFromFrame: z.number().int().min(0).optional(),
    segments: z.array(projectedTranscriptSegmentSchema),
    failureReason: z.string().optional(),
    note: z.string().optional(),
  })
  .strict();

export const findTranscriptResultSchema = z
  .object({
    operation: z.literal("find_transcript"),
    query: z.string().min(1),
    sourceAssetId: canonicalIdSchema.optional(),
    fps: z.number().finite().positive(),
    status: transcriptStatusSchema,
    complete: z.boolean(),
    hasAudio: z.boolean().nullable(),
    searchedAssets: z.number().int().min(0),
    untranscribedAssets: z.number().int().min(0),
    totalMatches: z.number().int().min(0),
    truncated: z.boolean(),
    matches: z.array(findTranscriptMatchSchema),
    hint: z.string().optional(),
    failureReason: z.string().optional(),
  })
  .strict();

export const transcriptReadResultSchema = z.discriminatedUnion("operation", [
  readTranscriptResultSchema,
  findTranscriptResultSchema,
]);

export type TranscriptReadInput = z.infer<typeof transcriptReadSemanticInputSchema>;
export type TranscriptReadResult = z.infer<typeof transcriptReadResultSchema>;

export const TRANSCRIPT_READ_ALIASES = Object.freeze({
  read: "read_transcript",
  find: "find_transcript",
});

export function transcriptReadPiInputSchemaForAlias(alias: string): z.ZodTypeAny | undefined {
  if (alias === TRANSCRIPT_READ_ALIASES.read) return readTranscriptPiInputSchema;
  if (alias === TRANSCRIPT_READ_ALIASES.find) return findTranscriptPiInputSchema;
  return undefined;
}

export function transcriptReadInputForAlias(alias: string, value: unknown): TranscriptReadInput | undefined {
  const schema = transcriptReadPiInputSchemaForAlias(alias);
  if (!schema) return undefined;
  // `allowDownload` 是问过创作者之后的点头，不是「读哪一段」，外部清单里也没有它。
  const { allowDownload: _allowDownload, ...parsed } = schema.parse(value) as Record<string, unknown>;
  return transcriptReadSemanticInputSchema.parse({ operation: alias, ...parsed });
}

export function projectTranscriptReadResult(
  expectedOperation: TranscriptReadResult["operation"],
  source: unknown,
): TranscriptReadResult {
  const parsed = transcriptReadResultSchema.parse(source);
  if (parsed.operation !== expectedOperation) {
    throw new Error(`transcript operation mismatch: expected ${expectedOperation}, got ${parsed.operation}`);
  }
  return parsed;
}

export const TRANSCRIPT_READ_CAPABILITY = {
  id: "transcript.read",
  version: 1,
  aliases: {
    pi: TRANSCRIPT_READ_ALIASES.read,
    mcp: "nomi_transcript_read",
    method: TRANSCRIPT_READ_ALIASES.find,
  },
  inputSchema: transcriptReadSemanticInputSchema,
  outputSchema: transcriptReadResultSchema,
  effect: "read",
  effectClass: "reversible_local",
  execution: {
    port: "asset",
    availability: "main_or_renderer",
  },
  exposure: "mcp_safe",
  requiredScope: "asset:read",
  targetKind: "asset",
} as const satisfies CapabilityContract<TranscriptReadInput, TranscriptReadResult>;
