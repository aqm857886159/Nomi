import { type LaneFailureCode } from '../shared/agentLane/laneToolContract';
import MiniSearch from "minisearch";
import { desktopT } from "../desktopStrings";
import { getDesktopLocale, type DesktopLocale } from "../desktopLocale";
import { getPromptLibrary } from "../promptLibrary/promptLibraryStore";
import { PROMPT_SOURCES } from "../promptLibrary/promptSources";
import { listUserPrompts } from "../promptLibrary/userPromptStore";
import type { LibraryPrompt } from "../shared/contracts/promptLibrary";
import {
  LIBRARY_SEARCH_CAPABILITY,
  librarySearchInputForAlias,
  librarySearchResultSchema,
  MAX_SEARCH_LIBRARY_ITEMS,
  MAX_SEARCH_LIBRARY_SNIPPET_BYTES,
  MAX_SEARCH_LIBRARY_TOTAL_BYTES,
  type LibrarySearchInput,
  type LibrarySearchItem,
  type LibrarySearchKind,
  type LibrarySearchLanguage,
  type LibrarySearchResult,
} from "../shared/agentCapabilities/librarySearch";
import { frontmatterString, parseSkillFrontmatter } from "../skills/skillFrontmatter";
import { formatSkillLogicalLocation } from "../shared/skillKey";
import { isCreatorVisibleSkill, readSkillRecords, type SkillRecord } from "../skills/skillStore";
import type {
  RuntimeToolCall,
  RuntimeToolDecision,
} from "../shared/agentCapabilities/transportContracts";

export interface PiLibrarySearchTransportDependencies {
  readonly readPrompts?: () => Promise<readonly LibraryPrompt[]>;
  readonly readUserPrompts?: () => readonly LibraryPrompt[];
  readonly readSkills?: () => Promise<readonly SkillRecord[]>;
  readonly getLocale?: () => DesktopLocale;
}

export interface PiLibrarySearchTransportAdapter {
  tryExecute(
    call: RuntimeToolCall,
  ): Promise<(RuntimeToolDecision & ({ ok: true; result: LibrarySearchResult } | { ok: false })) | null>;
  dispose(): void;
}

const SOURCE_LICENSE_BY_ID = new Map<string, string>(
  PROMPT_SOURCES.map((source) => [source.id, source.license]),
);

function failure(code: LaneFailureCode, message: string): RuntimeToolDecision & { ok: false } {
  return { ok: false, code, message };
}

export function detectContentLanguage(text: string): LibrarySearchLanguage {
  const cjkCount = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const latinWords = (text.match(/[A-Za-z]+/g) ?? []).length;
  return cjkCount > 0 && cjkCount >= latinWords * 0.25 ? "zh-CN" : "en";
}

export function resolveSearchLanguageTrack(
  query: string,
  explicit: LibrarySearchLanguage | undefined,
  fallbackLocale: DesktopLocale,
): LibrarySearchLanguage {
  if (explicit) return explicit;
  if (/[\u4e00-\u9fff]/.test(query)) return "zh-CN";
  if (/[A-Za-z]{2,}/.test(query)) return "en";
  return fallbackLocale;
}

function truncateUtf8(value: string, maxBytes: number): { text: string; truncated: boolean } {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (Buffer.byteLength(normalized, "utf8") <= maxBytes) {
    return { text: normalized, truncated: false };
  }
  const ellipsis = "…";
  const budget = Math.max(16, maxBytes - Buffer.byteLength(ellipsis, "utf8"));
  let out = "";
  let used = 0;
  for (const ch of normalized) {
    const chBytes = Buffer.byteLength(ch, "utf8");
    if (used + chBytes > budget) break;
    out += ch;
    used += chBytes;
  }
  return { text: `${out.trimEnd()}${ellipsis}`, truncated: true };
}

const WORD_SEGMENTER = new Intl.Segmenter("zh-CN", { granularity: "word" });

function segmentWords(text: string): string[] {
  if (!text) return [];
  const tokens: string[] = [];
  for (const part of WORD_SEGMENTER.segment(text)) {
    if (part.isWordLike) tokens.push(part.segment.toLowerCase());
  }
  return tokens;
}

