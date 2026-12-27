// 「暂时停用」名单的形状：能停哪几样、停住哪次更新、创作者看见的那一句话。主进程、界面、官网检查共用这一份。
//
// 名单只能让一样东西停下，写不出「打开」：远程打开付费或权限在形状上就不存在。
// 读法对软件是宽的（认得的照办，不认得的跳过），对改名单的人是严的：`problems` 不空，名单上不了官网。
import { z } from 'zod'

/** 能停的功能。每样只在一个入口停「开新的」，入口写在各行后面。 */
export const PAUSABLE_FEATURES = [
  /** 去剪映接着改：`electron/export/exportJobIpc.ts` */
  'jianying',
  /** 长片拆成分镜表：`electron/video/videoIpc.ts` */
  'deconstruct',
  /** 听素材里说了什么：`electron/video/transcriptListening.ts` */
  'listen',
  /** 把前面的对话整理成要点：`electron/agentLane/laneHostDrive.mts` */
  'tidy',
] as const
export type PausableFeature = typeof PAUSABLE_FEATURES[number]

/** 界面、回执、助手说的都是这一句。 */
export const PAUSED_FEATURE_SENTENCE = {
  zh: '暂时停用，修好会回来',
  en: 'Paused for now. It’ll be back once it’s fixed.',
} as const

const heldUpdateSchema = z.object({
  /** 按字面相等，不写范围：停的是查清楚有毛病的那一版。 */
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  platform: z.enum(['darwin', 'win32']).optional(),
  arch: z.enum(['arm64', 'x64']).optional(),
}).strict()
/** 不推给谁：不写系统 / 芯片 = 都不推。 */
export type HeldUpdate = Readonly<z.infer<typeof heldUpdateSchema>>

export type PausedList = Readonly<{
  pausedFeatures: readonly PausableFeature[]
  heldUpdates: readonly HeldUpdate[]
}>
export const NOTHING_PAUSED: PausedList = { pausedFeatures: [], heldUpdates: [] }

const pausableFeatureSchema = z.enum(PAUSABLE_FEATURES)

/**
 * 读一份名单。整份读不懂 = 什么都没停；某一项读不懂 = 只跳过那一项。
 * 停更新的条目多一个不认得的字也整条跳过：按猜的停，会让不该停的电脑也收不到更新。
 */
export function readPausedList(text: string): { list: PausedList; problems: string[] } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return { list: NOTHING_PAUSED, problems: [`not JSON: ${error instanceof Error ? error.message : String(error)}`] }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { list: NOTHING_PAUSED, problems: ['the list must be an object'] }

  const problems: string[] = []
  const known = raw as Record<string, unknown>
  for (const key of Object.keys(known)) {
    if (!(key in NOTHING_PAUSED)) problems.push(`unknown key "${key}"`)
  }
  const entries = <T>(key: keyof PausedList, schema: z.ZodType<T>): T[] => {
    const value = known[key]
    if (!Array.isArray(value)) {
      problems.push(`"${key}" must be an array`)
      return []
    }
    return value.flatMap((entry, index) => {
      const parsed = schema.safeParse(entry)
      if (parsed.success) return [parsed.data]
      problems.push(`${key}[${index}] ${JSON.stringify(entry)}: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`)
      return []
    })
  }
  const pausedFeatures = [...new Set(entries('pausedFeatures', pausableFeatureSchema))]
  const heldUpdates = entries('heldUpdates', heldUpdateSchema)
  return { list: { pausedFeatures, heldUpdates }, problems }
}
