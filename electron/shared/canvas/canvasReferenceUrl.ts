// 画布参考只读产物与历史，素材编号把原件和派生预览关联在一起。
import { isLocalizableAssetValue } from '../../catalog/assetValueScheme'
import { encodeMention, hasMentions, parsePromptSegments } from '../storyboard/promptMentions'

type ReferenceResult = {
  id?: string
  type?: string
  assetId?: string
  assetRefId?: string
  url?: unknown
  providerUrl?: unknown
  thumbnailUrl?: unknown
  referenceAliases?: readonly string[]
}
export type ResultSource = { result?: ReferenceResult | null; history?: readonly ReferenceResult[] }

/**
 * 参考 URL 白名单：放行「能喂给 vendor（http/https）」或「主进程能物化成公网 URL」的形态，
 * 其余（自定义 scheme、空串）视为无 URL。
 *
 * **可本地化的那一档不在这里手列**，直接问 assetValueScheme（与出站侧同一个判定器，P1 单一真相）：
 * 今天是 `nomi-local://`（抽帧 IPC 的返回值、导入落盘的素材）+ `data:` 内联字节；以后加一种形态，
 * 出站能处理的当天这里就自动认，不会再出现「主进程收得下、渲染层先把它丢了」的裂缝。
 *
 * `data:` 从「被丢掉」改成放行，修的是一条静默丢参考（2026-08-26）：卡片上传/切图/导入在**落盘
 * 失败**时会把 base64 留在 node.result.url（兜底：可持久化、不丢图，见 persistNodeImage）。这类
 * 节点连线当参考时 URL 在此判空 → 参考被悄悄丢掉 → 要么 L3 报「你没连参考」（把原因说反了），
 * 要么按纯文生跑照样扣费。主进程现在会把内联字节物化上传（assetLocalization），这里没有再拦的理由。
 *
 * `blob:` 继续放行是**有意的**：本函数同时喂参考 chip 的显示（referenceSlots 的 fill.url），
 * 而 blob: 正是「还没落盘的即时预览」那一档，拦了它 chip 就空着。它到不了 vendor 也不会静默上路——
 * 主进程在付费守卫前拒发并说清原因（assetValueScheme 判 unreachable）。
 * 裸 `/` 开头曾一并放行，此处删掉：它既不是可达 URL（发给 vendor 必错），也只有开发态的 Vite
 * 根路径下才显示得出来（打包后渲染层不从 http 根提供服务），全仓扫不到任何生产者。
 */
