import { z } from "zod";

import type { CapabilityContract } from "./capabilityContract";

const assetIdSchema = z.string().trim().min(1).max(512);
const boundedTextSchema = z.string().max(4_096);
const mediaKindSchema = z.enum(["image", "video", "audio"]);
const nonNegativeIntegerSchema = z.number().int().safe().nonnegative();
const positiveIntegerSchema = z.number().int().safe().positive();
const positiveNumberSchema = z.number().finite().positive();

const getMediaPiInputSchema = z.object({ assetId: assetIdSchema }).strict();
const inspectMediaPiInputSchema = getMediaPiInputSchema;
const searchMediaPiInputSchema = z
  .object({
    query: z.string().trim().max(200).optional(),
    kinds: z.array(mediaKindSchema).max(3).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  })
  .strict();
const inspectSourceRangeFields = {
  assetId: assetIdSchema,
  startFrame: nonNegativeIntegerSchema,
  endFrame: positiveIntegerSchema,
} as const;
const inspectSourceRangePiInputSchema = z
  .object(inspectSourceRangeFields)
  .strict()
  .refine((value) => value.endFrame > value.startFrame, {
    message: "endFrame must be greater than startFrame",
  });

export const assetReadSemanticInputSchema = z.union([
  getMediaPiInputSchema.extend({ operation: z.literal("get_media") }),
  inspectMediaPiInputSchema.extend({ operation: z.literal("inspect_media") }),
  searchMediaPiInputSchema.extend({ operation: z.literal("search_media") }),
  z
    .object({ operation: z.literal("inspect_source_range"), ...inspectSourceRangeFields })
    .strict()
    .refine((value) => value.endFrame > value.startFrame, {
      message: "endFrame must be greater than startFrame",
    }),
]);

export type AssetReadInput = z.infer<typeof assetReadSemanticInputSchema>;

const projectedMediaSchema = z
  .object({
    id: assetIdSchema,
    name: boundedTextSchema,
    kind: mediaKindSchema,
    createdAt: z.string().max(64),
    updatedAt: z.string().max(64),
    contentType: z.string().max(256).optional(),
    sizeBytes: nonNegativeIntegerSchema.optional(),
    ownerNodeId: assetIdSchema.optional(),
  })
  .strict();

const technicalMetadataSchema = z
  .object({
    durationSeconds: positiveNumberSchema.optional(),
    width: positiveIntegerSchema.optional(),
    height: positiveIntegerSchema.optional(),
    fps: positiveNumberSchema.optional(),
    videoCodec: z.string().max(128).optional(),
    audioCodec: z.string().max(128).optional(),
    hasAudio: z.boolean().optional(),
    sampleRate: positiveIntegerSchema.optional(),
    channels: positiveIntegerSchema.optional(),
  })
  .strict();

const sourceUsageSchema = z
  .object({
    clipId: assetIdSchema,
    timelineRange: z.object({ startFrame: nonNegativeIntegerSchema, endFrame: positiveIntegerSchema }).strict(),
    sourceWindow: z.object({ startFrame: nonNegativeIntegerSchema, endFrame: positiveIntegerSchema }).strict(),
  })
  .strict();

/** 主进程量声音：窗口给出哪条素材、哪一截（不给 = 整条），秒。 */
export type AssetSoundRequest = Readonly<{ projectId: string; url: string; range?: Readonly<{ startSeconds: number; endSeconds: number }> }>;
/** 哪几段有声（素材里的秒），`ignoredPause` 秒以内的停顿并在段里；没量成就说没量成，和「没有声音」分开。 */
export type AssetSound =
  | Readonly<{ spans: readonly Readonly<{ start: number; end: number }>[]; ignoredPause: number }>
  | Readonly<{ notMeasured: "too_long" | "unreadable" }>;

/** 一条素材最多说这么多段；停顿更多时只在长的那些上分开。 */
export const ASSET_SOUND_SPAN_LIMIT = 40;

