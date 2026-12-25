import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { isJsonRecord, type JsonRecord } from '../jsonUtils'
import { projectDirById } from '../projects/repository'
import { localAssetUrl, stableAssetId } from './assetPaths'
import { broadcastAssetsUpdated } from './assetEvents'
import { captureAssetWriteContext, type AssetWriteContext } from './assetWriteContext'
import { copyFileWithProgress, type AssetCopyProgress } from './assetImportProgress'
import { renameSyncOnce, renameWithRetry, retryOnSharingViolation } from '../jsonFile'
import { createUploadStagingDirSync, reapAbandonedUploadStaging, removeScratchAfterUse } from './scratchCleanup'
import { reconcileReuse } from './assetSourceEvidence'
import { inspectMediaDecode, type DecodeVerdict } from './generatedMediaDecode'
import { inspectVideoForImport, normalizeToPlayableMp4, playableMp4FileName, withVideoImportScratchDir } from './videoImportNormalize'
import { logWarn } from '../logging/logger'
import { BoundedProcessError } from '../export/mediaProbe'
import { desktopT } from '../desktopStrings'

export function isContentAddressedUpload(meta: unknown): boolean {
  return isJsonRecord(meta) && ['upload', 'imported', 'local'].includes(String(meta.kind || '').toLowerCase())
}

export async function contentHashForFile(filePath: string): Promise<string> {
  const hash = crypto.createHash('sha256')
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

export function storedAssetRecord(projectId: string, absolutePath: string, fileName: string, contentType: string, meta: JsonRecord, contentHash: string, context?: AssetWriteContext) {
  // DTO construction is after commit; authorization belongs before publication/reuse.
  const projectDir = context?.root ?? projectDirById(projectId)
  if (!projectDir) throw new Error('Project not found')
  const relativePath = path.relative(projectDir, absolutePath).replace(/\\/g, '/')
  const stat = fs.statSync(absolutePath)
  return {
    id: stableAssetId(projectId, relativePath), name: fileName, userId: 'local' as const, projectId,
    createdAt: new Date(stat.birthtimeMs || stat.mtimeMs).toISOString(), updatedAt: new Date(stat.mtimeMs).toISOString(),
    data: { ...meta, url: localAssetUrl(projectId, relativePath), relativePath, absolutePath, contentType, size: stat.size, contentHash },
  }
}

// Publication is synchronous after native copying/hashing finishes. Byte and native callers
// therefore cannot observe an incomplete file or choose separate identities in the main process.
function publish(context: AssetWriteContext, fileName: string, contentType: string, meta: JsonRecord, hash: string, write: (target: string) => void) {
  context.assertCurrent()
  const { projectId, root: projectDir } = context
  const directory = path.join(projectDir, 'assets', 'imported', 'sha256', hash)
  fs.mkdirSync(directory, { recursive: true })
  const parsed = path.parse(path.basename(fileName))
  let target = path.join(directory, path.basename(fileName))
  for (let index = 2; fs.existsSync(target) || fs.existsSync(`${target}.meta`); index += 1) {
    target = path.join(directory, `${parsed.name}-${index}${parsed.ext}`)
  }
  const storedMeta = { ...meta, contentHash: hash, contentType }
  fs.writeFileSync(`${target}.meta`, JSON.stringify(storedMeta), { flag: 'wx' })
  try {
    write(target)
  } catch (error) {
    fs.rmSync(`${target}.meta`, { force: true })
    throw error
  }
  broadcastAssetsUpdated(projectId)
  return storedAssetRecord(projectId, target, path.basename(target), contentType, storedMeta, hash, context)

}

async function findStoredUpload(context: AssetWriteContext, size: number, hash: string, incoming: JsonRecord) {
  const projectDir = context.root
  const walk = async (directory: string): Promise<string | null> => {
    let entries: fs.Dirent[]
    try { entries = await fs.promises.readdir(directory, { withFileTypes: true }) }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error }
    for (const entry of entries) {
      if (entry.name.endsWith('.meta')) continue
      const absolutePath = path.join(directory, entry.name)
      if (entry.isDirectory()) { const found = await walk(absolutePath); if (found) return found; continue }
      if (!entry.isFile()) continue
      const stat = await fs.promises.stat(absolutePath)
      if (stat.size !== size) continue
      let meta: unknown
      try { meta = JSON.parse(await fs.promises.readFile(`${absolutePath}.meta`, 'utf8')) }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) continue; throw error }
      if (!isJsonRecord(meta) || !isContentAddressedUpload(meta)) continue
      // 不同原片能转出相同的 MP4。不能把另一份原件的归属交给这次导入。
      if (incoming.originalRelativePath !== meta.originalRelativePath) continue
      const cached = meta.contentHashSize === stat.size && meta.contentHashMtime === stat.mtimeMs && meta.contentHashCtime === stat.ctimeMs && typeof meta.contentHash === 'string'
      const candidateHash = cached ? String(meta.contentHash) : await contentHashForFile(absolutePath)
      const afterHash = await fs.promises.stat(absolutePath)
      if (afterHash.size !== stat.size || afterHash.mtimeMs !== stat.mtimeMs || afterHash.ctimeMs !== stat.ctimeMs) continue
      if (!cached) {
        context.assertCurrent()
        const temporaryMeta = `${absolutePath}.${crypto.randomUUID()}.meta`
        try {
          fs.writeFileSync(temporaryMeta, JSON.stringify({ ...meta, contentHash: candidateHash, contentHashSize: stat.size, contentHashMtime: stat.mtimeMs, contentHashCtime: stat.ctimeMs }))
          renameSyncOnce(temporaryMeta, `${absolutePath}.meta`)
        } catch {
          // A hash cache is optional; a read-only/low-space sidecar must not
          // reject valid media. Identity/cancellation checks stay outside.
        } finally { try { fs.rmSync(temporaryMeta, { force: true }) } catch { /* optional cache cleanup */ } }
      }
      // 同字节但来源对不上的那条不复用（reconcileReuse）：接着找，找不到就另起一条。
      if (candidateHash === hash && reconcileReuse(meta, incoming).reuse) return absolutePath
    }
    return null
  }
  return walk(path.join(projectDir, 'assets', 'imported'))
}

