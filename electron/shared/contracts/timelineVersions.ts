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
  /** 内容号：剪得一样的两版是同一个号，只留一份。 */
  content: z.string().regex(/^[0-9a-f]{8}$/),
  /** 没有 = 说不准是谁剪的（开始留之前就有的那一份）。 */
  by: z.enum(['assistant', 'you']).optional(),
  /** 助手那几行：他当时说的那句。 */
  said: z.string().optional(),
  done: z.array(doneSchema),
  seconds: z.number().nonnegative(),
})

export type TimelineVersionDone = z.infer<typeof doneSchema>
/** 列表里的一行。id 就是文件名，读那一版时拿它要。 */
export type TimelineVersionRow = z.infer<typeof timelineVersionRowSchema> & { id: string }
export type TimelineVersionInput = Omit<TimelineVersionRow, 'id'> & { timeline: unknown }
export type TimelineVersion = Omit<TimelineVersionRow, 'id'> & { timeline: unknown }
export type TimelineVersionFailure = ProjectSaveFailure

export type TimelineVersionsBridge = {
  /** 留一版。剪得一样的已经留过就不再写（fresh=false），给回原来那一行。 */
  keep: (projectId: string, version: TimelineVersionInput) => Promise<IpcResult<{ row: TimelineVersionRow; fresh: boolean }, TimelineVersionFailure>>
  /** 全部，最近的在前。 */
  list: (projectId: string) => Promise<IpcResult<TimelineVersionRow[], TimelineVersionFailure>>
  read: (projectId: string, id: string) => Promise<IpcResult<TimelineVersion, TimelineVersionFailure>>
}
