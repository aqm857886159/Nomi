import { z } from 'zod'
import type { IpcResult } from './ipcResult'
import type { ProjectSaveFailure } from './projectSaveFailure'

/**
 * 片子的一版：谁、几点、动了什么，加上那一刻时间轴存盘那一份（原样，不另造格式）。
 * 存在项目自己的 `.nomi/timeline-versions/`，一版一个文件；project.json 里一个字都不多。
 */

/** 一行说的一件事。存的是数，不是句子：换了界面语言照样说得出来。认不出的 what（更新的版本写的）界面当「改了剪法」。 */
const doneSchema = z.object({
  what: z.string(),
  count: z.number().optional(),
  /** 只动了一处时，是哪一镜、哪一段。number = 镜号，没有镜号就用 title。 */
  clip: z.object({ number: z.string().optional(), title: z.string().optional() }).optional(),
  /** 换成了哪种画幅。 */
  aspect: z.string().optional(),
})

export const timelineVersionRowSchema = z.object({
  /** 这一版最后动的那一刻，ISO。 */
  at: z.string().datetime(),
  /** 留的那一刻算的内容号，拿来起文件名。认不认得出是同一版不看它：算法换过，照内容现算（src 的 timelineVersionContent.ts）。 */
  content: z.string().regex(/^[0-9a-f]{16}$/),
  /** 没有 = 说不准是谁剪的（开始留之前就有的那一份，或者更新的版本写的）。 */
  by: z.enum(['assistant', 'you']).optional().catch(undefined),
  /** 助手那几行：他当时说的那句。 */
  said: z.string().optional(),
  done: z.array(doneSchema),
  seconds: z.number().nonnegative(),
  /** 这一版用着的文件，照原样写的地址。有它就不用拆开时间轴：删素材前先看这里，用着的不删。 */
  files: z.array(z.string()),
})

export type TimelineVersionDone = z.infer<typeof doneSchema>
/** 一份版本文件里，列表要写的那些。id 就是文件名，读那一版时拿它要。 */
export type TimelineVersionRow = Omit<z.infer<typeof timelineVersionRowSchema>, 'files' | 'content'> & { id: string }
/** 盘上的那一份，也是留的时候交过去的那一份。 */
export type TimelineVersion = z.infer<typeof timelineVersionRowSchema> & { timeline: unknown }
/** 列表：最近的在前。files = 所有版本一共用着哪些文件。 */
export type TimelineVersionList = { rows: TimelineVersionRow[]; files: string[] }
export type TimelineVersionFailure = ProjectSaveFailure

export type TimelineVersionsBridge = {
  /** 留一版，给回它那一行。剪得一样的留没留过，由交过来的那一方先看好。 */
  keep: (projectId: string, version: TimelineVersion) => Promise<IpcResult<TimelineVersionRow, TimelineVersionFailure>>
  /** 全部。有一份打不开（没权限、盘出错）就整个算没读到；坏了的那份跳过。 */
  list: (projectId: string) => Promise<IpcResult<TimelineVersionList, TimelineVersionFailure>>
  read: (projectId: string, id: string) => Promise<IpcResult<TimelineVersion, TimelineVersionFailure>>
}
