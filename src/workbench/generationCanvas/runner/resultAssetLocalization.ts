import i18n from '../../../i18n'
import { getDesktopBridge } from '../../../desktop/bridge'
import { hostedAssetCanvasPreview, hostedAssetUrl, type WorkbenchAssetDto } from '../../api/assetUploadApi'
import { assetKindOf, type AssetKind } from '../../assets/assetTypes'
import { AssetImportError, unwrapAssetImportResult, type AssetImportFailure, type RemoteLinkOf } from '../../../../electron/shared/contracts/assetImportResult'
import { PROVIDER_MEDIA_BYTE_CAP } from '../../../../electron/shared/assets/providerMediaRetrievalBudget'
import type { CanvasPreviewFields } from '../../../../electron/shared/canvas/canvasMediaPreview'
import type { GenerationNodeResult } from '../model/generationCanvasTypes'
import { readMediaDimensions, type MediaDimensions } from '../nodes/nodeSizing'
import { awaitMediaTransfer } from './generationPhaseDeadline'

// 「厂商临时 URL 绝不落进 result.url」的结构闸 + 存量抢救，共用的领域逻辑。
//
// 根因：主进程 localizeTaskAsset 只在 projectId 有值时把厂商产物下载成本地 nomi-local 资产；
// projectId 缺失的时序窗口（runtime.ts / taskResultQuery.ts 的三处 else 分支）会把厂商返回的
// 临时 CDN 直链原样当成品返回 → 被 addNodeResult 写进项目文件 → 隔天/过段时间 CDN 过期 →
// 播放时 4xx/超时 → 纯灰壳（症状「生成的视频过段时间打开播不了」）。
//
// 渲染层这道「最后一道防线」用的是运行提交时固定的项目身份（调用方显式传入），绝不读「当前打开的
// 项目」——结果只落回它所属的项目。主进程有值时已本地化（result.url 已是 nomi-local → 这里判定为
// 非 http → 立即原样返回，零开销 no-op），只有主进程漏了才真正补一次。这是同一职责的两道防线，
// 不是并行版：职责单一——result.url 必须落地。
export function isRemoteHttpUrl(url: string | undefined | null): boolean {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim())
}

/** linkOf：刚生成出来的新结果一定真下；项目里已经在用的引用先认存过的那份（主进程按磁盘上的记录找）。 */
export type RemoteMediaSaveRequest = Readonly<{ projectId: string; url: string; expectedKind: AssetKind; ownerNodeId: string | null; linkOf: RemoteLinkOf }>
export type SavedRemoteMedia = Readonly<{ projectId: string; sourceUrl: string; kind: AssetKind; asset: WorkbenchAssetDto }>

const saveKey = ({ projectId, url }: Pick<RemoteMediaSaveRequest, 'projectId' | 'url'>) => `${projectId}\n${url}`
/** 正在下的：同一条地址并进同一次。下成了就不记在这里——存成了哪个文件，只认磁盘。 */
const saves = new Map<string, Promise<WorkbenchAssetDto>>()
/** 每条地址上一次没存成的原因。播放处先看它：节点滚出去再滚回来、播放头自己走过，都不该再下一遍。 */
const failures = new Map<string, MissingMediaReason>()
const savedListeners = new Set<(saved: SavedRemoteMedia) => void>()

/** 存好一条就通知一次，谁发起的都一样；把节点结果换成本机地址的只有 resultMediaBackfillBridge 一家。 */
export function subscribeRemoteMediaSaved(listener: (saved: SavedRemoteMedia) => void): () => void {
  savedListeners.add(listener)
  return () => { savedListeners.delete(listener) }
}

export type MissingMediaReason = AssetImportFailure['reason'] | 'file-missing'

export function missingMediaReason(error: unknown): MissingMediaReason {
  return error instanceof AssetImportError ? error.reason : 'import-failed'
}

