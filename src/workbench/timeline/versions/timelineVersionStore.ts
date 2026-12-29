import { create } from 'zustand'
import { unwrapIpcResult } from '../../../../electron/shared/contracts/ipcResult'
import type { TimelineVersionList, TimelineVersionRow } from '../../../../electron/shared/contracts/timelineVersions'
import { getDesktopBridge } from '../../../desktop/bridge'
import { declareStoreLifetime } from '../../project/storeLifetime'

/**
 * 这条片子留过的每一版：rows 是列表上的那几行（最近的在前），files 是它们一共用着哪些文件。
 * 内容在磁盘上，这里只是读出来的。null = 还没读到，或者读不出来。
 * refused = 看着留过的那一版时他刚动手改、要导出，没收；顶上那句话说为什么，说完就空回去。
 */
type TimelineVersionState = { rows: readonly TimelineVersionRow[] | null; files: readonly string[] | null; refused: 'edit' | 'export' | null }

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

let listing: Promise<unknown> = Promise.resolve()
/** 读出打开着的这个项目的，放进来。 */
export function listOpenVersions(projectId: string, stillOpen: () => boolean): Promise<TimelineVersionList> {
  const read = readVersionList(projectId).then((list) => {
    if (stillOpen()) useTimelineVersionStore.setState(list)
    return list
  })
  listing = read.catch(() => undefined)
  return read
}
/** 正在读就等它读完。读没读到看 store。 */
export const timelineVersionsListed = (): Promise<unknown> => listing
