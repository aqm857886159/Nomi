// 官网数据导出：只读 App 里各概念的唯一 owner，写出 marketing/data/site-data.json（不含任何价格）。
//
// 为什么要一份导出：官网生成器是 node .mjs，碰不到 App 的 TS 源；更重要的是官网不许自己再养一份
// 「有哪些模型 / 技能 / 提示词」——模型身份取 App 模型下拉的同一套去重（dedupeModelOptions），
// 能力取模型档案，技能取 App 的技能加载器，公开合集取 promptSources。官网只读这份 JSON。
// 方案：docs/plan/2026-09-28-site-libraries-seo.md §6。
//
// 用法：node --import tsx scripts/site/export-site-data.mts          写出 JSON 与派生图片
//       node --import tsx scripts/site/export-site-data.mts --check  只核对（JSON 逐字相同、派生图片与源文件哈希对得上）
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, loadImage, type Image } from "@napi-rs/canvas";
import { renderIllustration } from "../covers/render-illustrations.mjs";
import { writeFileAtomicSync } from "../lib/atomicFile.mjs";
import { discoverSkillRecords } from "../../electron/agentLane/laneSkillCatalog.mts";
import { applyBuiltinSeeds } from "../../electron/catalog/seedBuiltins.ts";
import type { CatalogState } from "../../electron/catalog/types.ts";
import { PROMPT_SOURCES } from "../../electron/promptLibrary/promptSources.ts";
import { mergeChannelDuration, projectChannelFacts, type ChannelDuration } from "../../electron/shared/modelArchetypes/index.ts";
import { MODEL_ARCHETYPES } from "../../electron/shared/modelArchetypes/builtInCatalog.ts";
import { dedupeModelOptions, modelCatalogLifecycle } from "../../src/config/modelIdentity.ts";
import { toCatalogModelOptions } from "../../src/config/modelOptionMappers.ts";
import { isReleasedForSite, readSiteRelease } from "./released-version.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT_JSON = path.join(root, "marketing/data/site-data.json");
const MEDIA_DIR = path.join(root, "marketing/assets/library");
const MEDIA_URL = "/assets/library";
/** 卡片与详情两种宽度。源图 1–4MB，官网只用派生图。 */
const MEDIA_WIDTHS = [640, 1280] as const;
const checkOnly = process.argv.includes("--check");
/** 只打印会导出的技能名（不写文件），给测试 / 人工核对用。 */
const listNamesOnly = process.argv.includes("--names");

type Localized = { "zh-CN": string; en: string };

const slugify = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const sha256 = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex").slice(0, 16);

// ---------- 模型 ----------

type SlotKind = string;
type ModelRoute = { archetypeId: string; vendor: string };
type ModelFacts = {
  intents: string[];
  modeTerms: string[];
  references: Record<SlotKind, number | null>;
  resolutions: string[];
  resolutionsByVendor?: Record<string, string[]>;
  aspectRatios: string[];
  durationSeconds: ChannelDuration | null;
  durationByVendor?: Record<string, ChannelDuration>;
  /** Fixed channel duration on pages that also list a variable-duration provider. */
  fixedDurationByVendor?: Record<string, number>;
  audio: boolean;
  audioVendors?: string[];
  variants: string[];
};

const archetypeById = new Map(MODEL_ARCHETYPES.map((archetype) => [archetype.id, archetype]));

const normalizeExportResolution = (value: string) =>
  value.trim().replace(/^(\d+)\s*[pP]$/, "$1p").replace(/^(\d+)\s*[kK]$/, "$1K");

function pushUnique(list: string[], value: string) {
  if (value && !list.includes(value)) list.push(value);
}

