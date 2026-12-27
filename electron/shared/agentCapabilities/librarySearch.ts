import { z } from "zod";

import type { PromptMediaType } from "../contracts/promptLibrary";
import { parseSkillLogicalLocation } from "../skillKey";
import type { CapabilityContract } from "./capabilityContract";

export type LibrarySearchKind = PromptMediaType | "skill";

const LIBRARY_SEARCH_KIND_MAP = {
  image: true,
  video: true,
  skill: true,
} as const satisfies Record<LibrarySearchKind, true>;

export const LIBRARY_SEARCH_KINDS = Object.keys(LIBRARY_SEARCH_KIND_MAP) as [
  LibrarySearchKind,
  ...LibrarySearchKind[],
];
export const LIBRARY_SEARCH_LANGUAGES = ["zh-CN", "en"] as const;

export const MAX_SEARCH_LIBRARY_ITEMS = 5;
export const MAX_SEARCH_LIBRARY_SNIPPET_BYTES = 420;
export const MAX_SEARCH_LIBRARY_TOTAL_BYTES = 3_200;

export const librarySearchSemanticInputSchema = z
  .object({
    operation: z.literal("query_library"),
    query: z.string().trim().min(1).max(200),
    kind: z.enum(LIBRARY_SEARCH_KINDS).optional(),
    language: z.enum(LIBRARY_SEARCH_LANGUAGES).optional(),
    model: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export const librarySearchItemSchema = z
  .object({
    kind: z.enum(LIBRARY_SEARCH_KINDS),
    id: z.string().trim().min(1).max(200),
    title: z.string().trim().min(1).max(200),
    snippet: z.string().trim().min(1).max(560),
    language: z.enum(LIBRARY_SEARCH_LANGUAGES),
    source: z.string().trim().min(1).max(160),
    sourceUrl: z.string().max(500).optional(),
    location: z
      .string()
      .trim()
      .min(1)
      .max(260)
      .refine(
        (value) => {
          const parsed = parseSkillLogicalLocation(value);
          return parsed !== null && parsed.subpath.length === 0;
        },
        { message: "Skill location must be a logical skill://<id> handle." },
      )
      .optional(),
    license: z.string().trim().min(1).max(80),
  })
  .strict();

export const librarySearchResultSchema = z
  .object({
    items: z.array(librarySearchItemSchema).max(MAX_SEARCH_LIBRARY_ITEMS),
    totalMatches: z.number().int().nonnegative(),
    truncated: z.boolean(),
    byteLength: z.number().int().nonnegative().max(MAX_SEARCH_LIBRARY_TOTAL_BYTES),
    message: z.string().trim().min(1).max(240).optional(),
  })
  .strict();

export type LibrarySearchLanguage = (typeof LIBRARY_SEARCH_LANGUAGES)[number];
export type LibrarySearchInput = z.infer<typeof librarySearchSemanticInputSchema>;
export type LibrarySearchItem = z.infer<typeof librarySearchItemSchema>;
export type LibrarySearchResult = z.infer<typeof librarySearchResultSchema>;

export const LIBRARY_SEARCH_ALIASES = Object.freeze({
  search: "query_library",
});

export const LIBRARY_SEARCH_CAPABILITY = {
  id: "skill.read",
  version: 1,
  aliases: { pi: "search_library", method: LIBRARY_SEARCH_ALIASES.search },
  inputSchema: librarySearchSemanticInputSchema,
  outputSchema: librarySearchResultSchema,
  effect: "read",
  effectClass: "reversible_local",
  execution: { port: "skills", availability: "main_only" },
  exposure: "internal_only",
  requiredScope: "skills:read",
  targetKind: "project",
} as const satisfies CapabilityContract<LibrarySearchInput, LibrarySearchResult>;

export function librarySearchInputForAlias(alias: string, args: unknown): LibrarySearchInput | undefined {
  if (alias !== LIBRARY_SEARCH_ALIASES.search) return undefined;
  return librarySearchSemanticInputSchema.parse({ operation: "query_library", ...(args ?? {}) });
}