interface IndexedCandidate {
  readonly kind: LibrarySearchKind;
  readonly id: string;
  readonly title: string;
  readonly snippet: string;
  readonly snippetTruncated: boolean;
  readonly language: LibrarySearchLanguage;
  readonly source: string;
  readonly sourceUrl?: string;
  readonly location?: string;
  readonly license: string;
  readonly titleSearchText: string;
  readonly metaText: string;
  readonly searchText: string;
  readonly modelHintText: string;
}

interface SearchDocument {
  readonly docId: number;
  readonly titleSearchText: string;
  readonly idText: string;
  readonly metaText: string;
  readonly searchText: string;
}

function promptLicenseOf(prompt: LibraryPrompt): string {
  if (prompt.curation?.license) return prompt.curation.license;
  if (prompt.origin === "user") return "user";
  const fromSource = SOURCE_LICENSE_BY_ID.get(prompt.sourceId);
  if (fromSource) return fromSource;
  return "AGPL-3.0-only";
}

function promptTitleOf(prompt: LibraryPrompt, preferredLanguage: LibrarySearchLanguage): string {
  const curated = prompt.curation?.title[preferredLanguage]?.trim();
  if (curated) return curated;
  if (preferredLanguage === "en" && prompt.titleEn?.trim()) return prompt.titleEn.trim();
  if (prompt.title.trim()) return prompt.title.trim();
  const fallbackCurated = prompt.curation?.title[preferredLanguage === "en" ? "zh-CN" : "en"]?.trim();
  if (fallbackCurated) return fallbackCurated;
  if (prompt.titleEn?.trim()) return prompt.titleEn.trim();
  return desktopT("library.untitled", {}, preferredLanguage);
}

function promptSourceOf(prompt: LibraryPrompt, preferredLanguage: LibrarySearchLanguage): string {
  const author = prompt.curation?.source.author?.trim();
  if (author) return author;
  if (prompt.origin === "user") return desktopT("library.mine", {}, preferredLanguage);
  return prompt.source.trim() || "Nomi";
}

function indexPrompt(prompt: LibraryPrompt, preferredLanguage: LibrarySearchLanguage): IndexedCandidate | null {
  const body = prompt.prompt.trim();
  if (!body) return null;
  const localizedSummary = prompt.curation?.summary[preferredLanguage]?.trim();
  const title = promptTitleOf(prompt, preferredLanguage);
  const bodyLanguage = detectContentLanguage(body);
  const snippetSource = localizedSummary && bodyLanguage !== preferredLanguage
    ? `${localizedSummary}\n${body}`
    : body;
  const clipped = truncateUtf8(snippetSource, MAX_SEARCH_LIBRARY_SNIPPET_BYTES);
  const allTitles = [
    prompt.title,
    prompt.titleEn,
    prompt.curation?.title["zh-CN"],
    prompt.curation?.title.en,
  ]
    .filter((value): value is string => Boolean(value?.trim()))
    .join("\n");
  const allSummaries = [
    prompt.curation?.summary["zh-CN"],
    prompt.curation?.summary.en,
  ]
    .filter((value): value is string => Boolean(value?.trim()))
    .join("\n");
  const group = prompt.curation ? `${prompt.curation.group["zh-CN"]} ${prompt.curation.group.en}` : "";
  const tags = (prompt.tags ?? []).join(" ");
  const source = promptSourceOf(prompt, preferredLanguage);
  const modelHintText = `${prompt.source} ${prompt.sourceId} ${tags} ${allTitles} ${body}`.toLowerCase();
  return {
    kind: prompt.promptType,
    id: prompt.id,
    title: truncateUtf8(title, 180).text,
    snippet: clipped.text,
    snippetTruncated: clipped.truncated,
    language: detectContentLanguage(clipped.text),
    source: truncateUtf8(source, 140).text,
    ...(prompt.sourceUrl?.trim() ? { sourceUrl: prompt.sourceUrl.trim().slice(0, 500) } : {}),
    license: promptLicenseOf(prompt),
    titleSearchText: allTitles,
    metaText: `${allSummaries}\n${group}\n${tags}`,
    searchText: body,
    modelHintText,
  };
}

function skillLicenseOf(record: SkillRecord): string {
  if (record.curation?.license) return record.curation.license;
  const declared = frontmatterString(parseSkillFrontmatter(record.body), "license");
  if (declared) return declared;
  return record.origin === "user" ? "user" : "AGPL-3.0-only";
}