/** 一个模型在所有供应商那里的档案取并集：「至少有一家能做到」就算 Nomi 能做到。 */
function factsFor(routes: readonly ModelRoute[]): ModelFacts {
  const facts: ModelFacts = { intents: [], modeTerms: [], references: {}, resolutions: [], aspectRatios: [], durationSeconds: null, audio: false, variants: [] };
  const audioVendors = new Set<string>();
  const fixedDurations: Record<string, number> = {};
  const durationByVendor: Record<string, ChannelDuration> = {};
  const resolutionsByVendor: Record<string, string[]> = {};
  for (const { archetypeId, vendor } of routes) {
    const base = archetypeById.get(archetypeId);
    if (!base) continue;
    const channel = projectChannelFacts(base, vendor);
    if (channel.hasAudio) audioVendors.add(vendor);
    if (channel.fixedOutput?.durationSeconds !== undefined) fixedDurations[vendor] = channel.fixedOutput.durationSeconds;
    if (channel.durationSeconds) durationByVendor[vendor] = channel.durationSeconds;
    if (channel.resolutions.length) resolutionsByVendor[vendor] = channel.resolutions;
    facts.durationSeconds = mergeChannelDuration(facts.durationSeconds, channel.durationSeconds);
    for (const key of ["intents", "modeTerms", "variants", "resolutions", "aspectRatios"] as const) {
      for (const value of channel[key]) pushUnique(facts[key], value);
    }
    for (const [kind, max] of Object.entries(channel.maxReferencesBySlotKind)) {
      const previous = facts.references[kind];
      facts.references[kind] = max === null ? previous ?? null : Math.max(previous ?? 0, max);
    }
  }
  facts.audio = audioVendors.size > 0;
  const vendors = new Set(routes.map((route) => route.vendor));
  if (audioVendors.size && audioVendors.size < vendors.size) facts.audioVendors = [...audioVendors];
  if (vendors.size > 1 && Object.keys(fixedDurations).length) facts.fixedDurationByVendor = fixedDurations;
  if (vendors.size > 1 && new Set(Object.values(durationByVendor).map((d) => JSON.stringify(d))).size > 1) {
    facts.durationByVendor = durationByVendor;
  }
  if (vendors.size > 1 && new Set(Object.values(resolutionsByVendor).map((list) => JSON.stringify([...new Set(list.map(normalizeExportResolution))].sort()))).size > 1) {
    facts.resolutionsByVendor = resolutionsByVendor;
  }
  return facts;
}

function exportModels() {
  const empty: CatalogState = { version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} };
  const state = applyBuiltinSeeds(empty, "2026-01-01T00:00:00.000Z").state;
  const vendorByKey = new Map(state.vendors.map((vendor) => [vendor.key, vendor]));
  const rows = state.models.filter((model) => model.kind === "video" || model.kind === "image" || model.kind === "audio");
  // App 模型下拉的同一条路：目录行 → 选项 → 按 canonical 身份合并。
  const deduped = dedupeModelOptions(toCatalogModelOptions(rows as never));
  const slugs = new Map<string, string>();
  return deduped.map((model) => {
    const routes = model.providers.flatMap((provider) => {
      const id = (provider.option.meta as { archetypeId?: unknown } | undefined)?.archetypeId;
      return typeof id === "string" && id ? [{ archetypeId: id, vendor: provider.vendor ?? "" }] : [];
    });
    const archetypeIds = [...new Set(routes.map((route) => route.archetypeId))];
    const asciiId = /^[\x20-\x7e]+$/.test(model.canonicalId) ? model.canonicalId : "";
    let slug = slugify(asciiId || archetypeIds[0] || model.canonicalId);
    // 同一个 slug 被两条 canonical 身份抢：说明 App 那边没认出它们是同一个模型（§12 第 5 题）。
    // 不在官网这层偷偷合并（那是第二个身份 owner），只把冲突标出来。
    const identityGap = slugs.has(slug) ? slugs.get(slug)! : null;
    if (identityGap) slug = `${slug}-${slugify(model.providers[0].vendor ?? "other")}`;
    slugs.set(slug, model.canonicalId);
    const vendors = [...new Map(model.providers.map((provider) => {
      const vendor = vendorByKey.get(provider.vendor ?? "");
      return [provider.vendor ?? "", { key: provider.vendor ?? "", name: vendor?.name ?? provider.vendor ?? "", authType: vendor?.authType ?? "unknown" }];
    })).values()];
    return {
      slug,
      canonicalId: model.canonicalId,
      label: model.label,
      kind: model.providers[0].option.kind,
      lifecycle: modelCatalogLifecycle(model),
      recognized: model.recognized,
      archetypeIds,
      family: archetypeById.get(archetypeIds[0] ?? "")?.family ?? null,
      identityGapWith: identityGap,
      vendors,
      facts: factsFor(routes),
    };
  });
}

