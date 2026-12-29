export const EXPORT_JOB_STATUSES = [
  'queued',
  'preparing',
  'planning',
  'rendering',
  'encoding',
  'muxing',
  'finalizing',
  'succeeded',
  'failed',
  'cancelled',
] as const

export type ExportJobStatus = (typeof EXPORT_JOB_STATUSES)[number]

export type ExportTimeRange = { startSeconds: number; endSeconds: number }

export type DecodedVideoFacts = {
  width: number
  height: number
  durationSeconds: number
  audio: 'none' | 'present' | 'silent'
  black: 'none' | 'some' | 'mostly'
  /** Measured by blackdetect on the finished file. Older jobs have only a grade. */
  blackRanges?: ExportTimeRange[]
}

export type ExportSelfCheck =
  | { contentDecoded: false }
  | ({ contentDecoded: true; audioExpected: boolean } & DecodedVideoFacts)

export type DesktopMp4ExportResult = {
  absolutePath: string
  relativePath: string
  size: number
  selfCheck: ExportSelfCheck
}

export function isExportJobTerminalStatus(status: ExportJobStatus): boolean {
  return status === 'succeeded' || status === 'failed' || status === 'cancelled'
}

export class ExportCancelledError extends Error {
  readonly code = 'cancelled' as const

  constructor(message = 'Export cancelled') {
    super(message)
    this.name = 'ExportCancelledError'
  }
}

/** 导出没做出来。message 是写给创作者的整句（哪一段、为什么、怎么办），界面、任务中心、Agent 原样用；内部原话放 cause，只进日志。 */
export class ExportFailedError extends Error {
  constructor(readonly code: string, message: string, cause?: unknown) {
    super(message)
    this.name = 'ExportFailedError'
    Object.assign(this, { cause })
  }
}

/** 点了名的那几句：哪一段读不出、文件找不到了、没下完。类名跟着过 IPC，界面据此知道句子里的秒数和名字说的是开始导出那一刻的时间轴。 */
export class ExportClipError extends ExportFailedError {
  constructor(code: 'asset_unreadable' | 'missing_file', message: string, cause?: unknown) {
    super(code, message, cause)
    this.name = 'ExportClipError'
  }
}

/** 只剩类名时（过了 IPC、存进任务记录）认不认得出是写给创作者的整句。 */
export const isExportSentence = <Failure extends Readonly<{ name?: string }>>(failure: Failure | null | undefined): failure is Failure & { readonly name: 'ExportFailedError' | 'ExportClipError' } =>
  failure?.name === 'ExportFailedError' || failure?.name === 'ExportClipError'

/**
 * 跨主进程与渲染层共用的导出取消真值**唯一**判据（概念 `export.cancellation-verdict`）。
 * 主进程 `ipcMain.handle` 抛出的 `ExportCancelledError` 跨 Electron IPC 序列化后 `.name` 会退化为 `'Error'`，
 * 但 `.message` 保留类名 `ExportCancelledError`；此处统一识别，调用方只问此函数。
 */
export function isExportCancelledError(error: unknown): boolean {
  if (error instanceof ExportCancelledError) return true
  if (!(error instanceof Error)) return false
  return error.name === 'ExportCancelledError'
    || error.name === 'AbortError'
    || /\bExportCancelledError\b/.test(error.message)
}