/**
 * 素材为什么不在本机 + 怎么办，一句话。导出和播放都从这里拿，同一条链接不会有两种说法。
 * notStarted：导出这类要先点名的，给出是哪几段、在不在画布上；不给就是「眼前这段播不了」。
 * mixed：同一个原因、一起说的几段里，几种素材都有，或有的在画布上有的不在。
 */
export function describeMissingMedia(reason: MissingMediaReason, kind: AssetKind | 'mixed', notStarted?: { names: string; onCanvas: boolean | 'mixed' }): string {
  const say = (key: string, words?: Record<string, unknown>) => i18n.t(`runtime.export.media.${key}`, words)
  const replace = !notStarted ? 'replace' : notStarted.onCanvas === 'mixed' ? 'replaceSomewhere' : notStarted.onCanvas ? 'replaceOnCanvas' : 'replaceOnTimeline'
  return say(notStarted ? 'notStarted' : reason === 'link-unreachable' ? 'cannotPlayNow' : 'cannotPlay', {
    cause: say(reason, {
      of: notStarted ? say('of', { names: notStarted.names }) : say('ofThisClip'),
      kind: kind === 'mixed' ? say('anyKind') : i18n.t(`runtime.modelCatalog.kind.${kind}`),
      limit: PROVIDER_MEDIA_BYTE_CAP / 1024 / 1024,
    }),
    fix: say(reason === 'link-unreachable' ? 'checkNetwork' : reason === 'no-disk-space' ? 'freeSpace' : replace),
  })
}

async function downloadRemoteMedia({ projectId, url, expectedKind, ownerNodeId, linkOf }: RemoteMediaSaveRequest): Promise<WorkbenchAssetDto> {
  const importRemoteUrl = getDesktopBridge()?.assets?.importRemoteUrl
  if (!importRemoteUrl) throw new AssetImportError({ code: 'capability_execution_failed', reason: 'import-failed' })
  // 落盘关口按 expectedKind 核字节：记着是视频，下载到的就得是视频（V-1213）。
  const asset = unwrapAssetImportResult(await awaitMediaTransfer(
    importRemoteUrl({ projectId, url, kind: 'generated', expectedKind, ownerNodeId, linkOf }),
    () => new AssetImportError({ code: 'capability_execution_failed', reason: 'link-unreachable' }),
  )) as WorkbenchAssetDto
  const localUrl = hostedAssetUrl(asset)
  if (!localUrl || isRemoteHttpUrl(localUrl)) throw new AssetImportError({ code: 'capability_execution_failed', reason: 'import-failed' })
  return asset
}

/** 把一条网页素材存进项目。打开项目补存、生成收尾、导出都走这里；存不下来就抛，怎么说由调用方定。 */
export async function saveRemoteMedia(request: RemoteMediaSaveRequest): Promise<WorkbenchAssetDto> {
  const key = saveKey(request)
  // 已有的引用可以并进正在下的新结果；反过来不行——那次拿到的可能是同一地址以前的内容。
  const inFlight = (linkOf: RemoteLinkOf) => `${key}\n${linkOf}`
  let save = saves.get(inFlight('new-result')) ?? saves.get(inFlight(request.linkOf))
  if (!save) {
    failures.delete(key)
    save = downloadRemoteMedia(request)
    saves.set(inFlight(request.linkOf), save)
    const done = () => { saves.delete(inFlight(request.linkOf)) }
    save.then(done, (error) => {
      done()
      failures.set(key, missingMediaReason(error))
    })
  }
  const asset = await save
  for (const listener of savedListeners) listener({ projectId: request.projectId, sourceUrl: request.url, kind: request.expectedKind, asset })
  return asset
}

/** 上一次没存成是为什么；没试过、正在存、已经存好都没有。 */
export function lastSaveFailure(request: Pick<RemoteMediaSaveRequest, 'projectId' | 'url'>): MissingMediaReason | undefined {
  return failures.get(saveKey(request))
}

