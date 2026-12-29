// 第一屏「改这行字」和工具条「新手引导」点下去打开的那一份。
import { FIRST_FILM_ENDING, FIRST_FILM_NAME, FIRST_FILM_SEED_KEY, type FirstFilmLocale } from '../../../electron/shared/firstFilm'
import { getDesktopBridge } from '../../desktop/bridge'
import { createLocalProject, readLocalProjectAsync, saveLocalProject } from '../library/localProjectStore'
import { listLocalProjects } from '../project/projectRepository'
import type { WorkbenchProjectPayload, WorkbenchProjectRecordV1 } from '../project/projectRecordSchema'
import { loadTimeline } from '../timeline/kernel/timelineSavedForm'
import { computeTimelineDuration } from '../timeline/timelineMath'
import { requestPreviewTextEdit } from '../preview/previewExportRequest'
import { useWorkbenchStore } from '../workbenchStore'
import { buildFirstFilmContent } from './firstFilmProject'

/** 上次写到一半就断了（关了软件、断了电）：卡片和片子都还空着，接着写不会盖掉他任何东西。 */
function neverFilled({ generationCanvas, timeline }: WorkbenchProjectPayload): boolean {
  return generationCanvas.nodes.length === 0 && computeTimelineDuration(loadTimeline(timeline).timeline) === 0
}

async function seedFilmInto(project: WorkbenchProjectRecordV1, locale: FirstFilmLocale): Promise<void> {
  const { id, payload } = project
  const seedFirstFilm = getDesktopBridge()?.assets.seedFirstFilm
  if (!seedFirstFilm) throw new Error('first film needs the desktop app')
  const { generationCanvas, timeline } = buildFirstFilmContent(await seedFirstFilm({ projectId: id, locale }), locale)
  await saveLocalProject(id, { ...payload, generationCanvas, timeline }, undefined, { previousRecord: project, expectedRootPath: project.rootPath })
}

/**
 * 他手上那份「冬禾护手霜」的项目编号。改过的那份还在就是它，一个字不动；删掉了才新建一份。
 * 手上有好几份（老版本点一次建一份）就开他最近动过的那份。
 */
export async function ensureFirstFilmProject(locale: FirstFilmLocale): Promise<string> {
  const [mine] = (await listLocalProjects())
    .filter((project) => project.seedKey === FIRST_FILM_SEED_KEY && !project.missing && !project.unreadableReason)
    .sort((left, right) => right.updatedAt - left.updatedAt)
  const record = mine ? await readLocalProjectAsync(mine.id) : null
  if (record && !neverFilled(record.payload)) return record.id
  const project = record ?? await createLocalProject(FIRST_FILM_NAME[locale], undefined, { seedKey: FIRST_FILM_SEED_KEY })
  await seedFilmInto(project, locale)
  return project.id
}

/** 点的是「改这行字」：片子一开，光标就在结尾那句里、整句选中。他已经改过的不去动它的光标。 */
export function editUntouchedEnding(): void {
  const ending = useWorkbenchStore.getState().timeline.textClips.find(({ id }) => id === FIRST_FILM_ENDING.id)
  if (ending && Object.values<string>(FIRST_FILM_ENDING.text).includes(ending.text)) requestPreviewTextEdit(ending.id)
}
