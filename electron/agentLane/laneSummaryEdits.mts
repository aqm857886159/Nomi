// Agent lane · 创作者改过的要点。改一次，就在对话文件末尾多一条整理记录，旧的那条原样留着；
// 以后再整理，他加的、改的、删的都按行照他的来，不靠写要点的模型记得住。
import { CREATOR_WORDS_HEADING, editedSummaryTarget, splitLaneSummary } from '../shared/agentLane/laneProjection.js';
import type { LaneEntry } from '../shared/agentLane/laneSnapshotTypes.js';
import type { LaneSession } from './laneSession.mjs';

/** 跟在改过的要点后面：pi 看见对话末尾是一条整理记录，就当没有新东西可整理。 */
const SUMMARY_EDITED_NOTE = 'nomi.session.summary-edited';

/** 他亲手写的行，和他删掉的行（到最近一次改为止）。 */
export interface CreatorSummaryEdits {
  readonly written: readonly string[];
  readonly removed: ReadonlySet<string>;
}

const linesOf = (text: string) => text.split('\n').map((line) => line.trim()).filter(Boolean);

const NOTES_OUTRANK = '上面的要点他亲手改过，和这里不一样时以要点为准。';

/** 要点后面接上只给助手看的那段。他改过要点的话要说一声：原话里还留着他改掉的说法。 */
export function joinLaneSummary(notes: string, rest: string, edited: boolean): string {
  const said = edited && !rest.includes(NOTES_OUTRANK) ? rest.replace(CREATOR_WORDS_HEADING, `${CREATOR_WORDS_HEADING}${NOTES_OUTRANK}`) : rest;
  return [notes, said].filter(Boolean).join('\n\n');
}

export function creatorSummaryEdits(branch: readonly LaneEntry[]): CreatorSummaryEdits {
  const shown = new Map<string, readonly string[]>();
  const removed = new Set<string>();
  let written: string[] = [];
  for (const entry of branch) {
    if (entry.type !== 'compaction') continue;
    const target = editedSummaryTarget(entry.details);
    const before = shown.get(target ?? entry.id) ?? [];
    const after = linesOf(splitLaneSummary(entry.summary).notes);
    shown.set(target ?? entry.id, after);
    if (!target) continue;
    written = [...written.filter((line) => after.includes(line)), ...after.filter((line) => !before.includes(line) && !written.includes(line))];
    for (const line of before) if (!after.includes(line)) removed.add(line);
    for (const line of after) removed.delete(line);
  }
  return { written, removed };
}

export function creatorSummaryEditsForModel({ written, removed }: CreatorSummaryEdits): string {
  return [
    written.length ? `The creator wrote these lines into the notes by hand. They outrank anything older:\n${written.join('\n')}` : '',
    removed.size ? `The creator deleted these lines from the notes. Do not bring them back in any wording:\n${[...removed].join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
}

/** 写要点的没照他改的写时，删掉的再删一遍，他写的那几句放在最前面：接在末尾会落到最后一个小标题下面，意思就变了。 */
export function applyCreatorSummaryEdits(notes: string, { written, removed }: CreatorSummaryEdits): string {
  const lines = notes.split('\n').filter((line) => !removed.has(line.trim()));
  const kept = new Set(lines.map((line) => line.trim()));
  return [written.filter((line) => !kept.has(line)).join('\n'), lines.join('\n').trim()].filter(Boolean).join('\n\n');
}

/** 存下创作者改过的要点，交回新添的那几条。只有最近一次的能改：更早的已经并进它里面了。 */
export async function editLaneSummary(session: LaneSession, entryId: string, text: string): Promise<LaneEntry[]> {
  const latest = session.branchEntries().filter(({ type }) => type === 'compaction').at(-1);
  // 他手里只有要点那一段。他写的字里要是碰巧有后面那段的开头，也只当要点收。
  const { notes: written } = splitLaneSummary(text);
  if (latest?.type !== 'compaction' || (editedSummaryTarget(latest.details) ?? latest.id) !== entryId || !written) {
    throw new Error('agent_lane_invalid_command');
  }
  const { notes, rest } = splitLaneSummary(latest.summary);
  if (written === notes) return [];
  // 从哪一句起原样留着，照旧；旧记录里没写的，就从那次整理往后全留，改要点不许弄丢后来的话。
  const keptFrom = latest.firstKeptEntryId && session.getEntry(latest.firstKeptEntryId) ? latest.firstKeptEntryId : latest.id;
  const ids = [
    await session.appendCompaction(joinLaneSummary(written, rest, true), keptFrom, latest.tokensBefore, { editOf: entryId }, true),
    await session.appendCustomEntry(SUMMARY_EDITED_NOTE),
  ];
  return ids.map((id) => session.getEntry(id)!);
}
