import { create } from 'zustand'
import { unwrapIpcResult } from '../../../../electron/shared/contracts/ipcResult'
import type { TimelineVersionList, TimelineVersionRow } from '../../../../electron/shared/contracts/timelineVersions'
import { getDesktopBridge } from '../../../desktop/bridge'
import { declareStoreLifetime } from '../../project/storeLifetime'
import type { SavedTimeline } from '../kernel/timelineSavedForm'
import { contentIdOf } from './timelineVersionContent'

/** 列表里的一行。content = 剪得一不一样，看这个号：照那一版的内容现算的，文件里写着的不认（那是当时那个版本算的）。 */
export type KeptCut = TimelineVersionRow & { content: string }

/**
 * 这条片子留过的每一版：rows 是列表上的那几行（最近的在前），files 是它们一共用着哪些文件。
 * 内容在磁盘上，这里只是读出来的。null = 还没读到，或者读不出来。
 * refused = 看着留过的那一版时他刚动手改、要导出，没收；顶上那句话说为什么，说完就空回去。
 */
type TimelineVersionState = { rows: readonly KeptCut[] | null; files: readonly string[] | null; refused: 'edit' | 'export' | null }

export const useTimelineVersionStore = create<TimelineVersionState>()(() => ({ rows: null, files: null, refused: null }))

declareStoreLifetime({
  store: 'useTimelineVersionStore',
  fields: { rows: 'project', files: 'project', refused: 'project' },
  releaseProject: () => useTimelineVersionStore.setState({ rows: null, files: null, refused: null }),
})

let said: ReturnType<typeof setTimeout> | undefined
export function sayLookingBack(refused: 'edit' | 'export'): void {
  clearTimeout(said)
  useTimelineVersionStore.setState({ refused })
  said = setTimeout(() => useTimelineVersionStore.setState({ refused: null }), 2500)
}

export const timelineVersionBridge = () => getDesktopBridge()?.projects?.timelineVersions

/** 从盘上读。历史版本只在桌面版的项目文件夹里，没有桌面就一版都没有。读不出来就抛。 */
export async function readVersionList(projectId: string): Promise<TimelineVersionList> {
  const bridge = timelineVersionBridge()
  return bridge ? unwrapIpcResult(await bridge.list(projectId), 'nomi:projects:timeline-version-list') : { rows: [], files: [] }
}

/** 那一版的时间轴，存盘的原样。 */
export async function readVersion(projectId: string, id: string): Promise<SavedTimeline> {
  const bridge = timelineVersionBridge()
  if (!bridge) throw new Error('no desktop to read a timeline version from')
  return unwrapIpcResult(await bridge.read(projectId, id), 'nomi:projects:timeline-version-read').timeline as SavedTimeline
}

export const newestFirst = (left: KeptCut, right: KeptCut) => right.at.localeCompare(left.at) || right.id.localeCompare(left.id)
/** 一次读这么多版：版本没有上限，不能一口气全打开。 */
const READ_AT_ONCE = 32
/** 每一版的内容号现算。剪得一样的只列最早那一行：当时是谁、动了什么写在它上面。文件都留着，哪一份都照样打得开。 */
async function distinctCuts(projectId: string, rows: readonly TimelineVersionRow[]): Promise<KeptCut[]> {
  const cuts: KeptCut[] = []
  for (let from = 0; from < rows.length; from += READ_AT_ONCE) {
    cuts.push(...await Promise.all(rows.slice(from, from + READ_AT_ONCE).map(async (row) => ({ ...row, content: await contentIdOf(await readVersion(projectId, row.id)) }))))
  }
  const earliest = new Map(cuts.sort(newestFirst).map(({ content, id }) => [content, id]))
  return cuts.filter(({ content, id }) => earliest.get(content) === id)
}

let listing: Promise<unknown> = Promise.resolve()
/** 读出打开着的这个项目的，放进来。 */
export function listOpenVersions(projectId: string, stillOpen: () => boolean): Promise<KeptCut[]> {
  const read = readVersionList(projectId).then(async ({ rows: kept, files }) => {
    const rows = await distinctCuts(projectId, kept)
    if (stillOpen()) useTimelineVersionStore.setState({ rows, files })
    return rows
  })
  listing = read.catch(() => undefined)
  return read
}
/** 正在读就等它读完。读没读到看 store。 */
export const timelineVersionsListed = (): Promise<unknown> => listing
