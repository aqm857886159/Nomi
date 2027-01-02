import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { assertInsideWorkspace } from '../workspace/workspacePaths'
import { isJsonRecord, type JsonRecord } from '../jsonUtils'
import { boundedPngBytes, isStoredAssetPreviewPath, readBoundedPngSize } from './assetPreview'
import { contentHashForFile, hashSnapshot, needsPngFrameCheck, readAssetHeader } from './assetBytes'
import { assertAdmitted, assertNativeImportAdmitted } from './assetImportAdmission'
import { MediaImportRejectedError } from '../shared/contracts/mediaImportPolicy'
import { projectDirById } from '../projects/repository'
import { assetBucketFromMeta, localAssetUrl, stableAssetId } from './assetPaths'
import { storedAssetFileParts, uniqueAssetPath, type ProjectAssetSource } from './storedAssetFile'
import { broadcastAssetsUpdated } from './assetEvents'
import { captureAssetWriteContext, type AssetWriteContext } from './assetWriteContext'
import { copyFileWithProgress, type AssetCopyProgress } from './assetImportProgress'
import { isAtomicTempFilePath, writeJsonFileAtomic, writeJsonFileAtomicAsync } from '../jsonFile'
import { createUploadStagingDirSync, reapAbandonedUploadStaging, removeScratchAfterUse, type VerifyStagedFile } from './scratchCleanup'
import { publishStagedFile, safeUnlink, STAGED_PUBLISH_COPY } from './publishStagedFile'
import { finalizeAssetMeta, reconcileReuse } from './assetSourceEvidence'
import { isGeneratedAssetMeta, type VerifiedStagedAsset } from './generatedAssetStaging'
import { inspectMediaDecode, type DecodeVerdict } from './generatedMediaDecode'
import { inspectVideoForImport, normalizeToPlayableMp4, playableMp4FileName, withVideoImportScratchDir } from './videoImportNormalize'
import { logWarn } from '../logging/logger'
import { providerMediaSaveFailure } from './providerMediaFetch'
import { BoundedProcessError } from '../export/mediaProbe'
import { desktopT } from '../desktopStrings'
import { AssetImportError } from '../shared/contracts/assetImportResult'

export { contentHashForFile } from './assetBytes'

export function isContentAddressedUpload(meta: unknown): boolean {
  return isJsonRecord(meta) && ['upload', 'imported', 'local'].includes(String(meta.kind || '').toLowerCase())
}

function localPng(contentType: string, meta: JsonRecord): boolean {
  return contentType === 'image/png' && isJsonRecord(meta.sourceEvidence) && meta.sourceEvidence.source === 'user'
}

