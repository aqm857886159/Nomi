import { getDesktopBridge } from '../../../desktop/bridge'
import { hostedAssetUrl, type WorkbenchAssetDto } from '../../api/assetUploadApi'
import { assetKindOf, type AssetKind } from '../../assets/assetTypes'
import { AssetImportError, unwrapAssetImportResult } from '../../../../electron/shared/contracts/assetImportResult'
import type { GenerationNodeResult } from '../model/generationCanvasTypes'
import { readMediaDimensions, type MediaDimensions } from '../nodes/nodeSizing'
import { awaitMediaTransfer, describePhaseSilence } from './generationPhaseDeadline'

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

export type RemoteMediaSaveRequest = Readonly<{ projectId: string; url: string; expectedKind: AssetKind; ownerNodeId: string | null }>
export type SavedRemoteMedia = Readonly<{ projectId: string; sourceUrl: string; asset: WorkbenchAssetDto }>

/** 本次运行里每条地址只下一遍：正在下的并进去，下成的直接给，失败的删掉让下次再试。 */
const saves = new Map<string, Promise<WorkbenchAssetDto>>()
const savedListeners = new Set<(saved: SavedRemoteMedia) => void>()

/** 存好一条就通知一次，谁发起的都一样；把节点结果换成本机地址的只有 resultMediaBackfillBridge 一家。 */
export function subscribeRemoteMediaSaved(listener: (saved: SavedRemoteMedia) => void): () => void {
  savedListeners.add(listener)
  return () => { savedListeners.delete(listener) }
}

async function downloadRemoteMedia({ projectId, url, expectedKind, ownerNodeId }: RemoteMediaSaveRequest): Promise<WorkbenchAssetDto> {
  const importRemoteUrl = getDesktopBridge()?.assets?.importRemoteUrl
  if (!importRemoteUrl) throw new AssetImportError({ code: 'capability_execution_failed', reason: 'import-failed' })
  // 落盘关口按 expectedKind 核字节：记着是视频，下载到的就得是视频（V-1213）。
  const asset = unwrapAssetImportResult(await awaitMediaTransfer(
    importRemoteUrl({ projectId, url, kind: 'generated', expectedKind, ownerNodeId }),
    (waitedMs) => new Error(describePhaseSilence('finalizing', waitedMs)),
  )) as WorkbenchAssetDto
  const localUrl = hostedAssetUrl(asset)
  if (!localUrl || isRemoteHttpUrl(localUrl)) throw new AssetImportError({ code: 'capability_execution_failed', reason: 'import-failed' })
  return asset
}

/** 把一条网页素材存进项目。打开项目补存、生成收尾、导出都走这里；存不下来就抛，怎么说由调用方定。 */
export async function saveRemoteMedia(request: RemoteMediaSaveRequest): Promise<WorkbenchAssetDto> {
  const key = `${request.projectId}\n${request.url}`
  let save = saves.get(key)
  if (!save) {
    save = downloadRemoteMedia(request)
    saves.set(key, save)
    save.catch(() => saves.delete(key))
  }
  const asset = await save
  for (const listener of savedListeners) listener({ projectId: request.projectId, sourceUrl: request.url, asset })
  return asset
}

/** 测试专用：忘掉本次运行存过的地址。 */
export function resetRemoteMediaSavesForTests(): void {
  saves.clear()
}

/**
 * 确保一个生成结果的 url 落到本地。已是 nomi-local / 无 url → 原样返回（no-op）。
 * http(s) → 用 projectId 下载落盘，成功换成本地 url 并把原 CDN 留进 providerUrl；
 * 失败（URL 已过期 / 网络 / 无桌面环境）→ 保持原样，绝不阻断生成或加载（播放守卫会诚实报错）。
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
  const remoteUrl = String(result.url)
  try {
    const asset = await saveRemoteMedia({ projectId: trimmedProjectId, url: remoteUrl, expectedKind, ownerNodeId: nodeId })
    if (result.type === 'image' || result.type === 'video') {
      const dimensions = readMediaDimensions(asset.data?.width, asset.data?.height)
      if (dimensions) onMediaDimensions?.(dimensions)
    }
    return {
      ...result,
      url: hostedAssetUrl(asset),
      // 原始 CDN 留进 providerUrl（若尚无）：vendor 侧可直用、留作诊断，但绝不再当播放主源。
      providerUrl: result.providerUrl || remoteUrl,
      ...(asset.id ? { assetId: asset.id } : {}),
    }
  } catch {
    // 本地化失败绝不冒泡：新生成时 URL 还新鲜、几乎必成；存量隔天可能已过期救不回，
    // 那就保持原样，由播放守卫说人话（「视频代理返回 4xx」），而不是让整轮生成/加载失败。
    return result
  }
}