function indexSkill(record: SkillRecord, preferredLanguage: LibrarySearchLanguage): IndexedCandidate | null {
  if (!isCreatorVisibleSkill(record)) return null;
  const body = record.content.trim();
  if (!body) return null;
  const localizedTitle = record.curation?.title[preferredLanguage]?.trim();
  const localizedSummary = record.curation?.summary[preferredLanguage]?.trim();
  const bodyLanguage = detectContentLanguage(body);
  const title = localizedTitle || record.manifest?.label?.trim() || record.name;
  const summary = localizedSummary || record.description;
  const snippetSource = bodyLanguage === preferredLanguage ? `${summary}\n${body}` : summary;
  const clipped = truncateUtf8(snippetSource, MAX_SEARCH_LIBRARY_SNIPPET_BYTES);
  const allTitles = [
    record.name,
    record.manifest?.label,
    record.curation?.title["zh-CN"],
    record.curation?.title.en,
  ]
    .filter((value): value is string => Boolean(value?.trim()))
    .join("\n");
  const allSummaries = [
    record.description,
    record.curation?.summary["zh-CN"],
    record.curation?.summary.en,
  ]
    .filter((value): value is string => Boolean(value?.trim()))
    .join("\n");
  const source = record.curation?.source.author?.trim()
    || (record.origin === "user" ? desktopT("library.userSkill", {}, preferredLanguage) : "Nomi");
  const sourceUrl = record.curation?.source.url?.trim();
  const group = record.curation ? `${record.curation.group["zh-CN"]} ${record.curation.group.en}` : "";
  return {
    kind: "skill",
    id: record.directoryName,
    title: truncateUtf8(title, 180).text,
    snippet: clipped.text,
    snippetTruncated: clipped.truncated,
    language: detectContentLanguage(clipped.text),
    source: truncateUtf8(source, 140).text,
    ...(sourceUrl ? { sourceUrl: sourceUrl.slice(0, 500) } : {}),
    location: formatSkillLogicalLocation(record.directoryName),
    license: skillLicenseOf(record),
    titleSearchText: allTitles,
    metaText: `${allSummaries}\n${group}`,
    searchText: body,
    modelHintText: `${record.directoryName} ${allTitles} ${allSummaries} ${body}`.toLowerCase(),
  };
}

const FIELD_BOOSTS = {
  titleSearchText: 4,
  idText: 3,
  metaText: 2,
  searchText: 1,
} as const;

const SAME_LANGUAGE_SCORE_BOOST = 1.25;

function searchCandidates(
  candidates: readonly IndexedCandidate[],
  query: string,
  preferredLanguage: LibrarySearchLanguage,
): IndexedCandidate[] {
  const index = new MiniSearch<SearchDocument>({
    idField: "docId",
    fields: ["titleSearchText", "idText", "metaText", "searchText"],
    tokenize: segmentWords,
  });
  index.addAll(
    candidates.map((candidate, docId) => ({
      docId,
      titleSearchText: candidate.titleSearchText,
      idText: candidate.id,
      metaText: candidate.metaText,
      searchText: candidate.searchText,
    })),
  );
  const hits = index.search(query.trim(), {
    combineWith: "OR",
    prefix: (term) => term.length >= 2,
    boost: FIELD_BOOSTS,
    boostDocument: (docId) =>
      candidates[docId as number]?.language === preferredLanguage ? SAME_LANGUAGE_SCORE_BOOST : 1,
  });
  return hits
    .sort((left, right) =>
      right.score - left.score
      || candidates[left.id as number].id.localeCompare(candidates[right.id as number].id),
    )
    .map((hit) => candidates[hit.id as number]);
}

function emptyMessageFor(preferredLanguage: LibrarySearchLanguage, query: string): string {
  const compactQuery = truncateUtf8(query, 80).text;
  return desktopT("library.noMatches", { compactQuery }, preferredLanguage);
}