export function storedAssetRecord(projectId: string, absolutePath: string, fileName: string, contentType: string, meta: JsonRecord, contentHash: string, context?: AssetWriteContext) {
  // Authorization belongs before publication/reuse. Reading the record can still fail.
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

type PublicationFiles = { meta: JsonRecord } & ({ stagedPath: string; verify?: VerifyStagedFile; keepStaged?: boolean } | { bytes: Buffer })
type PreparedUpload = PublicationFiles & {
  fileName: string
  contentType: string
  hash: string
  size: number
}

// Check the bound storage location before reuse and again when publishing after async work.
function uploadFolders(context: AssetWriteContext, hash: string) {
  const imported = path.join(context.root, 'assets', 'imported')
  const hashDirectory = path.join(imported, 'sha256')
  const directory = assertInsideWorkspace(context.root, path.join(hashDirectory, hash))
  return { imported, hashDirectory, directory }
}

function uploadPath(context: AssetWriteContext, { fileName, contentType, hash, meta }: PreparedUpload) {
  if (!isContentAddressedUpload(meta)) {
    return uniqueAssetPath(context.projectId, fileName, contentType, assetBucketFromMeta(meta), context).absolutePath
  }
  const { directory } = uploadFolders(context, hash)
  fs.mkdirSync(directory, { recursive: true })
  const { stem, ext } = storedAssetFileParts(fileName, contentType)
  // 原件不能占用预览的保留名称，否则素材库和重开恢复都会过滤掉它。
  const base = isStoredAssetPreviewPath(stem + ext) ? stem.replace(/\./g, '_') : stem
  let target = path.join(directory, base + ext)
  for (let index = 2; fs.existsSync(target) || fs.existsSync(`${target}.meta`); index += 1) {
    target = path.join(directory, `${base}-${index}${ext}`)
  }
  return target
}

type PublishedFile = { file: string; owned: fs.BigIntStats; data?: string | Buffer }
const unpublishedAssets = new Set<string>()

export function isUnpublishedUpload(projectId: string, relativePath: string): boolean {
  return unpublishedAssets.has(localAssetUrl(projectId, relativePath))
}

// Called only in the serialized commit section, after authorization and all reuse lookups.
async function publish(context: AssetWriteContext, upload: PreparedUpload | PreparedGeneratedOriginal, created: PublishedFile[], hidden?: Set<string>) {
  function writeNewFile(file: string, data: string | Buffer) {
    // An exclusive open proves ownership even if the first write runs out of space.
    const fd = fs.openSync(file, 'wx')
    try { fs.writeFileSync(fd, data) } finally {
      // ENOSPC 也可能只写入一部分。关闭前记住实际写下的文件，回滚时不能只认名字。
      try { created.push({ file, data, owned: fs.fstatSync(fd, { bigint: true }) }) }
      finally { fs.closeSync(fd) }
    }
  }
  async function writeFiles(target: string, files: PublicationFiles) {
    writeNewFile(`${target}.meta`, JSON.stringify(files.meta))
    if ('bytes' in files) {
      context.importCapacity?.track('original', target)
      return writeNewFile(target, files.bytes)
    }
    // Once staging is complete the bytes are in statfs, including throughout the rename and preview work.
    const capacity = context.importCapacity
    capacity?.written(files.stagedPath)
    const publicationCopy = files.keepStaged && capacity ? path.join(path.dirname(files.stagedPath), STAGED_PUBLISH_COPY) : undefined
    if (publicationCopy && capacity) {
      const { size } = await fs.promises.stat(files.stagedPath)
      await assertAdmitted(context.projectId, String(files.meta.originalName ?? path.basename(target)), String(files.meta.contentType),
        size, 'project-storage', undefined, { capacity, writeBytes: size, part: 'retained-copy' })
      capacity.track('retained-copy', publicationCopy)
    }
    const owned = await publishStagedFile(files.stagedPath, target, {
      keepStaged: files.keepStaged,
      beforePublish: () => {
        context.signal?.throwIfAborted()
        context.assertCurrent()
        files.verify?.(files.stagedPath)
      },
      verifyTarget: files.verify,
    })
    if (publicationCopy) capacity?.written(publicationCopy)
    created.push({ file: target, owned })
  }
  if ('publish' in upload) return await upload.publish(writeFiles)
  const { contentType, hash, meta } = upload
  const target = uploadPath(context, upload)
  if (hidden) {
    const url = localAssetUrl(context.projectId, path.relative(context.root, target).replace(/\\/g, '/'))
    hidden.add(url)
    unpublishedAssets.add(url)
  }
  const storedMeta = { ...meta, contentHash: hash, contentType }
  await writeFiles(target, { ...upload, meta: storedMeta })
  return storedAssetRecord(context.projectId, target, path.basename(target), contentType, storedMeta, hash, context)
}

async function findStoredUpload(context: AssetWriteContext, size: number, hash: string, incoming: JsonRecord) {
  const { imported, hashDirectory } = uploadFolders(context, hash)
  const walk = async (directory: string): Promise<string | null> => {
    context.signal?.throwIfAborted()
    let entries: fs.Dirent[]
    try { entries = await fs.promises.readdir(directory, { withFileTypes: true }) }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error }
    for (const entry of entries) {
      context.signal?.throwIfAborted()
      if (entry.name.endsWith('.meta') || isAtomicTempFilePath(entry.name)) continue
      // 只用散列目录缩小候选范围。同桶仍核内容和来源，旧日期目录仍按原规则找。
      if (directory === hashDirectory && entry.isDirectory() && /^[0-9a-f]{64}$/.test(entry.name) && entry.name !== hash) continue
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
      const candidateHash = cached ? String(meta.contentHash) : await contentHashForFile(absolutePath, context.signal)
      const afterHash = await fs.promises.stat(absolutePath)
      context.signal?.throwIfAborted()
      if (afterHash.size !== stat.size || afterHash.mtimeMs !== stat.mtimeMs || afterHash.ctimeMs !== stat.ctimeMs) continue
      if (!cached) {
        context.assertCurrent()
        try {
          writeJsonFileAtomic(`${absolutePath}.meta`, {
            ...meta, contentHash: candidateHash, contentHashSize: stat.size, contentHashMtime: stat.mtimeMs, contentHashCtime: stat.ctimeMs,
          })
        } catch {
          // A hash cache is optional; a read-only/low-space sidecar must not
          // reject valid media. Identity/cancellation checks stay outside.
        }
      }
      // 同字节但来源对不上的那条不复用（reconcileReuse）：接着找，找不到就另起一条。
      if (candidateHash === hash && reconcileReuse(meta, incoming).reuse) return absolutePath
    }
    return null
  }
  return walk(imported)
}