async function reuseStoredUpload(context: AssetWriteContext, size: number, hash: string, contentType: string, incoming: JsonRecord) {
  const found = await findStoredUpload(context, size, hash, incoming)
  if (!found) return null
  const meta: unknown = JSON.parse(await fs.promises.readFile(`${found}.meta`, 'utf8'))
  if (!isJsonRecord(meta) || !isContentAddressedUpload(meta)) return null
  const decision = reconcileReuse(meta, incoming)
  if (!decision.reuse) return null
  context.assertCurrent()
  const stored = decision.fill ? await fillSource(found, meta, decision.fill) : meta
  context.assertCurrent()
  return storedAssetRecord(context.projectId, found, path.basename(found), contentType, stored, hash, context)
}

/** 老记录缺来源、这次带来源导入同一份字节：只补 sourceEvidence，其余字段原样（原子替换，写不进去就照旧复用）。 */
async function fillSource(absolutePath: string, meta: JsonRecord, sourceEvidence: JsonRecord): Promise<JsonRecord> {
  const next = { ...meta, sourceEvidence }
  const temporaryMeta = `${absolutePath}.${crypto.randomUUID()}.meta`
  try {
    await fs.promises.writeFile(temporaryMeta, JSON.stringify(next))
    await renameWithRetry(temporaryMeta, `${absolutePath}.meta`)
    return next
  } catch {
    // 补来源是附加事实：只读 / 空间不足时不能因此拒掉一次合法导入，旧记录照旧复用。
    return meta
  } finally { await fs.promises.rm(temporaryMeta, { force: true }).catch(() => undefined) }
}

type StoredAsset = ReturnType<typeof storedAssetRecord>
const pendingUploads = new Map<string, Promise<StoredAsset>>()
async function withUploadIdentity(context: AssetWriteContext, hash: string, persist: () => Promise<StoredAsset>) {
  const key = `${context.root}:${context.binding.immutableProjectUuid}:${context.binding.projectGeneration}:${hash}`
  const pending = pendingUploads.get(key)
  // Serialize publication, never share a previous caller's authorization/result.
  const result = (pending ? pending.catch(() => undefined) : Promise.resolve()).then(() => {
    context.assertCurrent()
    return persist()
  }).finally(() => { if (pendingUploads.get(key) === result) pendingUploads.delete(key) })
  pendingUploads.set(key, result)
  return result
}

async function uploadReceipt(stored: StoredAsset, context: AssetWriteContext, original?: DecodeVerdict) {
  const { absolutePath, size, contentType } = stored.data
  if (!contentType.startsWith('video/')) return stored
  const verdict = original ?? await inspectMediaDecode({ kind: 'video', stagedPath: absolutePath, byteLength: size, contentType, signal: context.signal })
  context.assertCurrent()
  if (verdict.verdict === 'decodable') return stored
  const message = verdict.verdict === 'unverified' ? 'assets.unverifiedVideo'
    : verdict.reason === 'incomplete_video' ? 'assets.partialVideo' : 'assets.unreadableVideo'
  return { ...stored, warning: desktopT(message, { name: stored.name }) }
}