/** 哪几段有声，字段名和 `add_clips` 收的一样，能原样填进去。空 = 从头到尾没有声音。 */
const soundFields = {
  sound: z.array(z.object({ sourceStartFrame: nonNegativeIntegerSchema, sourceEndFrame: positiveIntegerSchema }).strict()).max(ASSET_SOUND_SPAN_LIMIT).optional(),
  pausesInsideUpToSeconds: positiveNumberSchema.optional(),
  soundNotMeasured: z.string().max(200).optional(),
} as const;

export const ASSET_SOURCE_USAGE_LIMIT = 4_096;

export const assetReadResultSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("get_media"), media: projectedMediaSchema }).strict(),
  z
    .object({
      operation: z.literal("inspect_media"),
      media: projectedMediaSchema,
      technical: technicalMetadataSchema,
      timelineFps: positiveNumberSchema.optional(),
      knownSourceFrames: positiveIntegerSchema.optional(),
      ...soundFields,
      semanticInspection: z.literal("not_performed"),
    })
    .strict(),
  z
    .object({
      operation: z.literal("search_media"),
      query: z.string().max(200),
      total: nonNegativeIntegerSchema,
      truncated: z.boolean(),
      media: z.array(projectedMediaSchema).max(100),
    })
    .strict(),
  z
    .object({
      operation: z.literal("inspect_source_range"),
      assetId: assetIdSchema,
      timelineFps: positiveNumberSchema,
      sourceRange: z.object({ startFrame: nonNegativeIntegerSchema, endFrame: positiveIntegerSchema }).strict(),
      valid: z.boolean(),
      knownSourceFrames: positiveIntegerSchema.optional(),
      totalUsageCount: nonNegativeIntegerSchema,
      truncated: z.boolean(),
      usages: z.array(sourceUsageSchema).max(ASSET_SOURCE_USAGE_LIMIT),
      ...soundFields,
      semanticInspection: z.literal("not_performed"),
    })
    .strict(),
]);

export type AssetReadResult = z.infer<typeof assetReadResultSchema>;

export function projectAssetReadResult(source: unknown, operation: AssetReadInput["operation"]): AssetReadResult {
  const result = assetReadResultSchema.parse(source);
  if (result.operation !== operation) throw new Error("asset operation mismatch");
  return result;
}

export const ASSET_READ_ALIASES = Object.freeze({
  get: "get_media",
  inspect: "inspect_media",
  search: "search_media",
  inspectRange: "inspect_source_range",
});

export function assetReadPiInputSchemaForAlias(alias: string): z.ZodTypeAny | undefined {
  switch (alias) {
    case ASSET_READ_ALIASES.get:
      return getMediaPiInputSchema;
    case ASSET_READ_ALIASES.inspect:
      return inspectMediaPiInputSchema;
    case ASSET_READ_ALIASES.search:
      return searchMediaPiInputSchema;
    case ASSET_READ_ALIASES.inspectRange:
      return inspectSourceRangePiInputSchema;
    default:
      return undefined;
  }
}

export function assetReadInputForAlias(alias: string, value: unknown): AssetReadInput | undefined {
  const schema = assetReadPiInputSchemaForAlias(alias);
  if (!schema) return undefined;
  return assetReadSemanticInputSchema.parse({ operation: alias, ...schema.parse(value) });
}


export const ASSET_READ_CAPABILITY = {
  id: "asset.read",
  version: 1,
  // 模型可见动词：`search_media` 与 `inspect_media`；四个 operation 名字是传输层的方法词表。
  aliases: { pi: ASSET_READ_ALIASES.search, mcp: "nomi_media_query", method: ASSET_READ_ALIASES.get },
  additionalAliases: {
    pi: Object.freeze([ASSET_READ_ALIASES.inspect]),
    method: Object.freeze([
      ASSET_READ_ALIASES.inspect,
      ASSET_READ_ALIASES.search,
      ASSET_READ_ALIASES.inspectRange,
    ]),
  },
  inputSchema: assetReadSemanticInputSchema,
  outputSchema: assetReadResultSchema,
  effect: "read",
  effectClass: "reversible_local",
  execution: { port: "asset", availability: "renderer_required" },
  exposure: "mcp_safe",
  requiredScope: "asset:read",
  targetKind: "asset",
} as const satisfies CapabilityContract<AssetReadInput, AssetReadResult>;
