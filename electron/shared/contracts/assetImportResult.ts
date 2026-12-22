import { parseSurfacePortFailure, type SurfacePortWireErrorCode } from '../surfacePortBinding'

/** 没存成的原因，创作者的下一步各不相同：换一条、等网络好、腾空间、换小一点的。 */
const ASSET_IMPORT_FAILURE_REASONS = ['unsupported-kind', 'no-disk-space', 'over-hard-cap', 'link-expired', 'link-unreachable', 'import-failed'] as const

/** Ordinary data crosses IPC; Error prototypes and custom properties do not. */
export type AssetImportFailure = Readonly<{
  code: SurfacePortWireErrorCode
  reason: typeof ASSET_IMPORT_FAILURE_REASONS[number]
}>

export type AssetImportResult<T> = { ok: true; asset: T } | { ok: false; failure: AssetImportFailure }

export class AssetImportError extends Error {
  readonly code: AssetImportFailure['code']
  readonly reason: AssetImportFailure['reason']
  constructor(failure: AssetImportFailure) {
    super(failure.reason)
    this.name = 'AssetImportError'
    this.code = failure.code
    this.reason = failure.reason
  }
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