async function reuseStoredUpload(context: AssetWriteContext, { size, hash, contentType, meta: incoming }: PreparedUpload) {
  if (!isContentAddressedUpload(incoming)) return null
  const found = await findStoredUpload(context, size, hash, incoming)
  if (!found) return null
  assertInsideWorkspace(context.root, found)
  const metaPath = assertInsideWorkspace(context.root, `${found}.meta`)
  const meta: unknown = JSON.parse(await fs.promises.readFile(metaPath, 'utf8'))
  if (!isJsonRecord(meta) || !isContentAddressedUpload(meta) || meta.originalRelativePath !== incoming.originalRelativePath) return null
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
  try {
    await writeJsonFileAtomicAsync(`${absolutePath}.meta`, next)
    return next
  } catch {
    // 补来源是附加事实：只读 / 空间不足时不能因此拒掉一次合法导入，旧记录照旧复用。
    return meta
  }
}

type StoredAsset = ReturnType<typeof storedAssetRecord>
export type WritePairedOriginal = (target: string, staged: VerifiedStagedAsset) => Promise<void>
type PreparedGeneratedOriginal = { hash: string; publish: (write: WritePairedOriginal) => Promise<StoredAsset> }
const pendingUploads = new Map<string, Promise<unknown>>()

// Overlapping groups wait on all shared identities before reuse checks or publication.
function commitUploads<T>(context: AssetWriteContext, uploads: readonly { hash: string }[],
  write: (created: PublishedFile[], hidden: Set<string>) => Promise<T>): Promise<T> {
  const keys = uploads.map(({ hash }) =>
    `${context.root}:${context.binding.immutableProjectUuid}:${context.binding.projectGeneration}:${hash}`)
  const result = Promise.allSettled(keys.map(key => pendingUploads.get(key))).then(async () => {
    context.assertCurrent()
    context.signal?.throwIfAborted()
    const created: PublishedFile[] = []
    const hidden = new Set<string>()
    try {
      const receipt = await write(created, hidden)
      for (const url of hidden) unpublishedAssets.delete(url)
      if (created.length) broadcastAssetsUpdated(context.projectId)
      return receipt
    } catch (error) {
      for (const { file, owned, data } of created.reverse()) await safeUnlink(file, owned, data)
      throw error
    } finally {
      for (const url of hidden) unpublishedAssets.delete(url)
    }
  }).finally(() => {
    for (const key of keys) if (pendingUploads.get(key) === result) pendingUploads.delete(key)
  })
  for (const key of keys) pendingUploads.set(key, result)
  return result
}

