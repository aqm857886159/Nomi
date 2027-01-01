/**
 * 点头那一刻封好的「这一镜要发的那一份请求」，渲染层（造、对）和主进程（存、填、发）共用这一份形状和规则。
 *
 * 一镜点头的是整份请求，主进程存下来，轮到时发的就是它。同一批里还要等上一步产物的地方（参考图、视频的尾帧、上一步写的字）
 * 先放一个声明过的占位；轮到它时只许把占位换成那一步真的产物，别的一个字节都动不了——渲染层交不进来第二份请求。
 *
 * 为什么可能不止一份模板：上一步的图还没出，画幅会跟着它走（视频首帧、改图的自动比例），而那几种画幅点头时就数得清。
 * 所以点头的是「这几份里的一份」；落地后的画幅不在里面，就等于请求变了，不发。
 */

/** 一份要发给模型的请求（渲染层的 `TaskRequestDto` 与主进程的 `CanvasShotRequest` 的共同结构）。 */
export type ApprovableRequest = { kind: string; prompt: string; extras?: Record<string, unknown>; [key: string]: unknown }

/** 等哪一步的什么：`media` 那一步的产物，`frame` 那段视频的最后一帧，`words` 那一步写出来的字。 */
export type ApprovedRequestAwait = Readonly<{ token: string; from: string; gives: 'media' | 'frame' | 'words' }>

export type ApprovedRequest<R extends ApprovableRequest = ApprovableRequest> = Readonly<{
  requests: readonly [R, ...R[]]
  awaits: readonly ApprovedRequestAwait[]
}>

/** 轮到这一镜时渲染层唯一能交的东西：用第几份模板、每个占位填什么。 */
export type ApprovedRequestFill = Readonly<{ request: number; values: Readonly<Record<string, string>> }>

const ASSET_PLACEHOLDER = 'nomi-local://asset/awaiting/'
const WORDS_PLACEHOLDER = /⟦nomi-words:[^⟧]*⟧/
/** 占位符里的节点号：`encodeURIComponent` 之后不含空白、斜杠和占位符自己的括号。 */
const slug = (nodeId: string): string => encodeURIComponent(nodeId)
const EXTENSION = { image: 'png', video: 'mp4', audio: 'mp3', model3d: 'glb' } as const

/** 上一步还没出的产物在请求里的占位。地址形状和真素材一样，才会走同一条落槽、上传名单的路。 */
export const awaitedMediaToken = (nodeId: string, type: keyof typeof EXTENSION): string => `${ASSET_PLACEHOLDER}${slug(nodeId)}.${EXTENSION[type]}`
/** 上一步视频的最后一帧（尾帧接力）。 */
export const awaitedFrameToken = (nodeId: string): string => `${ASSET_PLACEHOLDER}${slug(nodeId)}.last-frame.png`
/** 这段视频还没出（是个占位）→ 它的尾帧也先占位；是真视频 → null，该现抽。 */
export const awaitedFrameOf = (videoUrl: string): string | null =>
  videoUrl.startsWith(ASSET_PLACEHOLDER) && videoUrl.endsWith('.mp4') ? `${videoUrl.slice(0, -'.mp4'.length)}.last-frame.png` : null
export const awaitedWordsToken = (nodeId: string): string => `⟦nomi-words:${slug(nodeId)}⟧`
/** 给人看的那一行：还没写出来的字显示成省略号，占位符不给创作者看。 */
export const withoutAwaitedWords = (text: string): string => text.replace(new RegExp(WORDS_PLACEHOLDER, 'g'), '…')

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

/** 过一次线（IPC / 落盘）之后的样子：值为 undefined 的键等于没有。 */
const plain = (value: unknown): Json => JSON.parse(JSON.stringify(value ?? null)) as Json