export async function executeLibrarySearch(
  input: LibrarySearchInput,
  dependencies: PiLibrarySearchTransportDependencies = {},
): Promise<LibrarySearchResult> {
  const readPrompts = dependencies.readPrompts ?? getPromptLibrary;
  const readUserPrompts = dependencies.readUserPrompts ?? listUserPrompts;
  const readSkills = dependencies.readSkills ?? readSkillRecords;
  const getLocale = dependencies.getLocale ?? getDesktopLocale;

  const preferredLanguage = resolveSearchLanguageTrack(input.query, input.language, getLocale());
  const candidates: IndexedCandidate[] = [];

  if (!input.kind || input.kind !== "skill") {
    const [publicPrompts, userPrompts] = await Promise.all([
      readPrompts(),
      Promise.resolve(readUserPrompts()),
    ]);
    for (const prompt of [...userPrompts, ...publicPrompts]) {
      if (input.kind && prompt.promptType !== input.kind) continue;
      const indexed = indexPrompt(prompt, preferredLanguage);
      if (indexed) candidates.push(indexed);
    }
  }

  if (!input.kind || input.kind === "skill") {
    const skills = await readSkills();
    for (const record of skills) {
      const indexed = indexSkill(record, preferredLanguage);
      if (indexed) candidates.push(indexed);
    }
  }

  const normalizedModel = input.model?.trim().toLowerCase();
  const modelFiltered = normalizedModel
    ? candidates.filter((candidate) => candidate.modelHintText.includes(normalizedModel))
    : candidates;

  const scored = searchCandidates(modelFiltered, input.query, preferredLanguage);

  if (scored.length === 0) {
    const emptyPayload = {
      items: [] as LibrarySearchItem[],
      totalMatches: 0,
      truncated: false,
      byteLength: 0,
      message: emptyMessageFor(preferredLanguage, input.query),
    };
    emptyPayload.byteLength = Buffer.byteLength(JSON.stringify(emptyPayload), "utf8");
    emptyPayload.byteLength = Buffer.byteLength(JSON.stringify(emptyPayload), "utf8");
    return librarySearchResultSchema.parse(emptyPayload);
  }

  const selected: LibrarySearchItem[] = [];
  let anyTruncated = scored.length > MAX_SEARCH_LIBRARY_ITEMS;

  for (const candidate of scored.slice(0, MAX_SEARCH_LIBRARY_ITEMS)) {
    if (candidate.snippetTruncated) anyTruncated = true;
    const item: LibrarySearchItem = {
      kind: candidate.kind,
      id: candidate.id,
      title: candidate.title,
      snippet: candidate.snippet,
      language: candidate.language,
      source: candidate.source,
      ...(candidate.sourceUrl ? { sourceUrl: candidate.sourceUrl } : {}),
      ...(candidate.location ? { location: candidate.location } : {}),
      license: candidate.license,
    };
    const tentative = {
      items: [...selected, item],
      totalMatches: scored.length,
      truncated: true,
      byteLength: MAX_SEARCH_LIBRARY_TOTAL_BYTES,
    };
    if (Buffer.byteLength(JSON.stringify(tentative), "utf8") > MAX_SEARCH_LIBRARY_TOTAL_BYTES) {
      anyTruncated = true;
      break;
    }
    selected.push(item);
  }

  const payload: LibrarySearchResult = {
    items: selected,
    totalMatches: scored.length,
    truncated: anyTruncated || selected.length < scored.length,
    byteLength: 0,
  };
  payload.byteLength = Buffer.byteLength(JSON.stringify(payload), "utf8");
  payload.byteLength = Buffer.byteLength(JSON.stringify(payload), "utf8");
  return librarySearchResultSchema.parse(payload);
}

export function createPiLibrarySearchTransportAdapter(
  dependencies: PiLibrarySearchTransportDependencies = {},
): PiLibrarySearchTransportAdapter {
  let disposed = false;
  return {
    async tryExecute(call) {
      if (call.toolName !== LIBRARY_SEARCH_CAPABILITY.aliases.method) return null;
      if (disposed) return failure("capability_surface_unavailable", "Library search adapter has been disposed.");
      let parsed: LibrarySearchInput | undefined;
      try {
        parsed = librarySearchInputForAlias(call.toolName, call.args);
      } catch (error) {
        return failure(
          "capability_input_invalid",
          error instanceof Error ? error.message : "Invalid search_library arguments.",
        );
      }
      if (!parsed) return null;
      try {
        const result = await executeLibrarySearch(parsed, dependencies);
        return { ok: true, result };
      } catch (error) {
        return failure(
          "tool_execution_failed",
          error instanceof Error ? error.message : "Library search failed.",
        );
      }
    },
    dispose() {
      disposed = true;
    },
  };
}