function commitUpload(context: AssetWriteContext, original: PreparedUpload | PreparedGeneratedOriginal, playback?: PreparedUpload) {
  return commitUploads(context, playback ? [original, playback] : [original], async created => {
    const existing = 'publish' in original ? null : await reuseStoredUpload(context, original)
    // A playback copy can only be reused with the same already stored original.
    const linked = (copy: PreparedUpload, source: StoredAsset) => ({
      ...copy, meta: { ...copy.meta, originalRelativePath: source.data.relativePath },
    })
    const reused = playback && existing ? await reuseStoredUpload(context, linked(playback, existing)) : null
    context.assertCurrent()
    context.signal?.throwIfAborted()
    if (existing && (reused || !playback)) return { source: existing, receipt: reused ?? existing }
    const source = existing ?? await publish(context, original, created)
    const receipt = playback ? await publish(context, linked(playback, source), created) : source
    return { source, receipt }
  })
}

async function uploadReceipt(stored: StoredAsset, context: AssetWriteContext, original?: DecodeVerdict) {
  const { absolutePath, size, contentType } = stored.data
  if (!contentType.startsWith('video/')) return stored
  // 已发布的原片只补诊断。停止解码不能撤销入库，项目切换和非取消错误仍须拒绝。
  const { signal } = context
  const verdict = original ?? await inspectMediaDecode({ kind: 'video', stagedPath: absolutePath, byteLength: size, contentType, signal })
    .catch(error => {
      if (!signal?.aborted || error !== signal.reason) throw error
      return undefined
    })
  context.assertCurrent()
  if (verdict?.verdict === 'decodable') return stored
  const message = !verdict || verdict.verdict === 'unverified' ? 'assets.unverifiedVideo'
    : verdict.reason === 'incomplete_video' ? 'assets.partialVideo' : 'assets.unreadableVideo'
  return { ...stored, warning: desktopT(message, { name: stored.name }) }
}

export type VideoImportOptions = { onProgress?: (ratio: number) => void }

export async function persistUploadBytes(projectId: string, bytes: Buffer, fileName: string, contentType: string, meta: JsonRecord, captured?: AssetWriteContext, videoImport?: VideoImportOptions, emptyPng = false) {
  const context = captured ?? await captureAssetWriteContext(projectId)
  context.assertCurrent()
  if (videoImport) return importVideo(context, bytes, fileName, contentType, meta, videoImport)
  if (localPng(contentType, meta) && (emptyPng || needsPngFrameCheck(bytes))) {
    return persistUploadSnapshot(context, bytes, fileName, contentType, meta, undefined, emptyPng)
  }
  const hash = crypto.createHash('sha256').update(bytes).digest('hex')
  const { receipt } = await commitUpload(context, {
    fileName, contentType, meta, hash, size: bytes.byteLength, bytes,
  })
  return uploadReceipt(receipt, context)
}

// 助手的文件可能仍在录制。流中检查不反复查容量，私有快照与转码副本各自在发布前按真实字节准入。
function stageSource(context: AssetWriteContext, source: string, snapshot: string, fileName: string, contentType: string, onProgress?: AssetCopyProgress) {
  const capacity = context.importCapacity
  capacity?.track('original', snapshot)
  return copyFileWithProgress(source, snapshot, onProgress, context.signal, context.checkUpload?.bind(null, fileName, contentType),
    context.nativeSource?.stat, capacity ? (size) => assertAdmitted(context.projectId, fileName, contentType, size, "project-storage",
      undefined, { capacity, writeBytes: size }) : undefined)
}

