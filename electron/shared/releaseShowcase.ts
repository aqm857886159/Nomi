import { z } from "zod";
import type { DigestGroup, UpdateLocale, VersionNotes } from "./updateReminder";

const jargon = /攒批|热修|灰度|重构|合并请求|#\d+|\b(?:refactor|chore|hotfix|stack trace|IPC|Zustand|useEffect|pull request|commit|TypeError|ECONNRESET|PR\s*\d+)\b|(?:fix|feat|perf|build|docs)(?:\([^)]+\))?:/i;
const copy = z.string().trim().min(1).max(320).refine((s) => !/[\r\n<>]/.test(s) && !jargon.test(s), "Use plain product copy");
const bilingual = <T extends z.ZodTypeAny>(schema: T) => z.object({ zh: schema, en: schema }).strict();
const label = bilingual(copy);
const url = z.string().url().max(512).refine((value) => {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !/[<>\s]/.test(value) && !u.username && !u.password && (u.origin === "https://nomiaqm.com" ||
      (u.origin === "https://github.com" && u.pathname.startsWith("/aqm857886159/Nomi/")));
  } catch { return false; }
}, "Use an official Nomi HTTPS URL");

const action = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("open-settings"), target: z.enum(["general", "models", "ai", "automation", "file", "about"]), label }).strict(),
  z.object({ kind: z.literal("open-canvas"), target: z.literal("generation"), label }).strict(),
  z.object({ kind: z.literal("open-docs"), target: z.literal("handbook"), label }).strict(),
  z.object({ kind: z.literal("open-url"), target: url, label }).strict(),
]);

// Paths are relative to docs/release-notes, never user-supplied schemes or hostnames.
const asset = z.string().max(200).regex(/^v\d+\.\d+\.\d+\/(?:(?:\{locale\}|[a-zA-Z0-9_-]+)\/)*[a-zA-Z0-9_-]+\.[a-z0-9]+$/);
const image = asset.regex(/\.(?:png|jpe?g|webp)$/);
const frame = { aspectRatio: z.enum(["16/9", "16/10"]), alt: label };
const media = z.discriminatedUnion("kind", [
  z.object({ ...frame, kind: z.literal("image"), src: image }).strict(),
  z.object({ ...frame, kind: z.literal("video"), src: asset.regex(/\.mp4$/), poster: image.optional() }).strict(),
]);
const cardCopy = z.object({ badge: copy, headline: copy, summary: copy }).strict();
const card = z.object({ media, zh: cardCopy, en: cardCopy, action: action.optional() }).strict();
const group = z.object({ heading: copy, items: z.array(copy).min(1).max(12) }).strict();
export const releaseShowcaseSchema = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  // 发版时由 release-rollout 写进更新清单，手写的清单里没有；已发出去的旧版软件要这一项才认得清单。
  releasedAt: z.string().date().optional(),
  preview: z.literal(true).optional(),
  hero: card,
  highlights: z.array(card).min(2).max(4),
  improvements: bilingual(z.array(group).max(10)),
  telemetryFixes: bilingual(z.array(copy).max(12)),
}).strict().superRefine(({ improvements, telemetryFixes }, ctx) => {
  if (improvements.zh.length !== improvements.en.length ||
      improvements.zh.some((g, i) => g.items.length !== improvements.en[i]?.items.length)) {
    ctx.addIssue({ code: "custom", path: ["improvements"], message: "Match zh/en groups and items" });
  }
  if (telemetryFixes.zh.length !== telemetryFixes.en.length) {
    ctx.addIssue({ code: "custom", path: ["telemetryFixes"], message: "Match zh/en fixes" });
  }
});

export type ReleaseShowcase = z.infer<typeof releaseShowcaseSchema>;
export type ShowcaseMedia = z.infer<typeof media>;
export type ShowcaseAction = z.infer<typeof action>;

export function showcaseCover(media: ShowcaseMedia): string | undefined {
  return media.kind === "image" ? media.src : media.poster;
}

export function localizedAsset(path: string, locale: UpdateLocale): string {
  return path.replace(/\{locale\}/g, locale === "zh" ? "zh-CN" : "en");
}

export function showcaseAssetUrl(version: string, path: string, locale: UpdateLocale): string {
  return `https://raw.githubusercontent.com/aqm857886159/Nomi/v${version}/docs/release-notes/${localizedAsset(path, locale)}`;
}

export function showcaseAssets(showcase: ReleaseShowcase): string[] {
  const files = [showcase.hero, ...showcase.highlights].flatMap(({ media }) =>
    media.kind === "video" && media.poster ? [media.src, media.poster] : [media.src]);
  return [...new Set(files.flatMap((p) => [localizedAsset(p, "zh"), localizedAsset(p, "en")]))];
}

/** The updater and persisted reminders are untrusted. A bad showcase cannot block an update. */
export function publishedShowcase(input: unknown, version: string): ReleaseShowcase | undefined {
  const result = releaseShowcaseSchema.safeParse(input);
  if (result.success && !result.data.preview && result.data.version === version) return result.data;
  return undefined;
}

export type ShowcaseContent = {
  version: string;
  hero: Omit<ReleaseShowcase["hero"], "media"> & { media?: ShowcaseMedia };
  highlights: ReleaseShowcase["highlights"];
  improvements: Record<UpdateLocale, readonly DigestGroup[]>;
  telemetryFixes: Record<UpdateLocale, readonly string[]>;
  hiddenGroups?: Record<UpdateLocale, number>;
};

/** Preserve plain, partial and empty digests. Never invent a date, illustration or translated copy. */
export function showcaseFromVersionNotes(notes: VersionNotes): ShowcaseContent {
  const rich = notes.showcase && publishedShowcase(notes.showcase, notes.version);
  if (rich) return rich;
  const text = (locale: UpdateLocale) => ({ badge: "", headline: notes[locale].title ?? "", summary: "" });
  return {
    version: notes.version,
    hero: { zh: text("zh"), en: text("en") },
    highlights: [],
    improvements: { zh: notes.zh.groups, en: notes.en.groups },
    hiddenGroups: { zh: notes.zh.hiddenGroups, en: notes.en.hiddenGroups },
    telemetryFixes: { zh: notes.zh.telemetryFixes ?? [], en: notes.en.telemetryFixes ?? [] },
  };
}