// ---------- 技能与效果 ----------

type MediaEntry = {
  source: string;
  sourceHash: string;
  files: Record<string, string>;
  artworkHash?: string;
  fileHashes?: Record<string, string>;
};

async function deriveMedia(
  sourceFile: string,
  name: string,
  manifest: MediaEntry[],
  widths: readonly number[] = MEDIA_WIDTHS,
  artworkFile?: string,
  namesOnly = listNamesOnly,
) {
  const source = path.relative(root, sourceFile).replaceAll("\\", "/");
  const sourceHash = sha256(sourceFile);
  const prior = previousMedia.get(source);
  const artworkHash = artworkFile ? sha256(artworkFile) : undefined;
  const fileHashes: Record<string, string> = {};
  let image: Image | undefined;
  const files: Record<string, string> = {};
  for (const width of widths) {
    const fileName = `${name}-${width}.webp`;
    const target = path.join(MEDIA_DIR, fileName);
    files[width] = `${MEDIA_URL}/${fileName}`;
    if (namesOnly) continue;
    // Compare committed digests on any OS. Native rasterizers can encode identical pixels differently.
    if (artworkHash && fs.existsSync(target)) fileHashes[width] = sha256(target);
    if (checkOnly) continue;
    if (prior?.sourceHash === sourceHash && fs.existsSync(target)
      && (!artworkHash || (prior.artworkHash === artworkHash && prior.fileHashes?.[width] === fileHashes[width]))) continue;
    image ??= await loadImage(sourceFile);
    const targetWidth = Math.min(width, image.width);
    const targetHeight = Math.max(2, Math.round(image.height * targetWidth / image.width / 2) * 2);
    const canvas = createCanvas(targetWidth, targetHeight);
    const context = canvas.getContext("2d");
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, targetWidth, targetHeight);
    const encoded = canvas.encodeSync("webp", 80);
    writeFileAtomicSync(target, encoded);
    if (artworkHash) fileHashes[width] = sha256(target);
  }
  manifest.push({ source, sourceHash, files, ...(artworkHash ? { artworkHash, fileHashes } : {}) });
  return files;
}

let previousMedia = new Map<string, MediaEntry>();