async function prepareSnapshot(
  snapshot: string, fileName: string, contentType: string, meta: JsonRecord, context: AssetWriteContext,
  { emptyPng, verify }: { emptyPng?: boolean | Promise<boolean>; verify?: VerifyStagedFile } = {},
): Promise<PreparedUpload> {
  const { signal } = context
  signal?.throwIfAborted()
  verify?.(snapshot)
  const { size } = await fs.promises.stat(snapshot)
  context.checkUpload?.(fileName, contentType, size, await readAssetHeader(snapshot))
  const png = localPng(contentType, meta)
  const { hash, checkFrame } = await hashSnapshot(snapshot, signal, png)
  let confirm = checkFrame
  if (png && !confirm && boundedPngBytes(size)) {
    // A pre-copy preview is a hint only. Library imports without a card have no early decoder.
    if (emptyPng !== undefined) confirm = await emptyPng
    else {
      const inspected = await readBoundedPngSize(snapshot, signal).catch(() => undefined)
      if (inspected === 'empty') confirm = true
      else if (inspected) meta = { ...meta, ...inspected }
    }
    signal?.throwIfAborted()
  }
  if (confirm) {
    // Only the decoder can reject the exact staged original, before either reuse or publication.
    const verdict = await inspectMediaDecode({ kind: 'image', stagedPath: snapshot, byteLength: size, contentType, signal })
    signal?.throwIfAborted()
    if (verdict.verdict === 'undecodable') throw new MediaImportRejectedError({ reason: 'decode-failed' }, fileName)
  }
  verify?.(snapshot)
  return { hash, size, fileName, contentType, meta, stagedPath: snapshot, ...(verify && { verify }) }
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
    // 拷贝和封面回传期间的中止保留调用方的 signal.reason，不翻译成转码进程失败。
    if (typeof source === 'string') await stageSource(scoped, source, snapshot, fileName, contentType, onCopyProgress)
    else {
      scoped.importCapacity?.track('original', snapshot)
      await fs.promises.writeFile(snapshot, source, { flag: 'wx', signal })
    }
    scoped.assertCurrent()
    try {
      const original = await inspectVideoForImport(snapshot, fileName, signal)
      let playback = null
      let keepSource = false
      let playbackNeedsSpace = false
      if (original.verdict === 'decodable') {
        try {
          playback = await normalizeToPlayableMp4(original, fileName, directory, { signal, onProgress: options.onProgress })
        } catch (error) {
          scoped.assertCurrent()
          playbackNeedsSpace = !!scoped.importCapacity && providerMediaSaveFailure(error) === 'no-disk-space'
          // FFmpeg may still have to reopen the input. Publish the original without retiring its scratch name.
          keepSource = error instanceof BoundedProcessError && error.code === 'process_cleanup_failed'
          logWarn('assets', 'video-normalize-failed-import-original', undefined, error)
        }
      }
      scoped.assertCurrent()
      const sourceUpload = await prepareSnapshot(snapshot, fileName, contentType, meta, scoped)
      if (keepSource && 'stagedPath' in sourceUpload) sourceUpload.keepStaged = true
      const derivative = playback ? await prepareSnapshot(playback.outputPath, playableMp4FileName(fileName), 'video/mp4',
        { ...meta, playbackNormalizedFrom: playback.reason }, scoped, { verify: playback.verify }) : undefined
      const { receipt } = await commitUpload(scoped, sourceUpload, derivative)
      // 发布前才受转码取消约束，回执仍核对原项目身份。
      return playbackNeedsSpace
        ? { ...receipt, warning: desktopT('assets.playbackCopyNoSpace', { name: receipt.name }) }
        : await uploadReceipt(receipt, context, original)
    } catch (error) {
      if (signal.aborted) throw new BoundedProcessError('cancelled')
      throw error
    }
  })
}