/** 测试专用：忘掉本次运行正在下的和没存成的。 @internal 只给测试用 */
export function resetRemoteMediaSavesForTests(): void {
  saves.clear()
  failures.clear()
}

/**
 * 存好了：结果换成本机那份。地址、小图、时长一起从同一张落盘回执来，不会地址换了、别的还是旧的。
 * 图 / 视频的旧小图和旧事实先去掉——网页封面和源一起过期；声音 / 3D 没有派生预览，原有的封面留着。
 * 原始 CDN 留进 providerUrl（若尚无）：vendor 侧可直用、留作诊断，但绝不再当播放主源。
 */
export function relocalizedResult(result: GenerationNodeResult, asset: WorkbenchAssetDto): GenerationNodeResult | null {
  const url = hostedAssetUrl(asset)
  if (!url || url === result.url) return null
  return {
    ...withCanvasPreview(result, hostedAssetCanvasPreview(asset, result.type)),
    url,
    providerUrl: result.providerUrl || result.url,
    ...(asset.id ? { assetId: asset.id } : {}),
  }
}

export function withCanvasPreview(result: GenerationNodeResult, fields: CanvasPreviewFields): GenerationNodeResult {
  if (result.type !== 'image' && result.type !== 'video') return { ...result, ...fields }
  const { thumbnailUrl: oldPreview, previewState: _staleState, ...rest } = result
  // A saved mention can still name the previous preview. Keep the association
  // on this result version when its display preview or storage ID changes.
  if (result.type === 'image' && oldPreview && oldPreview !== result.url && oldPreview !== fields.thumbnailUrl) {
    const referenceAliases = [...new Set([...(rest.referenceAliases ?? []), oldPreview])]
    return { ...rest, ...fields, referenceAliases }
  }
  return { ...rest, ...fields }
}

/**
 * 确保一个生成结果的 url 落到本地。已是 nomi-local / 无 url → 原样返回（no-op）。
 * http(s) → 用 projectId 下载落盘，成功换成本地 url 并把原 CDN 留进 providerUrl；
 * 失败（URL 已过期 / 网络 / 无桌面环境）→ 保持原样，绝不阻断生成或加载（放到它时播放守卫说真原因）。
 * 主进程一直没有回音（2026-09-28 那种挂住）同样算失败：最多等一次媒体传输那么久，到点保持原样返回——
 * 「绝不阻断」要对「永远不返回」也成立，否则生成收尾、打开项目时的存量抢救都会跟着卡死在这里。
 */
export async function localizeRemoteResultUrl(
  result: GenerationNodeResult,
  projectId: string,
  nodeId: string,
  onMediaDimensions?: (dimensions: MediaDimensions) => void,
): Promise<GenerationNodeResult> {
  if (!isRemoteHttpUrl(result.url)) return result
  const trimmedProjectId = String(projectId || '').trim()
  if (!trimmedProjectId) return result // 无项目可落（headless/首启窗口）→ 交给调用方，不硬塞
  // 不是媒体结果就不落。
  const expectedKind = assetKindOf(result.type)
  if (!expectedKind) return result
  try {
    const asset = await saveRemoteMedia({ projectId: trimmedProjectId, url: String(result.url), expectedKind, ownerNodeId: nodeId, linkOf: 'new-result' })
    if (result.type === 'image' || result.type === 'video') {
      const dimensions = readMediaDimensions(asset.data?.width, asset.data?.height)
      if (dimensions) onMediaDimensions?.(dimensions)
    }
    return relocalizedResult(result, asset) ?? result
  } catch {
    // 本地化失败绝不冒泡：新生成时 URL 还新鲜、几乎必成；存量隔天可能已过期救不回，
    // 那就保持原样，由播放守卫照 lastSaveFailure 说真原因，而不是让整轮生成/加载失败。
    return result
  }
}
