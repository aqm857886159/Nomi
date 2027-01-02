// 还没发出去的话的落盘（唯一写的人）。
//
// pi 的队列只在内存里，没开口发的字 pi 更不知道；所以这一份是 Nomi 的。写盘用仓里现成的原子写。
// 三条纪律：
//   · 空了就删文件——从没留过话的项目里不多出任何东西；
//   · 写不进去（只读、移动硬盘拔了、项目目录没了）就当没有，不弹错、不挡打字；
//   · 认不出的版本只读不写，别把新版本存下的话盖掉。
import fs from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { configBackupPath, quarantineUnreadableConfigFile, readConfigFile, writeConfigFileAtomicAsync } from '../configFileStore'
import { logWarn } from '../logging/logger'
import type { LaneConversationRef, LaneQueuedMessage } from '../shared/agentLane/laneContracts'
import type { LaneUnsentClient, LaneUnsentDraft, LaneUnsentLoad, LaneUnsentQueued } from '../shared/agentLane/laneUnsentContracts'

/** 打字是连着的：停这么久（或关项目时）才落一次盘。排队的话和「未发送」列表变了当场写。 */
export const LANE_UNSENT_TYPING_DELAY_MS = 300

const conversationSchema = z.object({ laneName: z.string().min(1), sessionId: z.string().min(1) }).passthrough()
const queuedSchema = z.object({ entryId: z.string().min(1), kind: z.string(), text: z.string(), conversation: conversationSchema }).passthrough()
const draftSchema = z.object({ conversation: conversationSchema.optional() }).passthrough()
const clientSchema = z.object({ composer: z.object({}).passthrough().nullable(), drafts: z.array(draftSchema) })
const fileSchema = clientSchema.extend({ version: z.literal(1), queued: z.array(queuedSchema) })

export const parseLaneUnsentClient = (value: unknown): LaneUnsentClient => clientSchema.parse(value) as LaneUnsentClient

export function laneUnsentPath(projectDir: string): string {
  return join(projectDir, '.nomi', 'agent-unsent.json')
}

export type LaneUnsentStore = Readonly<{
  /** 打开项目时调一次：上次还排着队的，从此只算「没发出去」。 */
  load(): Omit<LaneUnsentLoad, 'here'>
  saveClient(client: LaneUnsentClient): void
  /** 这条对话此刻排着的话，整份覆盖。 */
  saveQueue(conversation: LaneConversationRef, entries: readonly LaneQueuedMessage[]): void
  /** 对话删了，它名下的话一起删；界面手里的旧副本再送来也不收。 */
  forget(laneName: string): void
  flush(): Promise<void>
}>

export function openLaneUnsentStore(projectDir: string): LaneUnsentStore {
  const path = laneUnsentPath(projectDir)
  let composer: LaneUnsentClient['composer'] = null
  let drafts: readonly LaneUnsentDraft[] = []
  /** 上一次打开时还排着的：界面接走（写进它的列表送回来）之前一直留在盘上。 */
  let returned: readonly LaneUnsentQueued[] = []
  let queued: readonly LaneUnsentQueued[] = []
  let readOnly = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let dirty = false
  let writing: Promise<void> | undefined
  let warned = false
  const forgotten = new Set<string>()

  const loaded = readConfigFile<unknown>(path)
  if (loaded.status === 'ok') {
    const parsed = fileSchema.safeParse(loaded.value)
    if (parsed.success) {
      const file = parsed.data as unknown as LaneUnsentClient & { queued: LaneUnsentQueued[] }
      composer = file.composer
      drafts = file.drafts
      returned = file.queued
    } else readOnly = true
  } else if (loaded.status === 'failed') {
    // 语法损坏的改名留底，打不开的（权限、盘掉了）原地不动、只读不写。
    if (loaded.reason === 'corrupt') quarantineUnreadableConfigFile(path)
    else readOnly = true
  }

  async function writeOnce(): Promise<void> {
    const all = [...returned, ...queued]
    // 项目目录不在了（移走、拔盘）就不写：原子写会顺手把目录建回来。
    if (!fs.existsSync(join(projectDir, '.nomi'))) return
    if (!composer && !drafts.length && !all.length) {
      await fs.promises.rm(path, { force: true })
      await fs.promises.rm(configBackupPath(path), { force: true })
    } else {
      await writeConfigFileAtomicAsync(path, { version: 1, composer, drafts, queued: all }, { mode: 0o600 })
    }
  }

  function write(): Promise<void> {
    if (timer) { clearTimeout(timer); timer = undefined }
    if (readOnly) return Promise.resolve()
    dirty = true
    // 同一时刻只有一个在写；写的时候又变了，写完接着写最新的那份。
    return writing ??= (async () => {
      while (dirty) {
        dirty = false
        try { await writeOnce() }
        // 只读的盘上每次打字都会失败：记一次就够。
        catch (error) { if (!warned) logWarn('agent', 'lane-unsent-write-failed', undefined, error); warned = true }
      }
      writing = undefined
    })()
  }

  const kept = <T extends { conversation?: LaneConversationRef }>(items: readonly T[]): T[] =>
    items.filter((item) => !item.conversation || !forgotten.has(item.conversation.laneName))

  return {
    load: () => ({ composer, drafts, returned }),
    saveClient: (client) => {
      const nextDrafts = kept(client.drafts)
      const listChanged = returned.length > 0 || JSON.stringify(nextDrafts) !== JSON.stringify(drafts)
      composer = client.composer
      drafts = nextDrafts
      // 界面已经把上次排着的话接进它自己的列表。
      returned = []
      if (listChanged) void write()
      else timer ??= setTimeout(() => void write(), LANE_UNSENT_TYPING_DELAY_MS)
    },
    saveQueue: (conversation, entries) => {
      queued = [...queued.filter((item) => item.conversation.sessionId !== conversation.sessionId),
        ...entries.map((entry) => ({ ...entry, conversation }))]
      void write()
    },
    forget: (laneName) => {
      forgotten.add(laneName)
      drafts = kept(drafts)
      returned = kept(returned)
      queued = kept(queued)
      void write()
    },
    flush: async () => {
      if (timer) await write()
      await writing
    },
  }
}