const isRecord = (value: Json): value is { [key: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value)

const has = (record: { [key: string]: Json }, key: string): boolean => Object.prototype.hasOwnProperty.call(record, key)

function same(left: Json, right: Json): boolean {
  if (Array.isArray(left)) return Array.isArray(right) && left.length === right.length && left.every((item, index) => same(item, right[index]!))
  if (isRecord(left)) {
    const keys = Object.keys(left)
    return isRecord(right) && Object.keys(right).length === keys.length && keys.every((key) => has(right, key) && same(left[key]!, right[key]!))
  }
  return left === right
}

export function sameApprovableRequest(left: ApprovableRequest, right: ApprovableRequest): boolean {
  return same(plain(left), plain(right))
}

/** 把一段含占位的字切成「字面 / 占位 / 字面 …」。 */
function pieces(text: string, tokens: readonly string[]): Array<{ token: string } | { literal: string }> {
  const out: Array<{ token: string } | { literal: string }> = []
  let rest = text
  while (rest) {
    let at = -1
    let hit = ''
    for (const token of tokens) {
      const index = rest.indexOf(token)
      if (index >= 0 && (at < 0 || index < at)) { at = index; hit = token }
    }
    if (at < 0) { out.push({ literal: rest }); break }
    if (at > 0) out.push({ literal: rest.slice(0, at) })
    out.push({ token: hit })
    rest = rest.slice(at + hit.length)
  }
  return out
}

function mapStrings(value: Json, map: (text: string) => string): Json {
  if (typeof value === 'string') return map(value)
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, map))
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapStrings(item, map)]))
  return value
}

function everyString(value: Json, visit: (text: string) => void): void {
  mapStrings(value, (text) => { visit(text); return text })
}

const tokensOf = (approved: ApprovedRequest): string[] => approved.awaits.map((entry) => entry.token)

function awaitedInJson(value: Json, tokens: readonly string[]): Set<string> {
  const found = new Set<string>()
  everyString(value, (text) => { for (const piece of pieces(text, tokens)) if ('token' in piece) found.add(piece.token) })
  return found
}

/** 这份请求里真的用到了哪些占位。 */
export const awaitedIn = (request: ApprovableRequest, tokens: readonly string[]): Set<string> => awaitedInJson(plain(request), tokens)

/** 占位只换一遍：填进去的字里就算又写着占位的样子，也原样是他写的字。 */
function filled(template: ApprovableRequest, tokens: readonly string[], values: Readonly<Record<string, string>>): Json {
  return mapStrings(plain(template), (text) => pieces(text, tokens).map((piece) => 'token' in piece ? values[piece.token]! : piece.literal).join(''))
}

/** 一份请求里的几个占位有了着落：换进去，别的一个字节不动。 */
export const withAwaitedFilled = <R extends ApprovableRequest>(request: R, values: Readonly<Record<string, string>>): R =>
  filled(request, Object.keys(values), values) as R

/** 上传名单是从请求别处算出来的（`collectLocalAssetUrls`），不拿它认产物。 */
const DERIVED_KEYS: ReadonlySet<string> = new Set(['activeAssetUrls', 'referenceSelection'])

/**
 * 顺着这份模板读现在这份请求：占位处写了什么，以及和别的模板不一样的地方（画幅）现在是哪一种。
 * 几份模板都一样、又没有占位的地方不看：发出去的是点头时封好的模板，不是这一份，那里写了什么都到不了模型。
 */
function readTurn(template: Json | undefined, peers: readonly (Json | undefined)[], actual: Json | undefined, tokens: readonly string[], values: Record<string, string>): boolean {
  if (template === undefined) return actual === undefined
  const settled = peers.every((peer) => peer !== undefined && same(peer, template))
  if (typeof template === 'string') {
    const parts = pieces(template, tokens)
    if (!parts.some((part) => 'token' in part)) return settled || template === actual
    return typeof actual === 'string' && readText(parts, actual, values)
  }
  if (Array.isArray(template)) {
    if (settled && awaitedInJson(template, tokens).size === 0) return true
    return Array.isArray(actual) && template.length === actual.length
      && template.every((item, index) => readTurn(item, peers.map((peer) => Array.isArray(peer) ? peer[index] : undefined), actual[index], tokens, values))
  }
  if (isRecord(template)) {
    if (!isRecord(actual ?? null)) return settled && awaitedInJson(template, tokens).size === 0
    const now = actual as { [key: string]: Json }
    const others = peers.map((peer) => peer !== undefined && isRecord(peer) ? peer : {})
    const keys = new Set([template, ...others].flatMap((entry) => Object.keys(entry)))
    return [...keys].every((key) => DERIVED_KEYS.has(key)
      || readTurn(own(template, key), others.map((peer) => own(peer, key)), own(now, key), tokens, values))
  }
  return settled || template === actual
}