export function asUrl(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (/^https?:\/\//i.test(trimmed) || isLocalizableAssetValue(trimmed)) return trimmed
  return trimmed.startsWith('blob:') ? trimmed : ''
}

/** 从一条 result 取可用 URL：**优先本地持久文件**（nomi-local://）——chip 预览永不腐烂；发送前由
 *  localizeAssetsForVendor 换成 vendor 可达值（sidecar originalUrl 新鲜则零成本直用，过期则用本地字节
 *  重新上传换新链）。providerUrl 只在无本地拷贝时兜底（#4「providerUrl-only 被生成侧丢」仍覆盖）。
 *  旧口径 providerUrl 优先，是「过期临时链发给服务商→报错/无视原图 + chip 加载失败」整类问题的根因
 *  （2026-07-06 根治，docs/plan/2026-07-06-i2i-reference-reliability.md L2）。 */
export function resultUrl(result: ReferenceResult | null | undefined): string {
  return asUrl(result?.url) || asUrl(result?.providerUrl) || asUrl(result?.thumbnailUrl)
}

/** 按 `nodeId` 或 `nodeId:resultId` 引用定位一条 result 的 URL；定位不到 → ''。 */
export function findNodeResultUrl(nodesById: ReadonlyMap<string, ResultSource>, reference: string): string {
  const [nodeId, resultId] = reference.split(':')
  const node = nodesById.get(nodeId)
  if (!node) return ''
  const history = Array.isArray(node.history) ? node.history : undefined
  if (resultId) {
    const result = history?.find((entry) => entry?.id === resultId)
    return resultUrl(result)
  }
  return resultUrl(node.result) || resultUrl(history?.[0])
}

declare const referenceAssetId: unique symbol
export type ReferenceAssetId = string & { readonly [referenceAssetId]: true }

type AssetNode = ResultSource & { id: string }
export type ReferenceAssetIndex = Readonly<{
  identify: (address: string) => ReferenceAssetId | undefined
  original: (id: ReferenceAssetId) => string | undefined
  isPreview: (address: string) => boolean
  isAmbiguous: (address: string) => boolean
  /** 这张卡现在显示的是哪一张图。 */
  ofNode: (node: AssetNode) => ReferenceAssetId | undefined
  /** 素材编号换成这张图在画布上唯一的那个编号。 */
  canonical: (id: ReferenceAssetId) => ReferenceAssetId
}>

const referenceAssetsByGraph = new WeakMap<readonly AssetNode[], ReferenceAssetIndex>()

export const storedReferenceAssetId = (assetId: string): ReferenceAssetId => ('asset:' + assetId) as ReferenceAssetId

function resultAssetId(nodeId: string, result: ReferenceResult): ReferenceAssetId | undefined {
  if (result.assetId) return storedReferenceAssetId(result.assetId)
  if (result.assetRefId) return ('asset-ref:' + result.assetRefId) as ReferenceAssetId
  if (result.id) return ('result:' + JSON.stringify([nodeId, result.id])) as ReferenceAssetId
}

function nodeReferenceAssetId(node: AssetNode): ReferenceAssetId | undefined {
  const result = resultUrl(node.result) ? node.result : node.history?.[0]
  return result ? resultAssetId(node.id, result) : undefined
}

/** Existing asset IDs own original addresses. Result IDs cover older canvas records. */
export function canvasReferenceAssets(nodes: readonly AssetNode[]): ReferenceAssetIndex {
  const cached = referenceAssetsByGraph.get(nodes)
  if (cached) return cached
  const idsByAddress = new Map<string, ReferenceAssetId | null>()
  const originalById = new Map<ReferenceAssetId, string>()
  const previews = new Set<string>()
  const knownOriginals = new Set<string>()
  const records: Array<{ result: ReferenceResult; id?: ReferenceAssetId; source: string; provider: string; preview: string }> = []

  for (const node of nodes) {
    for (const result of [node.result, ...(node.history ?? [])]) {
      if (!result) continue
      const source = asUrl(result.url)
      const provider = asUrl(result.providerUrl)
      const preview = asUrl(result.thumbnailUrl)
      const original = [source, provider].find(address => address && !isCanvasPreviewAddress(address))
      const id = resultAssetId(node.id, result)

      records.push({ result, id, source, provider, preview })
      if (preview && preview !== original) previews.add(preview)
      if (original) knownOriginals.add(original)
      if (!id) continue
      const prior = originalById.get(id)
      if (original && (!prior || (original.startsWith('nomi-local:') && !prior.startsWith('nomi-local:')))) {
        originalById.set(id, original)
      }
    }
  }
  const canonical = samePictures(originalById, records)

  const addAlias = (address: string, own: ReferenceAssetId) => {
    const id = canonical(own)
    if (!address) return
    const previous = idsByAddress.get(address)
    idsByAddress.set(address, previous === undefined || previous === id ? id : null)
  }

  for (const { result, id, source, provider, preview } of records) {
    if (!id) continue
    addAlias(source, id)
    addAlias(provider, id)
    // A poster can't acquire the identity of a video or an audio asset.
    if (result.type !== 'video' && result.type !== 'audio') addAlias(preview, id)
    for (const alias of result.referenceAliases ?? []) {
      const address = asUrl(alias)
      if (!address) continue
      previews.add(address)
      addAlias(address, id)
    }
  }

  /** 缩小视图地址和它的文件地址是同一张图：画布没单独记过那一种写法，就按文件地址认。 */
  const recordedForm = (address: string): string => {
    const url = address.trim()
    return idsByAddress.has(url) ? url : withoutCanvasView(url)
  }

  const identify = (address: string): ReferenceAssetId | undefined => {
    const url = recordedForm(address)
    const recorded = idsByAddress.get(url)
    if (recorded !== undefined) return recorded ?? undefined
    // 画布记着它旁边那张原图（来路是画布自己的记录）→ 这个地址就是那张图的小图。
    const beside = originalBesidePreview(url, knownOriginals)
    return beside === undefined ? undefined : idsByAddress.get(beside) ?? undefined
  }

  const index: ReferenceAssetIndex = {
    identify,
    original: id => originalById.get(canonical(id)),
    canonical,
    ofNode: node => {
      const id = nodeReferenceAssetId(node)
      return id && canonical(id)
    },
    isAmbiguous: address => idsByAddress.get(recordedForm(address)) === null,
    isPreview: address => {
      const url = address.trim()
      return isCanvasPreviewAddress(url) || (previews.has(url) && !knownOriginals.has(url))
    },
  }
  referenceAssetsByGraph.set(nodes, index)
  return index
}

/**
 * 同一张图只给一个编号：同一份本机文件是一张；手上只有网址的，同一个网址是一张（供应商也只会拿到一样的两份），
 * 本机文件登记的来源网址对得上就归到那份文件。两份不同的本机文件登记着同一个网址时认不出是哪份，只有网址的不归它们。
 */
function samePictures(
  originalById: ReadonlyMap<ReferenceAssetId, string>,
  records: ReadonlyArray<{ id?: ReferenceAssetId; source: string; provider: string }>,
): (id: ReferenceAssetId) => ReferenceAssetId {
  const holder = new Map<string, ReferenceAssetId>()
  for (const [id, original] of originalById) if (!holder.has(original)) holder.set(original, id)
  const fromFile = new Map<string, ReferenceAssetId | null>()
  for (const { id, source, provider } of records) {
    const local = id && originalById.get(id)
    if (!local?.startsWith('nomi-local:')) continue
    const file = holder.get(local)!
    for (const web of [source, provider]) {
      if (!web || web.startsWith('nomi-local:')) continue
      const claimed = fromFile.get(web)
      fromFile.set(web, claimed === undefined || claimed === file ? file : null)
    }
  }
  return id => {
    const original = originalById.get(id)
    return original === undefined ? id : fromFile.get(original) ?? holder.get(original) ?? id
  }
}

const withoutExtension = (path: string): string => path.replace(/\.[^./]+$/, '')

/**
 * 小图名字指向的那张原图（不带扩展名的地址）：`X.preview.jpg` → `X`；老项目放在 `.preview/` 夹里的 → 上一层同名。
 * 认小图和找原图都只问这一处。不是这两种名字 → undefined。
 */
function previewStem(url: string): string | undefined {
  const path = url.trim().replace(/[?#].*$/, '')
  const old = path.includes('/.preview/')
  const beside = old ? path.replace('/.preview/', '/') : path
  const named = /^(.*\/[^/]+)\.preview\.[^./]+$/i.exec(beside)?.[1]
  return named ?? (old ? withoutExtension(beside) : undefined)
}

/** 画布缩小视图的查询串：还是那个文件，只是显示时缩小，发出去读的就是原文件。 */
export const CANVAS_PREVIEW_QUERY = '?canvas-preview'

/** 缩小视图的地址换成文件地址：两种写法是同一张图。 */
export const withoutCanvasView = (url: string): string =>
  url.startsWith('nomi-local:') && url.endsWith(CANVAS_PREVIEW_QUERY) ? url.slice(0, -CANVAS_PREVIEW_QUERY.length) : url

/** 本机项目里派生出来的小图。网上的地址不看名字：别人的 `product.preview.jpg` 就是一张正经图。 */
export function isCanvasPreviewAddress(url: string): boolean {
  return url.startsWith('nomi-local:') && previewStem(url) !== undefined
}

/** 我们的小图就放在原图旁边：同主机同路径、名字对得上的原图恰好一张才认。 */
export function originalBesidePreview(preview: string, originals: Iterable<string>): string | undefined {
  const stem = previewStem(preview)
  if (stem === undefined) return undefined
  const beside = new Set<string>()
  for (const original of originals) {
    if (previewStem(original) === undefined && withoutExtension(original.replace(/[?#].*$/, '')) === stem) beside.add(original)
  }
  return beside.size === 1 ? [...beside][0] : undefined
}

/** A read projection can keep displaying an orphan preview. */
export function originalReferenceAddress(assets: ReferenceAssetIndex, address: string): string {
  const id = assets.identify(address)
  return (id && assets.original(id)) ?? address
}

export function mapReferenceMentions(prompt: string, addressOf: (address: string) => string): string {
  if (!hasMentions(prompt)) return prompt
  let changed = false
  const resolved = parsePromptSegments(prompt).map(segment => {
    if (segment.type !== 'mention') return segment.value
    const address = addressOf(segment.url)
    changed ||= address !== segment.url
    return encodeMention(address)
  }).join('')
  return changed ? resolved : prompt
}

export function resolveReferenceMentions(prompt: string, assets: ReferenceAssetIndex): string {
  return mapReferenceMentions(prompt, address => originalReferenceAddress(assets, address))
}