export type VideoImportOptions = { onProgress?: (ratio: number) => void }

export async function persistUploadBytes(projectId: string, bytes: Buffer, fileName: string, contentType: string, meta: JsonRecord, captured?: AssetWriteContext, videoImport?: VideoImportOptions) {
  const context = captured ?? await captureAssetWriteContext(projectId)
  context.assertCurrent()
  if (videoImport) return importVideo(context, bytes, fileName, contentType, meta, videoImport)
  const hash = crypto.createHash('sha256').update(bytes).digest('hex')
  const stored = await withUploadIdentity(context, hash, async () => {
    const legacy = await reuseStoredUpload(context, bytes.byteLength, hash, contentType, meta)
    return legacy ?? publish(context, fileName, contentType, meta, hash, target => fs.writeFileSync(target, bytes, { flag: 'wx' }))
  })
  return uploadReceipt(stored, context)
}

async function commitSnapshot(context: AssetWriteContext, snapshot: string, fileName: string, contentType: string, meta: JsonRecord) {
  const hash = await contentHashForFile(snapshot)
  const stat = await fs.promises.stat(snapshot)
  return withUploadIdentity(context, hash, async () => {
    const legacy = await reuseStoredUpload(context, stat.size, hash, contentType, meta)
    return legacy ?? publish(context, fileName, contentType, meta, hash, target => {
      retryOnSharingViolation(() => fs.linkSync(snapshot, target))
      // 立刻摘掉暂存名，以免延迟改变 ctime 让并发的同内容导入认不出这份。
      try { fs.unlinkSync(snapshot) } catch { /* 交给暂存目录清理 */ }
    })
  })
}

/** 原件只复制一次。校验、转换和最终发布用同一份私有快照，撤销时不发布半成品。 */
async function importVideo(
  context: AssetWriteContext, source: Buffer | string, fileName: string, contentType: string,
  meta: JsonRecord, options: VideoImportOptions, onCopyProgress?: AssetCopyProgress,
) {
  reapAbandonedUploadStaging(context.root)
  return withVideoImportScratchDir({ projectRoot: context.root }, context.signal, async (directory, signal) => {
    const snapshot = path.join(directory, 'source')
    const scoped: AssetWriteContext = {
      ...context, signal,
      assertCurrent() {
        signal.throwIfAborted()
        context.assertCurrent()
      },
    }
    try {
      if (typeof source === 'string') await copyFileWithProgress(source, snapshot, onCopyProgress)
      else await fs.promises.writeFile(snapshot, source, { flag: 'wx', signal })
      scoped.assertCurrent()
      const original = await inspectVideoForImport(snapshot, fileName, signal)
      let playback = null
      if (original.verdict === 'decodable') {
        try {
          playback = await normalizeToPlayableMp4(original, fileName, directory, { signal, onProgress: options.onProgress })
        } catch (error) {
          scoped.assertCurrent()
          logWarn('assets', 'video-normalize-failed-import-original', undefined, error)
        }
      }
      scoped.assertCurrent()
      const stored = await commitSnapshot(scoped, snapshot, fileName, contentType, meta)
      let receipt = stored
      if (playback) {
        try {
          receipt = await commitSnapshot(scoped, playback.outputPath, playableMp4FileName(fileName), 'video/mp4', {
            ...meta, playbackNormalizedFrom: playback.reason, originalRelativePath: stored.data.relativePath,
          })
        } catch (error) {
          scoped.assertCurrent()
          logWarn('assets', 'video-playback-copy-failed', undefined, error)
        }
      }
      return await uploadReceipt(receipt, scoped, original)
    } catch (error) {
      if (signal.aborted) throw new BoundedProcessError('cancelled')
      throw error
    }
  })
}

export async function persistUploadFile(
  projectId: string,
  source: string,
  fileName: string,
  contentType: string,
  meta: JsonRecord,
  captured?: AssetWriteContext,
  onCopyProgress?: AssetCopyProgress,
  videoImport?: VideoImportOptions,
) {
  const context = captured ?? await captureAssetWriteContext(projectId)
  context.assertCurrent()
  if (videoImport) return importVideo(context, source, fileName, contentType, meta, videoImport, onCopyProgress)
  reapAbandonedUploadStaging(context.root)
  const staging = createUploadStagingDirSync(context.root)
  const snapshot = path.join(staging, 'content')
  try {
    await copyFileWithProgress(source, snapshot, onCopyProgress)
    const stored = await commitSnapshot(context, snapshot, fileName, contentType, meta)
    return await uploadReceipt(stored, context)
  } finally {
    await removeScratchAfterUse(staging)
  }
}