/** Copy a stored pair without transcoding it or publishing either snapshot early. */
export async function persistPlaybackCopy(context: AssetWriteContext, original: ProjectAssetSource | PreparedGeneratedOriginal, playback: ProjectAssetSource) {
  context.assertCurrent()
  reapAbandonedUploadStaging(context.root)
  const staging = createUploadStagingDirSync(context.root)
  const stage = async (file: ProjectAssetSource, name: 'source' | 'playback') => {
    if (isGeneratedAssetMeta(file.meta)) throw new Error('generated_output_requires_verified_publish')
    const snapshot = path.join(staging, name)
    await stageSource(context, file.absolutePath, snapshot, file.fileName, file.contentType)
    const meta = finalizeAssetMeta({ kind: 'upload', ...file.meta })
    const prepared = await prepareSnapshot(snapshot, file.fileName, file.contentType, meta, context)
    if (name === 'source') {
      const verdict = await inspectMediaDecode({ kind: 'video', stagedPath: snapshot, byteLength: prepared.size,
        contentType: file.contentType, signal: context.signal })
      if (verdict.verdict !== 'decodable') throw new Error('Invalid playback original')
    }
    return prepared
  }
  try {
    const prepared = 'publish' in original ? original : await stage(original, 'source')
    const derivative = await stage(playback, 'playback')
    const { source, receipt } = await commitUpload(context, prepared, derivative)
    return { source, receipt: await uploadReceipt(receipt, context) }
  } finally {
    await removeScratchAfterUse(staging)
  }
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
  emptyPng?: Promise<boolean>,
) {
  const context = captured ?? await captureAssetWriteContext(projectId)
  context.assertCurrent()
  if (videoImport) return importVideo(context, source, fileName, contentType, meta, videoImport, onCopyProgress)
  return persistUploadSnapshot(context, source, fileName, contentType, meta, onCopyProgress, emptyPng)
}

type UploadSetSource = {
  path: string
  fileName: string
  contentType: string
  nativeSource: NonNullable<AssetWriteContext['nativeSource']>
  sha256: string
  meta: JsonRecord
}

/** Checked images publish together; ordinary single-file and paired uploads use the same storage transaction. */
export async function persistUploadFileSet(context: AssetWriteContext, files: readonly UploadSetSource[]): Promise<StoredAsset[]> {
  const capacity = context.importCapacity
  if (!capacity) throw new Error('Upload set requires disk admission')
  reapAbandonedUploadStaging(context.root)
  const staging: string[] = []
  const prepared: PreparedUpload[] = []
  try {
    for (const file of files) {
      context.assertCurrent()
      const { stat, header } = file.nativeSource
      await assertNativeImportAdmitted({
        projectRoot: context.root, fileName: file.fileName, contentType: file.contentType,
        sizeBytes: Number(stat.size), surface: 'asset-library', header, sourceDev: stat.dev,
        capacity, ...(context.signal ? { signal: context.signal } : {}),
      })
      const directory = createUploadStagingDirSync(context.root)
      staging.push(directory)
      const snapshot = path.join(directory, 'content')
      await stageSource({ ...context, nativeSource: file.nativeSource }, file.path, snapshot, file.fileName, file.contentType)
      capacity.written(snapshot)
      const upload = await prepareSnapshot(snapshot, file.fileName, file.contentType, finalizeAssetMeta(file.meta), context)
      if (upload.hash !== file.sha256) {
        throw new AssetImportError({ code: 'capability_execution_failed', reason: 'source-unreadable' })
      }
      prepared.push(upload)
    }
    return await commitUploads(context, prepared, async (created, hidden) => {
      const records: StoredAsset[] = []
      for (const upload of prepared) {
        context.assertCurrent()
        context.signal?.throwIfAborted()
        records.push(await reuseStoredUpload(context, upload) ?? await publish(context, upload, created, hidden))
      }
      context.assertCurrent()
      context.signal?.throwIfAborted()
      return records
    })
  } finally {
    await Promise.all(staging.map(removeScratchAfterUse))
  }
}

async function persistUploadSnapshot(
  context: AssetWriteContext, source: string | Buffer, fileName: string, contentType: string,
  meta: JsonRecord, onCopyProgress?: AssetCopyProgress, emptyPng?: boolean | Promise<boolean>,
) {
  reapAbandonedUploadStaging(context.root)
  const staging = createUploadStagingDirSync(context.root)
  const snapshot = path.join(staging, 'content')
  try {
    if (typeof source === 'string') await stageSource(context, source, snapshot, fileName, contentType, onCopyProgress)
    else {
      context.importCapacity?.track('original', snapshot)
      await fs.promises.writeFile(snapshot, source, { flag: 'wx', signal: context.signal })
    }
    const { receipt } = await commitUpload(context, await prepareSnapshot(snapshot, fileName, contentType, meta, context, { emptyPng }))
    return await uploadReceipt(receipt, context)
  } finally {
    await removeScratchAfterUse(staging)
  }
}