async function exportLibrary(media: MediaEntry[], releasedVersion: string | null, { namesOnly = listNamesOnly } = {}) {
  const { records, diagnostics } = await discoverSkillRecords([{ path: path.join(root, "skills"), origin: "builtin" }]);
  const errors = diagnostics.filter((diagnostic) => diagnostic.type === "error");
  if (errors.length) throw new Error(`技能目录有错误：\n${errors.map((error) => `- ${error.path}: ${error.message}`).join("\n")}`);
  const published = records
    .filter((record) => record.curation && !record.manifestError)
    // 官网只展示最新已发布版本里就有的技能：声明了 available-since 而版本没到的不导出；没声明的照旧。
    .filter((record) => isReleasedForSite(record.manifest?.availableSince, releasedVersion))
    .sort((left, right) => left.directoryName.localeCompare(right.directoryName));
  const library = [];
  for (const record of published) {
    const curation = record.curation!;
    const licenseFile = ["LICENSE.txt", "LICENSE", "LICENSE.md"].map((name) => path.join(record.packageDir, name)).find((file) => fs.existsSync(file));
    const illustration = curation.kind === "skill" && curation.preview?.provenance === "illustration";
    const upstreamPreview = curation.kind === "skill" && curation.preview?.provenance === "upstream-output";
    if (upstreamPreview && !curation.preview?.sourceUrl) {
      throw new Error(`${record.directoryName}: upstream-output skill preview requires sourceUrl`);
    }
    if (curation.kind === "skill" && curation.preview?.provenance !== "local-output" && !illustration && !upstreamPreview) {
      throw new Error(`${record.directoryName}: public curated skills require a hand-drawn illustration or attributed upstream-output`);
    }
    // Genuine app output remains in its skill package; illustrated and attributed upstream-output previews go on the site.
    const publicMedia = curation.kind === "effect" || illustration || upstreamPreview ? curation.preview : undefined;
    const previewFile = publicMedia ? path.join(record.packageDir, publicMedia.path) : null;
    const artworkFile = illustration ? path.join(record.packageDir, "assets/cover.svg") : undefined;
    if (illustration) {
      if (curation.preview?.path !== "assets/cover.png" || curation.preview.type !== "image" || curation.preview.sourceUrl) {
        throw new Error(`${record.directoryName}: use the local illustration as the skill preview`);
      }
      if (!checkOnly && !namesOnly) {
        const sourceRel = previewFile ? path.relative(root, previewFile).replaceAll("\\", "/") : "";
        const prior = previousMedia.get(sourceRel);
        const artworkMatchesCommitted = Boolean(
          previewFile
            && artworkFile
            && fs.existsSync(previewFile)
            && fs.existsSync(artworkFile)
            && prior?.artworkHash === sha256(artworkFile)
            && prior?.sourceHash === sha256(previewFile)
            && MEDIA_WIDTHS.every((width) => {
              const target = path.join(MEDIA_DIR, `${record.directoryName}-${width}.webp`);
              return fs.existsSync(target) && prior?.fileHashes?.[width] === sha256(target);
            }),
        );
        if (!artworkMatchesCommitted) await renderIllustration(path.join(record.packageDir, "assets"), false);
      }
    }
    const preview = previewFile && fs.existsSync(previewFile) && publicMedia?.type === "image"
      ? { ...await deriveMedia(previewFile, record.directoryName, media, MEDIA_WIDTHS, artworkFile, namesOnly), provenance: publicMedia.provenance, sourceUrl: publicMedia.sourceUrl ?? null }
      : null;
    library.push({
      name: record.directoryName,
      kind: curation.kind,
      group: curation.group as Localized,
      groupId: slugify(curation.group.en),
      title: curation.title as Localized,
      summary: curation.summary as Localized,
      creatorSummary: (curation.creatorSummary ?? null) as Localized | null,
      appliesTo: curation.appliesTo,
      slots: curation.slots,
      license: curation.license,
      licenseText: licenseFile ? fs.readFileSync(licenseFile, "utf8").trim() : null,
      source: { url: curation.source.url, author: curation.source.author, revision: curation.source.revision, changes: curation.source.changes },
      preview,
      repositoryPath: `skills/${record.directoryName}`,
      /** 声明了 Nomi 工具的技能只能在 Nomi 里跑（官网「在其他助手里用」要照实说）。 */
      nomiTools: record.manifest?.tools ?? [],
      body: record.content.trim(),
    });
  }
  return library;
}

// ---------- 公开合集与表情预设 ----------

/** 软件自带、官网不放的两条：一条拿在世的政客开玩笑，一条拿影视里女角色洗澡当场景。软件里删掉时会在这里报错，连这份名单一起删。 */
const NOT_ON_SITE = [
  { sourceId: "imgedify-gpt4o", title: "讽刺漫画" },
  { sourceId: "imgedify-gpt4o", title: "微型立体场景呈现" },
];

