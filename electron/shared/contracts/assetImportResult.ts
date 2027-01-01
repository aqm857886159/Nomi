import type { ImportDiskSpace } from './mediaImportPolicy'
import { ASSET_IMPORT_FAILURE_REASONS } from '../observability/errorTaxonomyDomains'
import { parseSurfacePortFailure, type SurfacePortWireErrorCode } from '../surfacePortBinding'

/**
 * 这条链接是什么，由调用的人说清楚：
 *   · new-result：刚生成出来的结果。一定真下——同一个地址会换内容（本机 ComfyUI 重用文件名）。
 *   · existing-reference：项目里已经在用的引用。先认存过的那份，没有才下。
 */
export type RemoteLinkOf = 'new-result' | 'existing-reference'

/** Ordinary data crosses IPC; Error prototypes and custom properties do not. */
export type AssetImportFailure = Readonly<{
  code: SurfacePortWireErrorCode
  reason: typeof ASSET_IMPORT_FAILURE_REASONS[number]
  diskSpace?: Readonly<ImportDiskSpace>
  waitingForImports?: true
}>

export type AssetImportResult<T> = { ok: true; asset: T; lowStorageFreeBytes?: number } | { ok: false; failure: AssetImportFailure }

export class AssetImportError extends Error {
  readonly code: AssetImportFailure['code']
  readonly reason: AssetImportFailure['reason']
  readonly diskSpace?: AssetImportFailure['diskSpace']
  readonly waitingForImports?: true
  constructor(failure: AssetImportFailure, options?: ErrorOptions) {
    super(failure.reason, options)
    this.name = 'AssetImportError'
    this.code = failure.code
    this.reason = failure.reason
    if (failure.reason === 'no-disk-space' && failure.waitingForImports === true) this.waitingForImports = true
    const space = failure.reason === 'no-disk-space' ? failure.diskSpace : undefined
    if (space && Number.isSafeInteger(space.fileBytes) && space.fileBytes >= 0 &&
        Number.isSafeInteger(space.freeBytes) && space.freeBytes >= 0 &&
        Number.isSafeInteger(space.neededBytes) && space.neededBytes > space.freeBytes) {
      this.diskSpace = { fileBytes: space.fileBytes, freeBytes: space.freeBytes, neededBytes: space.neededBytes }
    }
  }
}

export function isAssetDecodeRejection(error: unknown): error is AssetImportError & { readonly reason: 'decode-failed' } {
  return error instanceof AssetImportError && error.code === 'capability_execution_failed' && error.reason === 'decode-failed'
}

export function unwrapAssetImportResult<T>(result: AssetImportResult<T>): T {
  if (!result || typeof result !== 'object' || Array.isArray(result) || typeof result.ok !== 'boolean') {
    throw new AssetImportError({ code: 'capability_execution_failed', reason: 'import-failed' })
  }
  if (!result.ok) {
    const failure = result.failure
    if (!failure || typeof failure !== 'object' || Array.isArray(failure)
      || !parseSurfacePortFailure(failure)
      || !ASSET_IMPORT_FAILURE_REASONS.includes(failure.reason)) {
      throw new AssetImportError({ code: 'capability_execution_failed', reason: 'import-failed' })
    }
    throw new AssetImportError(failure)
  }
  if (!Object.prototype.hasOwnProperty.call(result, 'asset') || result.asset === undefined) {
    throw new AssetImportError({ code: 'capability_execution_failed', reason: 'import-failed' })
  }
  return result.asset
}
