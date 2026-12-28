import { createHash, randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import type { LaneEntry } from '../shared/agentLane/laneSnapshotTypes.js';
import { assertProjectAgentBinding } from '../shared/projectBinding.js';
import { legacyMigrationCountsSchema, type LegacyMigrationOptions, type LegacyMigrationCounts } from '../shared/agentLane/laneLegacyMigrationContract.js';
import type { DesktopLocale } from '../desktopLocale.js';
import { stableProjectAgentJson } from '../shared/legacyAgentJson.js';
import { LANE_LEGACY_NOTE, LANE_LEGACY_COMPLETE_NOTE } from '../shared/agentLane/laneLegacyNote.js';
import { projectLaneSnapshot } from '../shared/agentLane/laneProjection.js';
import { protectLegacyArchive } from './laneFileSystem.mjs';
import { createLegacyFileAccess, withLegacyMigrationLock } from './laneLegacyFiles.js';
import { parseLegacySource, type LegacySourceKind } from './laneLegacySources.js';
import { planLegacyImport, type LegacyAppendOperation, type LegacyConversationPlan } from './laneLegacyImportPlan.mjs';
import { listLaneSessions } from './laneSession.mjs';
import { readLaneWorkspaceSelection, writeLaneWorkspaceSelection } from './laneWorkspaceSelection.js';
import { openLegacyImportLane } from './laneLegacyImportLane.mjs';

const manifestSchema = z.object({ version: z.literal(1), parserVersion: z.literal(1),
  transactionId: z.string().uuid(), phase: z.enum(['prepared', 'verified', 'completed']),
  locale: z.custom<DesktopLocale>(value => value === 'en' || value === 'zh-CN'), binding: z.unknown(),
  sources: z.array(z.object({ id: z.string(), hash: z.string().regex(/^[a-f0-9]{64}$/).nullable() }).passthrough()),
  targets: z.array(z.object({ sourceId: z.string(), key: z.string(), laneName: z.string().regex(/^legacy-[a-f0-9]{32}$/),
    sessionId: z.string().uuid(), parts: z.number().int().nonnegative(), sourceItems: z.number().int().nonnegative() }).passthrough()),
  counts: legacyMigrationCountsSchema,
}).passthrough();
type Manifest = z.infer<typeof manifestSchema>;

const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
function fail(): never { throw new Error('legacy-migration-evidence-mismatch'); }
function same(left: unknown, right: unknown): boolean { return stableProjectAgentJson(left) === stableProjectAgentJson(right); }

interface SourcePath { id: LegacySourceKind; kind: LegacySourceKind; file: string; archive: string }
function sourcePaths(options: LegacyMigrationOptions): SourcePath[] {
  const nomi = join(resolve(options.projectDir), '.nomi');
  return [
    { id: 'agent-chat-v2', kind: 'agent-chat-v2', file: join(nomi, 'agent-session.json'), archive: 'agent-chat-v2.json' },
  ];
}
function targetShape(plan: LegacyConversationPlan, sourceHash: string) {
  return { sourceId: plan.sourceKind, key: plan.key,
    laneName: `legacy-${hash(JSON.stringify([plan.sourceKind, plan.key, sourceHash])).slice(0, 32)}`,
    parts: plan.expectedParts, sourceItems: plan.sourceItems };
}
function entryShape(entry: LaneEntry | LegacyAppendOperation): unknown {
  if (entry.type === 'message') return { type: 'message', message: entry.message };
  if (entry.type === 'custom') return { type: 'custom', customType: entry.customType, data: entry.data };
  return { type: entry.type };
}
function importOperations(manifest: Manifest, target: Manifest['targets'][number], plan: LegacyConversationPlan): LegacyAppendOperation[] {
  const sourceHash = manifest.sources.find(source => source.id === target.sourceId)!.hash!;
  return [{ sourceIndex: -1, type: 'custom', customType: LANE_LEGACY_NOTE,
    data: { version: 1, transactionId: manifest.transactionId, sourceHash, sourceKind: plan.sourceKind,
      conversationKey: plan.key, facts: plan.facts } }, ...plan.operations,
  { sourceIndex: -1, type: 'custom', customType: LANE_LEGACY_COMPLETE_NOTE,
    data: { transactionId: manifest.transactionId, parts: target.parts } }];
}
function assertPrefix(entries: LaneEntry[], operations: LegacyAppendOperation[]): void {
  if (entries.length > operations.length) fail();
  for (let index = 0; index < entries.length; index++) {
    if (!same(entryShape(entries[index]!), entryShape(operations[index]!))) fail();
  }
}

const admissions = new Map<string, Promise<void>>();
export async function migrateLaneLegacy(options: LegacyMigrationOptions): Promise<LegacyMigrationCounts> {
  assertProjectAgentBinding(options.binding);
  const projectDir = resolve(options.projectDir);
  const before = admissions.get(projectDir) ?? Promise.resolve();
  const operation = before.then(() => migrate(options));
  const finished = operation.then(() => undefined, () => undefined);
  admissions.set(projectDir, finished);
  try { return await operation; }
  finally { if (admissions.get(projectDir) === finished) admissions.delete(projectDir); }
}

const NO_LEGACY_COUNTS: LegacyMigrationCounts = Object.freeze({
  projects: 0, sourceFiles: 0, conversations: 0, sourceItems: 0, parts: 0, archivedOnlyConversations: 0 });

function settledWithoutLock(access: ReturnType<typeof createLegacyFileAccess>, file: string, specs: SourcePath[],
  options: LegacyMigrationOptions): LegacyMigrationCounts | undefined {
  try {
    const manifestBytes = access.read(file)?.bytes;
    if (manifestBytes) {
      const manifest = manifestSchema.parse(JSON.parse(manifestBytes.toString()));
      return manifest.phase === 'completed' && same(manifest.binding, options.binding) ? manifest.counts : undefined;
    }
    return specs.some(spec => access.read(spec.file)) ? undefined : NO_LEGACY_COUNTS;
  } catch { return undefined; }
}

function indexManifestSources(manifestSources: Manifest['sources'], specs: readonly SourcePath[]): Map<string, Manifest['sources'][number]> {
  const knownIds = new Set<string>(specs.map(spec => spec.id));
  const byId = new Map<string, Manifest['sources'][number]>();
  for (const source of manifestSources) {
    if (byId.has(source.id)) fail();
    if (!knownIds.has(source.id) && source.hash !== null) fail();
    byId.set(source.id, source);
  }
  if (specs.some(spec => !byId.has(spec.id))) fail();
  return byId;
}

const targetFields = ({ sourceId, key, laneName, parts, sourceItems }: Manifest['targets'][number]) =>
  ({ sourceId, key, laneName, parts, sourceItems });

async function migrate(options: LegacyMigrationOptions): Promise<LegacyMigrationCounts> {
  const access = createLegacyFileAccess([options.projectDir, options.userDataDir], protectLegacyArchive);
  const projectDir = resolve(options.projectDir); const nomi = join(projectDir, '.nomi');
  const file = join(nomi, 'lane-legacy-migration.json'); const specs = sourcePaths(options);
  const settled = settledWithoutLock(createLegacyFileAccess([options.projectDir, options.userDataDir], protectLegacyArchive), file, specs, options);
  if (settled) return settled;
  return withLegacyMigrationLock(access, projectDir, async () => {
    let manifestBytes = access.read(file)?.bytes;
    let manifest: Manifest | undefined;
    if (manifestBytes) {
      manifest = manifestSchema.parse(JSON.parse(manifestBytes.toString()));
      if (!same(manifest.binding, options.binding)) fail();
      if (manifest.phase === 'completed') return manifest.counts;
    }
    const manifestById = manifest ? indexManifestSources(manifest.sources, specs) : undefined;
    const transactionId = manifest?.transactionId ?? randomUUID();
    const directory = join(nomi, 'legacy-archive', transactionId);
    const loaded = specs.map((spec) => {
      const live = access.read(spec.file)?.bytes;
      const expected = manifestById?.get(spec.id)?.hash;
      const archived = manifest ? access.read(join(directory, spec.archive))?.bytes : undefined;
      if (manifest) {
        if (live !== undefined && hash(live) !== expected) fail();
        if (archived !== undefined && hash(archived) !== expected) fail();
        if (expected !== null && live === undefined && archived === undefined) fail();
      }
      return { spec, bytes: archived ?? live };
    });
    const parsed = loaded.flatMap(({ spec, bytes }) => bytes !== undefined ? [parseLegacySource(spec.kind, bytes)] : []);
    const plan = planLegacyImport(parsed, options.binding, options.labels(manifest?.locale ?? options.locale));
    const sources = loaded.map(({ spec, bytes }) => ({ id: spec.id, hash: bytes === undefined ? null : hash(bytes) }));
    const counts: LegacyMigrationCounts = { projects: sources.some(source => source.hash !== null) ? 1 : 0,
      sourceFiles: sources.filter(source => source.hash !== null).length,
      conversations: plan.conversations.length, sourceItems: parsed.reduce((sum, source) => sum
        + source.conversations.reduce((count, conversation) => count + conversation.items.length, 0), 0),
      parts: plan.conversations.reduce((sum, conversation) => sum + conversation.expectedParts, 0),
      archivedOnlyConversations: plan.archivedOnly.length + plan.suppressed.length };
    const targets = plan.conversations.map(conversation => targetShape(conversation,
      sources.find(source => source.id === conversation.sourceKind)!.hash!));
    if (manifest) {
      const knownManifestSources = sources.map(source => {
        const recorded = manifestById!.get(source.id)!;
        return { id: recorded.id, hash: recorded.hash };
      });
      if (!same(knownManifestSources, sources) || !same(manifest.counts, counts)
        || !same(manifest.targets.map(targetFields), targets)) fail();
    } else {
      if (!counts.sourceFiles) return counts;
      if (process.platform === 'win32') {
        await protectLegacyArchive(join(nomi, 'legacy-archive'), 'directory');
        access.check();
      }
      manifest = { version: 1, parserVersion: 1, transactionId, phase: 'prepared', locale: options.locale,
        binding: options.binding, sources, counts, targets: targets.map(target => ({ ...target, sessionId: randomUUID() })) };
      manifestBytes = access.writeManifest(file, manifest, undefined);
    }
    await options.checkpoint?.('prepared'); access.check();
    for (const { spec, bytes } of loaded) if (bytes !== undefined) {
      await access.archive(join(directory, spec.archive), bytes);
      await options.checkpoint?.('archived'); access.check();
    }
    for (const [index, target] of manifest.targets.entries()) {
      const operations = importOperations(manifest, target, plan.conversations[index]!);
      if (manifest.phase === 'prepared') {
        const lane = await openLegacyImportLane(projectDir, target.laneName, target.sessionId);
        try {
          access.check(); const entries = await lane.entries(); assertPrefix(entries, operations);
          for (let cursor = entries.length; cursor < operations.length; cursor++) {
            access.check(); const operation = operations[cursor]!;
            if (operation.type === 'message') await lane.appendMessage(operation.message);
            else await lane.appendCustomEntry(operation.customType, operation.data);
            await options.checkpoint?.('append');
          }
        } finally { await lane.close(); }
      }
      const cold = await openLegacyImportLane(projectDir, target.laneName, target.sessionId);
      try {
        const entries = await cold.entries(); assertPrefix(entries, operations);
        if (entries.length !== operations.length) fail();
        const projection = projectLaneSnapshot(await cold.snapshot(), { pricing: 'unpriced', supportedThinkingLevels: ['off'] });
        if (projection.parts.length !== target.parts || !projection.legacy) fail();
      } finally { await cold.close(); }
      await options.checkpoint?.('cold-verified'); access.check();
    }
    if (manifest.phase === 'prepared') {
      manifest.phase = 'verified'; manifestBytes = access.writeManifest(file, manifest, manifestBytes);
    }
    await options.checkpoint?.('verified'); access.check();
    const first = manifest.targets[0];
    if (first && !readLaneWorkspaceSelection(projectDir)) {
      const sessions = await listLaneSessions(projectDir);
      if (sessions.every(session => manifest.targets.some(target => target.sessionId === session.sessionId))) {
        writeLaneWorkspaceSelection(projectDir, { laneName: first.laneName, sessionId: first.sessionId });
      }
    }
    access.check();
    for (const { spec, bytes } of loaded) {
      if (bytes !== undefined) await access.remove(spec.file, join(directory, spec.archive), bytes);
      else if (access.read(spec.file)) fail();
      await options.checkpoint?.('cleanup'); access.check();
    }
    manifest.phase = 'completed'; access.writeManifest(file, manifest, manifestBytes);
    return manifest.counts;
  });
}