const own = (record: { [key: string]: Json }, key: string): Json | undefined => has(record, key) ? record[key] : undefined

function readText(parts: ReturnType<typeof pieces>, actual: string, values: Record<string, string>): boolean {
  let at = 0
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]!
    if ('literal' in part) {
      if (!actual.startsWith(part.literal, at)) return false
      at += part.literal.length
      continue
    }
    const next = parts[index + 1]
    const end = !next ? actual.length
      : 'token' in next ? at
        : index + 2 === parts.length ? actual.length - next.literal.length : actual.indexOf(next.literal, at)
    if (end < at) return false
    const value = actual.slice(at, end)
    if (values[part.token] !== undefined && values[part.token] !== value) return false
    values[part.token] = value
    at = end
  }
  return at === actual.length
}

/**
 * 轮到这一镜了：点头的是哪一份模板、占位里填什么，照现在这份请求读出来。读不出来（连线断了、画幅不在点头的那几种里）→ null，不发。
 * 创作者改没改过这一镜不在这里判，归 `captureApprovedGenerationInputs`；就算漏了，发出去的也还是他点头的那一份。
 */
export function matchApprovedRequest(
  approved: ApprovedRequest, actual: ApprovableRequest, matchesReferences: (index: number) => boolean = () => true,
): ApprovedRequestFill | null {
  const tokens = tokensOf(approved)
  const templates = approved.requests.map((request) => plain(request))
  const now = plain(actual)
  for (const [index, template] of templates.entries()) {
    if (!matchesReferences(index)) continue
    const values: Record<string, string> = {}
    if (readTurn(template, templates.filter((peer) => peer !== template), now, tokens, values)) return { request: index, values }
  }
  return null
}

/** 点头的那一份自己站不站得住：每个占位都声明过，声明的都用得上。不站得住的回原因。 */
export function approvedRequestProblem(approved: ApprovedRequest): string | null {
  const tokens = tokensOf(approved)
  if (!Array.isArray(approved.requests) || approved.requests.length === 0) return 'no request'
  if (new Set(tokens).size !== tokens.length) return 'duplicate placeholder'
  const used = new Set<string>()
  for (const request of approved.requests) {
    for (const token of awaitedIn(request, tokens)) used.add(token)
    let undeclared = false
    everyString(plain(request), (text) => {
      const rest = pieces(text, tokens).flatMap((piece) => 'literal' in piece ? [piece.literal] : []).join('\n')
      if (rest.includes(ASSET_PLACEHOLDER) || WORDS_PLACEHOLDER.test(rest)) undeclared = true
    })
    if (undeclared) return 'undeclared placeholder'
  }
  return tokens.every((token) => used.has(token)) ? null : 'unused placeholder'
}

/**
 * 发的那一刻：点头的那一份模板，把占位换成这次的产物。`admit` 逐个认填进来的值（是不是那一步的产物）。
 * 多填、少填、填空、填了不认的 → 抛，一个字节都不出去。
 */
export function fillApprovedRequest<R extends ApprovableRequest>(
  approved: ApprovedRequest<R>,
  fill: ApprovedRequestFill,
  admit: (slot: ApprovedRequestAwait, value: string) => boolean,
): R {
  const template = approved.requests[fill.request]
  if (!template) throw new Error(`approved request ${fill.request} does not exist`)
  const tokens = tokensOf(approved)
  const wanted = awaitedIn(template, tokens)
  const given = Object.keys(fill.values)
  if (given.length !== wanted.size || given.some((token) => !wanted.has(token))) throw new Error('fill does not match the declared placeholders')
  for (const slot of approved.awaits) {
    if (!wanted.has(slot.token)) continue
    const value = fill.values[slot.token]
    if (typeof value !== 'string' || !value.trim() || !admit(slot, value)) throw new Error(`fill is not the output of ${slot.from}`)
  }
  return filled(template, tokens, fill.values) as R
}