function exportCollections() {
  const bundled = JSON.parse(fs.readFileSync(path.join(root, "electron/promptLibrary/promptLibrarySeed.json"), "utf8")) as Array<{ title: string; prompt: string; sourceId: string }>;
  const withheld = new Set(NOT_ON_SITE.map(({ sourceId, title }) => {
    const found = bundled.filter((item) => item.sourceId === sourceId && item.title.trim() === title);
    if (found.length !== 1) throw new Error(`官网不放的「${title}」在 ${sourceId} 里应该正好一条，现在有 ${found.length} 条：改 NOT_ON_SITE`);
    return found[0];
  }));
  const seed = bundled.filter((item) => !withheld.has(item));
  return PROMPT_SOURCES.map((source) => ({
    id: source.id,
    label: source.label,
    sourceUrl: source.sourceUrl,
    promptType: source.promptType,
    license: source.license,
    // 只放 App 离线内置的那一部分（在线拉取的数量随上游变，不写死在网页上）。
    prompts: seed.filter((item) => item.sourceId === source.id).map((item) => ({ title: item.title.trim(), prompt: item.prompt.trim() })),
  }));
}

async function exportExpressions(media: MediaEntry[]) {
  const pack = JSON.parse(fs.readFileSync(path.join(root, "electron/promptLibrary/builtinExpressionPack.json"), "utf8")) as Array<{ id: string; title: string; prompt: string; mediaUrl: string }>;
  const expressions = [];
  for (const item of pack) {
    const sourceFile = path.join(root, "public", item.mediaUrl);
    expressions.push({
      id: item.id,
      title: item.title,
      prompt: item.prompt,
      media: fs.existsSync(sourceFile) ? await deriveMedia(sourceFile, `expression-${item.id}`, media, [640]) : null,
    });
  }
  return expressions;
}

// ---------- 写出 / 核对 ----------

export async function exportedSkillNames(releasedVersion: string | null): Promise<string[]> {
  return (await exportLibrary([], releasedVersion, { namesOnly: true })).map((item) => item.name);
}

async function main() {
  const mediaManifestFile = path.join(root, "marketing/data/site-media.json");
  if (fs.existsSync(mediaManifestFile)) {
    const prior = JSON.parse(fs.readFileSync(mediaManifestFile, "utf8")) as MediaEntry[];
    previousMedia = new Map(prior.map((entry) => [entry.source, entry]));
  }
  const media: MediaEntry[] = [];
  const release = readSiteRelease(JSON.parse(fs.readFileSync(OUT_JSON, "utf8")));
  const { releasedVersion } = release;
  if (listNamesOnly) {
    console.log(JSON.stringify(await exportedSkillNames(releasedVersion)));
    return;
  }
  const data = {
    schemaVersion: 1,
    ...release,
    models: exportModels(),
    library: await exportLibrary(media, releasedVersion),
    collections: exportCollections(),
    expressions: await exportExpressions(media),
  };
  const json = `${JSON.stringify(data, null, 2)}\n`;
  const mediaJson = `${JSON.stringify(media, null, 2)}\n`;
  if (checkOnly) {
    const stale: string[] = [];
    if (!fs.existsSync(OUT_JSON) || fs.readFileSync(OUT_JSON, "utf8") !== json) stale.push(path.relative(root, OUT_JSON));
    if (!fs.existsSync(mediaManifestFile) || fs.readFileSync(mediaManifestFile, "utf8") !== mediaJson) stale.push(path.relative(root, mediaManifestFile));
    for (const entry of media) for (const url of Object.values(entry.files)) {
      if (!fs.existsSync(path.join(root, "marketing", url))) stale.push(`marketing${url}`);
    }
    if (stale.length) {
      console.error(`官网数据过期，跑 pnpm run build:site 重新导出：\n${stale.map((item) => `- ${item}`).join("\n")}`);
      process.exitCode = 1;
      return;
    }
    console.log("SITE DATA CHECK PASS");
    return;
  }
  fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
  fs.writeFileSync(OUT_JSON, json);
  fs.writeFileSync(mediaManifestFile, mediaJson);
  console.log(`wrote ${path.relative(root, OUT_JSON)}: ${data.models.length} models, ${data.library.length} library items, ${data.collections.length} collections, ${data.expressions.length} expressions, ${media.length} media`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
