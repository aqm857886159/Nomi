import type { TFunction } from 'i18next'
import { makeChangeId } from '../../../../electron/shared/agentCapabilities/changeId'
import i18n from '../../../i18n'
import { useWorkbenchStore } from '../../workbenchStore'
import { contentNow } from './timelineVersionContent'
import { openVersionKeeper, settleTimelineVersions } from './timelineVersionKeeper'
import { versionName, versionWhen } from './timelineVersionName'
import { useTimelineVersionStore } from './timelineVersionStore'

const MOST = 5

/**
 * 助手读时间轴时一起看到的最近几版：他说「回到加字幕之前」，助手才知道是哪一版、编号是什么。
 * 写法和「历史版本」那张列表一样。一版都没留过就什么都不带。
 */
export async function recentVersions(projectId: string): Promise<{ versions: { how: string; recent: string[] } } | undefined> {
  const keeper = openVersionKeeper()
  if (!keeper || keeper.projectId !== projectId) return undefined
  await settleTimelineVersions()
  if (openVersionKeeper() !== keeper) return undefined
  const rows = useTimelineVersionStore.getState().rows ?? []
  if (rows.length === 0) return undefined
  const now = await contentNow(useWorkbenchStore.getState())
  if (openVersionKeeper() !== keeper) return undefined
  const t: TFunction = i18n.t
  const recent = rows.slice(0, MOST).map((row) => {
    const { day, time } = versionWhen(row, t, i18n.language)
    const by = row.by === 'assistant' ? t('timelineVersions.assistant') : row.by === 'you' && t('timelineVersions.you')
    return [`${day} ${time}`, by, versionName(row.done, t), makeChangeId('version', row.id), row.content === now && t('timelineVersions.now')].filter(Boolean).join(' · ')
  })
  const older = rows.length - recent.length
  return { versions: {
    how: 'Kept cuts, newest first: when, who, what they changed, id. Each is the whole timeline as it stood after that change, so the cut before a change is the line below it. To put one back, call undo with its id as changeId.'
      + (older > 0 ? ` ${older} older: the user can open them under "${t('timelineVersions.title')}" on the timeline.` : ''),
    recent,
  } }
}
