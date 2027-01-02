// 技能目录（catalog）的唯一 owner：**发现与解析交给 `pi-coding-agent@1.7.0`，Nomi 只做投影与策略。**
//
// ── pi 给的（1.7.0）──
//   `loadSkillsFromDir({ dir, source })`：递归遍历、`SKILL.md` 或根目录下带 frontmatter 的 `.md`、
//   认 `.gitignore`/`.ignore`/`.fdignore`、原生 `stripBom`（UTF-8 BOM 已由 pi 自己剥除，删除 0.85.1 的
//   `BomTolerantExecutionEnv` 补丁）、`ResourceDiagnostic` 只 warning 不失败（description 缺失才不加载）。
//   `stripFrontmatter`：同源去除 YAML 头得到 `content`。
//   `formatSkillsForPrompt`：标准 `<available_skills>` XML 渲染。
//
// ── 冷启动模块图纪律（`lane-open-graph.test.mts`）──
//   本模块在打开项目阶段静态装入（`phase: "open"`），故顶层只做 `import type`；真正的运行时函数在
//   `discoverSkillRecords` / `loadPiSkillFormatter` 调用时按需动态 `import('@earendil-works/pi-coding-agent')`。
import { lstat, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';

import type {
  Skill as PiCodingAgentSkill,
  formatSkillsForPrompt,
  loadSkillsFromDir,
  stripFrontmatter,
} from '@earendil-works/pi-coding-agent';

import { getDesktopLocale, type DesktopLocale } from '../desktopLocale.js';
import type { LaneSkillIndexEntry } from '../shared/agentLane/laneContracts.js';
import { BoundedCache } from '../shared/boundedCache.js';
import { readSkillCuration, resolveSkillIndexTier } from '../shared/skillCuration.js';
import { assertSkillLogicalLocation, formatSkillLogicalLocation } from '../shared/skillKey.js';
import { frontmatterString, parseSkillFrontmatter } from '../skills/skillFrontmatter.js';
import { migrateLegacySkillManifest } from '../skills/skillManifestMigration.js';
import { readSkillManifest } from '../skills/skillManifestSchema.js';
import { computeSkillContentHash, readSkillPackageFiles, SKILL_PACKAGE_VERSION } from '../skills/skillPackage.js';
import {
  getSkillDiscoveryRoots,
  type SkillDiscoveryDiagnostic,
  type SkillDiscoveryResult,
  type SkillDiscoveryRoot,
  type SkillRecord,
} from '../skills/skillStore.js';
import { LANE_CODING_TOOL_NAMES } from './laneCodingTools.mjs';
import type { LaneCodingUnlockReason } from './laneToolGroups.mjs';

/** 技能包里被认作「可执行区」的目录名。与 `skillPackage.ts` 同一份语义。 */
const SKILL_EXECUTABLE_DIR_NAMES: ReadonlySet<string> = new Set(['scripts', 'bin', 'hooks']);

export function laneSkillRequiresCodingTools(input: {
  readonly childDirectoryNames?: readonly string[]
  readonly frontmatterValues?: Readonly<Record<string, unknown>>
}): boolean {
  for (const name of input.childDirectoryNames ?? []) {
    if (SKILL_EXECUTABLE_DIR_NAMES.has(name.trim().toLowerCase())) return true;
  }
  const declared = input.frontmatterValues?.['tools'];
  const declaredList = typeof declared === 'string'
    ? declared.split(',')
    : Array.isArray(declared) ? declared : [];
  return declaredList.some((value) => {
    const normalized = String(value).trim().toLowerCase();
    return normalized === 'coding' || (LANE_CODING_TOOL_NAMES as readonly string[]).includes(normalized);
  });
}

/** 根目录下直接的 `<stem>.md` 也是技能（pi 的规则）。它的包就是那一个文件，句柄是文件名去掉 `.md`。 */
export function isLooseSkillFile(filePath: string): boolean {
  return path.basename(filePath) !== 'SKILL.md';
}

function skillHandle(filePath: string): string {
  return isLooseSkillFile(filePath)
    ? path.basename(filePath).replace(/\.md$/i, '')
    : path.basename(path.dirname(filePath));
}

async function isSymbolicLink(target: string): Promise<boolean> {
  return (await lstat(target)).isSymbolicLink();
}

async function migrateLegacyManifests(root: SkillDiscoveryRoot, diagnostics: SkillDiscoveryDiagnostic[]): Promise<void> {
  if (root.origin !== 'user') return;
  let entries: import('node:fs').Dirent[];
  try { entries = await readdir(root.path, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const skillDir = path.join(root.path, entry.name);
    const migration = migrateLegacySkillManifest(skillDir);
    if (migration.message) {
      diagnostics.push({ type: migration.migrated ? 'warning' : 'error', code: 'legacy_manifest', message: migration.message, path: skillDir });
    }
  }
}

type SkillDiscoverySlot = {
  queued?: Promise<SkillDiscoveryResult>;
  current?: { fingerprint: string; result: Promise<SkillDiscoveryResult> };
};

// 仍只记最后一组有序根。切根淘汰的是槽位，旧请求收尾时只能写它自己的槽。
const skillDiscoveries = new BoundedCache<string, SkillDiscoverySlot>({ maxEntries: 1 });

const MAX_FINGERPRINT_DEPTH = 8;

async function lstatSignature(target: string): Promise<string> {
  try {
    const st = await lstat(target, { bigint: true });
    return `${st.ino}:${st.mode}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    return code ? `ERR:${code}` : 'ERR';
  }
}

async function walkRootFingerprint(dir: string, out: string[], depth: number): Promise<void> {
  const sig = await lstatSignature(dir);
  out.push(`${dir}=${sig}`);
  if (sig.startsWith('ERR:') || depth > MAX_FINGERPRINT_DEPTH) return;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    out.push(`${dir}:READERR:${code ?? 'ERR'}`);
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  await Promise.all(entries.map(async (entry) => {
    if (entry.name === '.git' || entry.name === 'node_modules') return;
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      await walkRootFingerprint(entryPath, out, depth + 1);
    } else {
      out.push(`${entryPath}=${await lstatSignature(entryPath)}`);
    }
  }));
}

async function computeRootsFingerprint(roots: readonly SkillDiscoveryRoot[]): Promise<string> {
  const lines: string[] = [];
  for (const root of roots) {
    await walkRootFingerprint(root.path, lines, 0);
  }
  lines.sort();
  return lines.join('\n');
}

interface PiSkillRuntime {
  loadSkillsFromDir: typeof loadSkillsFromDir;
  stripFrontmatter: typeof stripFrontmatter;
  formatSkillsForPrompt: typeof formatSkillsForPrompt;
}

let cachedPiSkillRuntime: Promise<PiSkillRuntime> | undefined;
function loadPiSkillRuntime(): Promise<PiSkillRuntime> {
  // 解析到包内 `./core/skills.js` 与 `./utils/frontmatter.js`，避免触发 `pi-coding-agent/dist/index.js` 整包 CLI 入口（约 1500 个模块）。
  const base = import.meta.resolve('@earendil-works/pi-coding-agent');
  const skillsModuleUrl = new URL('./core/skills.js', base).href;
  const frontmatterModuleUrl = new URL('./utils/frontmatter.js', base).href;
  return (cachedPiSkillRuntime ??= Promise.all([
    import(skillsModuleUrl) as Promise<{ loadSkillsFromDir: typeof loadSkillsFromDir; formatSkillsForPrompt: typeof formatSkillsForPrompt }>,
    import(frontmatterModuleUrl) as Promise<{ stripFrontmatter: typeof stripFrontmatter }>,
  ]).then(([skills, frontmatter]) => ({
    loadSkillsFromDir: skills.loadSkillsFromDir,
    formatSkillsForPrompt: skills.formatSkillsForPrompt,
    stripFrontmatter: frontmatter.stripFrontmatter,
  })).catch((error) => {
    cachedPiSkillRuntime = undefined;
    throw error;
  }));
}

export async function discoverSkillRecords(roots: readonly SkillDiscoveryRoot[]): Promise<SkillDiscoveryResult> {
  const normalizedRoots = roots
    .filter((root) => typeof root?.path === 'string' && path.isAbsolute(root.path))
    .map((root) => ({ path: path.resolve(root.path), origin: root.origin === 'user' ? 'user' as const : 'builtin' as const }));
  if (!normalizedRoots.length) return { records: [], diagnostics: [] };
  const cacheKey = normalizedRoots.map((root) => `${root.origin}:${root.path}`).join('\u0000');
  let slot = skillDiscoveries.get(cacheKey);
  if (!slot) {
    slot = {};
    skillDiscoveries.set(cacheKey, slot);
  }
  // 只把开始读盘前同批到达的请求合在一起。扫描开始后来的读者要自己核指纹，
  // 否则外部编辑器在扫描途中写的文件会被旧请求吞掉。
  slot.queued ??= setImmediate().then(() => {
    slot.queued = undefined;
    return readSkillVersion(normalizedRoots, slot);
  });
  const { records, diagnostics } = await slot.queued;
  return { records: [...records], diagnostics: [...diagnostics] };
}

async function readSkillVersion(roots: readonly SkillDiscoveryRoot[], slot: SkillDiscoverySlot): Promise<SkillDiscoveryResult> {
  const fingerprint = await computeRootsFingerprint(roots);
  if (slot.current?.fingerprint === fingerprint) return slot.current.result;

  // 指纹和读这版内容的 Promise 一起入槽，完成得晚的请求不能倒写新版本。
  const request = read();
  slot.current = { fingerprint, result: request };
  void request.catch(release);
  return request;

  function release(): void {
    if (slot.current?.result === request) slot.current = undefined;
  }

  async function read(): Promise<SkillDiscoveryResult> {
    // 旧包迁移会改盘。只迁一次，补读时也带上这一次的迁移通知。
    const migrations: SkillDiscoveryDiagnostic[] = [];
    for (const root of roots) await migrateLegacyManifests(root, migrations);
    const result = await collectSkillRecords(roots, [...migrations]);
    if (fingerprint !== await computeRootsFingerprint(roots)) {
      release();
      // 导入、删除或外部编辑可能跨过本轮扫描。只补读一次，不缓存未经确认的结果。
      return collectSkillRecords(roots, migrations);
    }
    if (result.diagnostics.some((d) => d.code === 'read_failed')) release();
    return result;
  }
}

async function collectSkillRecords(
  normalizedRoots: readonly SkillDiscoveryRoot[],
  diagnostics: SkillDiscoveryDiagnostic[],
): Promise<SkillDiscoveryResult> {
  const records: SkillRecord[] = [];
  const pi = await loadPiSkillRuntime();
  const discovered: Array<{ skill: PiCodingAgentSkill; source: SkillDiscoveryRoot }> = [];
  for (const root of normalizedRoots) {
    try {
      if ((await lstat(root.path)).isSymbolicLink()) {
        diagnostics.push({ type: 'warning', code: 'symlink', message: 'Skill discovery root must not be a symbolic link', path: root.path });
        continue;
      }
    } catch {
      continue;
    }
    const loaded = pi.loadSkillsFromDir({ dir: root.path, source: root.origin });
    for (const diagnostic of loaded.diagnostics) {
      const code = diagnostic.type === 'collision'
        ? 'shadowed'
        : /permission denied|EACCES|ENOENT|EISDIR|failed to read/i.test(diagnostic.message)
          ? 'read_failed'
          : 'invalid_metadata';
      diagnostics.push({
        type: 'warning',
        code,
        message: diagnostic.message,
        path: diagnostic.path,
      });
    }
    for (const skill of loaded.skills) {
      discovered.push({ skill, source: root });
    }
  }

  const seen = new Map<string, string>();
  for (const { skill, source } of discovered) {
    const record = await projectSkill(skill, source, pi.stripFrontmatter, diagnostics);
    if (!record) continue;
    const key = record.directoryName.normalize('NFC').toLowerCase();
    const winner = seen.get(key);
    if (winner) {
      diagnostics.push({ type: 'warning', code: 'shadowed', message: `Skill "${record.directoryName}" is shadowed by ${winner}`, path: record.filePath });
      continue;
    }
    seen.set(key, record.filePath);
    records.push(record);
  }
  return { records, diagnostics };
}

async function projectSkill(
  skill: PiCodingAgentSkill,
  source: SkillDiscoveryRoot,
  strip: typeof stripFrontmatter,
  diagnostics: SkillDiscoveryDiagnostic[],
): Promise<SkillRecord | null> {
  const filePath = path.resolve(skill.filePath);
  const packageDir = path.dirname(filePath);
  const loose = isLooseSkillFile(filePath);
  const skip = (code: string, message: string): null => {
    diagnostics.push({ type: 'warning', code, message, path: filePath });
    return null;
  };

  try {
    if (await isSymbolicLink(filePath) || (!loose && await isSymbolicLink(packageDir))) {
      return skip('symlink', 'Installed Skill package roots and SKILL.md must not be symbolic links');
    }
    if (path.dirname(await realpath(filePath)) !== await realpath(packageDir)) {
      return skip('escaped', 'Installed Skill path escaped its package');
    }
  } catch (cause) {
    return skip('read_failed', (cause as Error).message);
  }

  let files: Record<string, string>;
  try {
    files = readSkillPackageFiles({ filePath, packageDir });
  } catch (cause) {
    return skip('read_failed', `Skill package could not be read, skipped: ${(cause as Error).message}`);
  }
  const body = (files['SKILL.md'] ?? '').trim();
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(body)) {
    return skip('corrupt', 'Skill package SKILL.md contains control characters, skipped as corrupt');
  }

  const front = parseSkillFrontmatter(body);
  const { manifest, error } = readSkillManifest(front);
  const directoryName = skillHandle(filePath);
  const declaredName = frontmatterString(front, 'name');
  if (!loose && declaredName && declaredName !== directoryName) {
    diagnostics.push({
      type: 'warning',
      code: 'invalid_metadata',
      message: `name "${declaredName}" does not match parent directory "${directoryName}"`,
      path: filePath,
    });
  }
  let childDirectoryNames: string[] = [];
  if (!loose) {
    const children = await readdir(packageDir, { withFileTypes: true });
    childDirectoryNames = children.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink()).map((entry) => entry.name);
  }
  return {
    curation: front.error ? undefined : readSkillCuration(front.values),
    name: loose && !frontmatterString(front, 'name') ? directoryName : skill.name,
    directoryName,
    filePath,
    packageDir,
    description: skill.description,
    content: strip(body).trim(),
    body,
    manifest,
    manifestError: error,
    disableModelInvocation: skill.disableModelInvocation === true,
    origin: source.origin,
    audience: source.origin === 'user' ? 'internal' : (manifest?.audience ?? 'internal'),
    packageVersion: SKILL_PACKAGE_VERSION,
    contentHash: computeSkillContentHash(files),
    requiresCodingTools: laneSkillRequiresCodingTools({ childDirectoryNames, frontmatterValues: front.values }),
  };
}

export async function readSkillRecords(): Promise<SkillRecord[]> {
  return (await discoverSkillRecords(getSkillDiscoveryRoots())).records;
}

export type PiSkill = PiCodingAgentSkill;

export interface PiSkillFormatter {
  formatSkillsForPrompt: typeof formatSkillsForPrompt;
}

export async function loadPiSkillFormatter(): Promise<PiSkillFormatter> {
  return loadPiSkillRuntime();
}

export function toPiSkills(entries: readonly LaneSkillIndexEntry[]): PiSkill[] {
  return entries.map((entry) => {
    const location = assertSkillLogicalLocation(entry.location);
    return {
      name: entry.name,
      description: entry.description,
      filePath: location,
      baseDir: location,
      sourceInfo: { path: location, source: entry.origin, scope: 'user', origin: entry.packageOrigin ?? 'package' },
      disableModelInvocation: entry.disableModelInvocation,
    };
  });
}

export function renderLaneSkillSection(formatter: PiSkillFormatter, entries: readonly LaneSkillIndexEntry[]): string {
  if (entries.length === 0) return '';
  return formatter.formatSkillsForPrompt(toPiSkills(entries), 'read').trim();
}

export function laneSkillUnlockReason(
  entries: readonly LaneSkillIndexEntry[],
  referencedSkillNames: readonly string[],
): LaneCodingUnlockReason | null {
  if (referencedSkillNames.length === 0) return null;
  const referenced = new Set(referencedSkillNames.map((name) => name.trim().toLowerCase()));
  const hit = entries.some((entry) => referenced.has(entry.name.trim().toLowerCase()) && entry.requiresCodingTools);
  return hit ? 'skill-requires-scripts' : null;
}

export function resolveSkillIndexDescription(
  record: Pick<SkillRecord, 'description' | 'curation'>,
  locale: DesktopLocale = getDesktopLocale(),
): string {
  const localized = record.curation?.summary?.[locale]?.trim();
  return localized && localized.length > 0 ? localized : record.description;
}

/** @internal 只给测试用 */
export function toLaneSkillIndexEntry(record: SkillRecord): LaneSkillIndexEntry {
  return toLaneSkillIndexEntryForLocale(record, getDesktopLocale());
}

function toLaneSkillIndexEntryForLocale(
  record: SkillRecord,
  locale: DesktopLocale,
): LaneSkillIndexEntry {
  return {
    name: record.name,
    description: resolveSkillIndexDescription(record, locale),
    location: formatSkillLogicalLocation(record.directoryName),
    origin: record.origin,
    packageOrigin: isLooseSkillFile(record.filePath) ? 'top-level' : 'package',
    disableModelInvocation: record.disableModelInvocation === true,
    requiresCodingTools: record.requiresCodingTools,
  };
}

export interface LaneSkillIndex {
  readonly entries: readonly LaneSkillIndexEntry[];
  readonly trustedSkillRoots: readonly string[];
  readonly skillLocations: Readonly<Record<string, string>>;
  readonly promptSection: string;
}

export interface LaneSkillIndexSource {
  current(): LaneSkillIndex;
  refresh(): Promise<LaneSkillIndex>;
}

const EMPTY_INDEX: LaneSkillIndex = Object.freeze({
  entries: Object.freeze([]) as readonly LaneSkillIndexEntry[],
  trustedSkillRoots: Object.freeze([]) as readonly string[],
  skillLocations: Object.freeze({}),
  promptSection: '',
});

function fingerprint(records: readonly SkillRecord[], locale: DesktopLocale): string {
  return `${locale}\u0002` + records
    .map((record) => [record.directoryName, record.filePath, record.name, resolveSkillIndexDescription(record, locale),
      record.disableModelInvocation === true ? '1' : '0', record.requiresCodingTools ? '1' : '0',
      resolveSkillIndexTier(record), record.contentHash].join('\u0000'))
    .join('\u0001');
}

export type LaneSkillRecordSource = () => readonly SkillRecord[] | Promise<readonly SkillRecord[]>;

export function createLaneSkillIndexSource(
  read: LaneSkillRecordSource,
  deps: { loadFormatter?: () => Promise<PiSkillFormatter>; getLocale?: () => DesktopLocale } = {},
): LaneSkillIndexSource {
  const loadFormatter = deps.loadFormatter ?? loadPiSkillFormatter;
  const readLocale = deps.getLocale ?? getDesktopLocale;
  let index: LaneSkillIndex = EMPTY_INDEX;
  let seen: string | undefined;
  let formatter: Promise<PiSkillFormatter> | undefined;
  return {
    current: () => index,
    refresh: async () => {
      const records = await read();
      const locale = readLocale();
      const next = fingerprint(records, locale);
      if (seen === next) return index;
      const entries = records.map((record) => toLaneSkillIndexEntryForLocale(record, locale));
      const trustedSkillRoots = [...new Set(records.map((record) => record.packageDir))];
      const skillLocations = Object.freeze(Object.fromEntries(records.map((record) => [record.directoryName, record.filePath])));
      const promptEntries = entries.filter((_, i) => resolveSkillIndexTier(records[i]) !== 'search-only');
      const promptSection = promptEntries.length > 0 ? renderLaneSkillSection(await (formatter ??= loadFormatter()), promptEntries) : '';
      index = Object.freeze({ entries, trustedSkillRoots, skillLocations, promptSection });
      seen = next;
      return index;
    },
  };
}
