// 测试用的真日志。重放只收 readRecoveryTail 造的恢复事件，测试也不另造：先真写进盘，再从盘上读回来。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { appendEvents, readRecoveryTail, resetEventLogStateForTests, setEventLogProjectDirResolverForTests } from '../../../../../electron/events/eventLogRepository'
import type { CanvasRecoveryEvent } from '../../../../../electron/shared/canvas/canvasRecoveryEvent'

type Written = Readonly<{ type: string; payload: Record<string, unknown>; txnId?: string }>

/** 开一个空项目的日志；用完 close。 */
export function openEventDisk() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-canvas-log-'))
  setEventLogProjectDirResolverForTests(() => root)
  return {
    write: (events: readonly Written[]) => appendEvents('project', events.map((event) => ({ id: 'evt', source: 'user', ...event }))),
    readBack: (afterSeq = 0) => readRecoveryTail('project', afterSeq),
    close: () => { resetEventLogStateForTests(); fs.rmSync(root, { recursive: true, force: true }) },
  }
}

/** 这几笔写进日志、再读回来的样子。 */
export function throughDisk(events: readonly Written[]): CanvasRecoveryEvent[] {
  const disk = openEventDisk()
  try {
    disk.write(events)
    return disk.readBack()
  } finally { disk.close() }
}
