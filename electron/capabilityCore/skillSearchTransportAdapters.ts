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

function failure(code: string, message: string): RuntimeToolDecision & { ok: false } {
  return { ok: false, code, message };
}

export function detectContentLanguage(text: string): LibrarySearchLanguage {
  const cjkCount = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const latinWords = (text.match(/[A-Za-z]+/g) ?? []).length;
  return cjkCount > 0 && cjkCount >= latinWords * 0.25 ? "zh-CN" : "en";
}

export interface SearchableLanguageFields {
  readonly localizedTitle?: string;
  readonly localizedSummary?: string;
  readonly title?: string;
  readonly summary?: string;
  readonly body: string;
}

/**
 * 提示词与技能共用的语言轨可检索判定：该语言轨存在显式双语标题/摘要，或标题、摘要、正文任一属于该语言即算可检索。
 */
export function isSearchableOnLanguageTrack(
  fields: SearchableLanguageFields,
  track: LibrarySearchLanguage,
): boolean {
  if (fields.localizedTitle?.trim() || fields.localizedSummary?.trim()) {
    return true;
  }
  for (const candidate of [fields.title, fields.summary, fields.body]) {
    const trimmed = candidate?.trim();
    if (trimmed && detectContentLanguage(trimmed) === track) {
      return true;
    }
  }
  return false;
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

function tokenizeQuery(query: string): string[] {
  const lowered = query.toLowerCase().trim();
  if (!lowered) return [];
  const rawTokens = lowered
    .split(/[\s,.;:!?/\\|()[\]{}"'`、，。；：！？]+/)
    .filter(Boolean);
  const tokens = new Set<string>();
  for (const token of rawTokens) {
    tokens.add(token);
    if (/[\u4e00-\u9fff]{2,}/.test(token) && token.length > 2) {
      for (let i = 0; i <= token.length - 2; i += 1) {
        tokens.add(token.slice(i, i + 2));
      }
    }
  }
  return [...tokens];
}

interface IndexedCandidate {
  readonly kind: LibrarySearchKind;
  readonly id: string;
  readonly title: string;
  readonly rawBody: string;
  readonly language: LibrarySearchLanguage;
  readonly source: string;
  readonly sourceUrl?: string;
  readonly license: string;
  readonly searchText: string;
  readonly modelHintText: string;
}

function promptLicenseOf(prompt: LibraryPrompt): string {
  if (prompt.curation?.license) return prompt.curation.license;
  if (prompt.origin === "user") return "user";
  const fromSource = SOURCE_LICENSE_BY_ID.get(prompt.sourceId);
  if (fromSource) return fromSource;
  return "AGPL-3.0-only";
}

function promptTitleOf(prompt: LibraryPrompt, track: LibrarySearchLanguage): string {
  const curated = prompt.curation?.title[track]?.trim();
  if (curated) return curated;
  if (track === "en" && prompt.titleEn?.trim()) return prompt.titleEn.trim();
  if (prompt.title.trim()) return prompt.title.trim();
  return track === "en" ? "Untitled prompt" : "未命名提示词";
}

function promptSourceOf(prompt: LibraryPrompt, track: LibrarySearchLanguage): string {
  const author = prompt.curation?.source.author?.trim();
  if (author) return author;
  if (prompt.origin === "user") return track === "en" ? "My Library" : "我的库";
  return prompt.source.trim() || "Nomi";
}

function indexPrompt(prompt: LibraryPrompt, track: LibrarySearchLanguage): IndexedCandidate | null {
  const body = prompt.prompt.trim();
  if (!body) return null;
  const localizedTitle = prompt.curation?.title[track]?.trim() || (track === "en" ? prompt.titleEn?.trim() : undefined);
  const localizedSummary = prompt.curation?.summary[track]?.trim();
  if (
    !isSearchableOnLanguageTrack(
      {
        localizedTitle,
        localizedSummary,
        title: prompt.title,
        body,
      },
      track,
    )
  ) {
    return null;
  }
  const title = promptTitleOf(prompt, track);
  const summary = localizedSummary ?? "";
  const bodyLanguage = detectContentLanguage(body);
  const snippetSource = summary && bodyLanguage !== track ? `${summary}\n${body}` : body;
  const group = prompt.curation ? `${prompt.curation.group["zh-CN"]} ${prompt.curation.group.en}` : "";
  const tags = (prompt.tags ?? []).join(" ");
  const source = promptSourceOf(prompt, track);
  const modelHintText = `${prompt.source} ${prompt.sourceId} ${tags} ${title} ${body}`.toLowerCase();
  return {
    kind: prompt.promptType,
    id: prompt.id,
    title: truncateUtf8(title, 180).text,
    rawBody: snippetSource,
    language: track,
    source: truncateUtf8(source, 140).text,
    ...(prompt.sourceUrl?.trim() ? { sourceUrl: prompt.sourceUrl.trim().slice(0, 500) } : {}),
    license: promptLicenseOf(prompt),
    searchText: `${title}\n${summary}\n${group}\n${tags}\n${prompt.id}\n${body}`.toLowerCase(),
    modelHintText,
  };
}

function skillLicenseOf(record: SkillRecord): string {
  if (record.curation?.license) return record.curation.license;
  const declared = frontmatterString(parseSkillFrontmatter(record.body), "license");
  if (declared) return declared;
  return record.origin === "user" ? "user" : "AGPL-3.0-only";
}

function indexSkill(record: SkillRecord, track: LibrarySearchLanguage): IndexedCandidate | null {
  if (!isCreatorVisibleSkill(record)) return null;
  const body = record.content.trim();
  if (!body) return null;
  const localizedTitle = record.curation?.title[track]?.trim();
  const localizedSummary = record.curation?.summary[track]?.trim();
  if (
    !isSearchableOnLanguageTrack(
      {
        localizedTitle,
        localizedSummary,
        title: record.manifest?.label,
        summary: record.description,
        body,
      },
      track,
    )
  ) {
    return null;
  }
  const bodyLanguage = detectContentLanguage(body);
  const title = localizedTitle || record.manifest?.label?.trim() || record.name;
  const summary = localizedSummary || record.description;
  const snippetSource = bodyLanguage === track ? `${summary}\n${body}` : summary;
  const source = record.curation?.source.author?.trim()
    || (record.origin === "user" ? (track === "en" ? "User Skill" : "用户技能") : "Nomi");
  const sourceUrl = record.curation?.source.url?.trim();
  const group = record.curation ? `${record.curation.group["zh-CN"]} ${record.curation.group.en}` : "";
  return {
    kind: "skill",
    id: record.directoryName,
    title: truncateUtf8(title, 180).text,
    rawBody: snippetSource,
    language: track,
    source: truncateUtf8(source, 140).text,
    ...(sourceUrl ? { sourceUrl: sourceUrl.slice(0, 500) } : {}),
    license: skillLicenseOf(record),
    searchText: `${title}\n${summary}\n${group}\n${record.directoryName}\n${record.name}\n${snippetSource}`.toLowerCase(),
    modelHintText: `${record.directoryName} ${title} ${summary} ${body}`.toLowerCase(),
  };
}

function scoreCandidate(candidate: IndexedCandidate, fullQuery: string, tokens: readonly string[]): number {
  let score = 0;
  const titleLower = candidate.title.toLowerCase();
  const idLower = candidate.id.toLowerCase();
  if (titleLower.includes(fullQuery)) score += 12;
  if (idLower.includes(fullQuery)) score += 10;
  if (candidate.searchText.includes(fullQuery)) score += 8;
  for (const token of tokens) {
    if (titleLower.includes(token)) score += 5;
    else if (idLower.includes(token)) score += 4;
    else if (candidate.searchText.includes(token)) score += 2;
  }
  return score;
}

function emptyMessageFor(track: LibrarySearchLanguage, query: string): string {
  const compactQuery = truncateUtf8(query, 80).text;
  return track === "en"
    ? `No matching prompts or skills found in the English library track for "${compactQuery}".`
    : `未在中文库中找到与「${compactQuery}」匹配的提示词或技能。`;
}

export async function executeLibrarySearch(
  input: LibrarySearchInput,
  dependencies: PiLibrarySearchTransportDependencies = {},
): Promise<LibrarySearchResult> {
  const readPrompts = dependencies.readPrompts ?? getPromptLibrary;
  const readUserPrompts = dependencies.readUserPrompts ?? listUserPrompts;
  const readSkills = dependencies.readSkills ?? readSkillRecords;
  const getLocale = dependencies.getLocale ?? getDesktopLocale;

  const track = resolveSearchLanguageTrack(input.query, input.language, getLocale());
  const candidates: IndexedCandidate[] = [];

  if (!input.kind || input.kind !== "skill") {
    const [publicPrompts, userPrompts] = await Promise.all([
      readPrompts(),
      Promise.resolve(readUserPrompts()),
    ]);
    for (const prompt of [...userPrompts, ...publicPrompts]) {
      if (input.kind && prompt.promptType !== input.kind) continue;
      const indexed = indexPrompt(prompt, track);
      if (indexed) candidates.push(indexed);
    }
  }

  if (!input.kind || input.kind === "skill") {
    const skills = await readSkills();
    for (const record of skills) {
      const indexed = indexSkill(record, track);
      if (indexed) candidates.push(indexed);
    }
  }

  const normalizedModel = input.model?.trim().toLowerCase();
  const modelFiltered = normalizedModel
    ? candidates.filter((candidate) => candidate.modelHintText.includes(normalizedModel))
    : candidates;

  const loweredQuery = input.query.trim().toLowerCase();
  const tokens = tokenizeQuery(input.query);
  const scored = modelFiltered
    .map((candidate) => ({ candidate, score: scoreCandidate(candidate, loweredQuery, tokens) }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score || left.candidate.id.localeCompare(right.candidate.id));

  if (scored.length === 0) {
    const emptyPayload = {
      items: [] as LibrarySearchItem[],
      totalMatches: 0,
      truncated: false,
      byteLength: 0,
      message: emptyMessageFor(track, input.query),
    };
    emptyPayload.byteLength = Buffer.byteLength(JSON.stringify(emptyPayload), "utf8");
    emptyPayload.byteLength = Buffer.byteLength(JSON.stringify(emptyPayload), "utf8");
    return librarySearchResultSchema.parse(emptyPayload);
  }

  const selected: LibrarySearchItem[] = [];
  let anyTruncated = scored.length > MAX_SEARCH_LIBRARY_ITEMS;

  for (const { candidate } of scored.slice(0, MAX_SEARCH_LIBRARY_ITEMS)) {
    const clipped = truncateUtf8(candidate.rawBody, MAX_SEARCH_LIBRARY_SNIPPET_BYTES);
    if (clipped.truncated) anyTruncated = true;
    const item: LibrarySearchItem = {
      kind: candidate.kind,
      id: candidate.id,
      title: candidate.title,
      snippet: clipped.text,
      language: candidate.language,
      source: candidate.source,
      ...(candidate.sourceUrl ? { sourceUrl: candidate.sourceUrl } : {}),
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
      if (disposed) return failure("library_search_disposed", "Library search adapter has been disposed.");
      let parsed: LibrarySearchInput | undefined;
      try {
        parsed = librarySearchInputForAlias(call.toolName, call.args);
      } catch (error) {
        return failure(
          "library_search_invalid_input",
          error instanceof Error ? error.message : "Invalid search_library arguments.",
        );
      }
      if (!parsed) return null;
      try {
        const result = await executeLibrarySearch(parsed, dependencies);
        return { ok: true, result };
      } catch (error) {
        return failure(
          "library_search_failed",
          error instanceof Error ? error.message : "Library search failed.",
        );
      }
    },
    dispose() {
      disposed = true;
    },
  };
}
