import { readLocalAssetAddress } from '../assets/assetPaths'
import { mediaKindFromContentType } from '../assets/mediaTypes'
import { builtinCatalogModelKeys } from '../catalog/seedBuiltins'
import type { Model } from '../catalog/types'
import { declaredImageInputSupport } from '../shared/modelAvailability'
import { describePointed, mentionInWords, type PointedPictureSource, type PointedThing } from '../shared/pointedContext'
import { mentionUrlsInOrder, numberPromptReferences, projectPromptForSend } from '../shared/storyboard/promptMentions'
import { parseThingUrl, thingMark } from '../shared/thingLink'
// 把「文字 prompt + 待发附件」拼成 Vercel AI SDK 的 user message content。
// 纯函数（字节读取由 resolveBytes 回调注入），便于单测。
// 图片 → image part（只有「不能读图」才不发）；PDF → file part（按这一行的 `inputModalities` 声明门控）；其它文档 → 计数提示（S4 抽文本接手）。

export type AgentUserAttachment = {
  /** Main-resolved original identity; never accept renderer URLs as references. */
  assetId?: string
  url: string
  contentType: string
  fileName: string
  kind: 'image' | 'file'
}

type TextPart = { type: 'text'; text: string }
type ImagePart = { type: 'image'; image: Uint8Array; mimeType?: string }
type FilePart = { type: 'file'; data: Uint8Array; mimeType: string; fileName: string }
export type AgentUserContent = string | Array<TextPart | ImagePart | FilePart>

/** 这一行模型能不能读图：能 / 不能 / 不知道。 */
export type ImageInputSupport = 'supported' | 'unsupported' | 'unknown'

/**
 * 「这一行能不能读图」的唯一判据——只认声明，不按名字猜（设计卡 docs/plan/2026-10-27-vision-capability-declared.md）。
 *   · `meta.supportsImageInput` 是布尔 → 就是它（种子行由 seedBuiltins 对账写入，Antigravity 行由能力验证写入）；
 *   · 没声明、且**这一行**是内置目录种子 → 不能：内置能读图的行都已声明 true。按行的身份判，不按 vendor 判——
 *     用户在内置 vendor 下自己加的型号、兄弟连接拉来的行都不是种子行；
 *   · 其余没声明（自配、中转、本地、内置 vendor 下自加的行）→ 不知道。
 * 「不知道」由每扇门按自己的语义处理：Agent 车道照发（让真后端说话），带图选型排在能与不能之间，拆解只拒「不能」。
 * 2026-10-27 之前没声明的行一律拿名字撞一条写死的正则，撞不上就当不能：新型号和用户自起名的中转模型附图被静默丢掉。
 */
export function modelImageInputSupport(
  model: Pick<Model, 'vendorKey' | 'modelKey' | 'meta'> & { modelAlias?: string | null },
  effectiveProtocol?: string,
): ImageInputSupport {
  const declared = declaredImageInputSupport(model, effectiveProtocol)
  if (declared !== undefined) return declared
  return builtinCatalogModelKeys(model.vendorKey).has(model.modelKey) ? 'unsupported' : 'unknown'
}

/** 发给它的图会不会被这扇门丢掉（对话模型才问）：随目录下发给窗口，发之前就能说。 */
export const dropsPictures = (model: Pick<Model, 'kind' | 'vendorKey' | 'modelKey' | 'meta'>): true | undefined =>
  model.kind === 'text' && modelImageInputSupport(model) === 'unsupported' ? true : undefined

function isPdf(attachment: AgentUserAttachment): boolean {
  return attachment.contentType.toLowerCase().includes('pdf') || attachment.fileName.toLowerCase().endsWith('.pdf')
}

function mediaReferences(attachments: readonly AgentUserAttachment[]) {
  return attachments.flatMap(attachment => {
    const kind = mediaKindFromContentType(attachment.contentType)
    return attachment.assetId && (kind === 'image' || kind === 'video' || kind === 'audio')
      ? [{attachment, url:attachment.url, kind}] : []
  })
}

/** Canonical main-resolved URLs bind each inline instruction to its exact original. 他指的卡、片段不是附件，另走一路。 */
export function projectAgentPromptForSend(prompt: string, attachments: readonly AgentUserAttachment[]): string {
  const references = numberPromptReferences(mediaReferences(attachments))
  if (mentionUrlsInOrder(prompt).some(url=>!parseThingUrl(url) && !references.some(reference=>reference.url===url))) throw new Error('project_agent_attachment_invalid')
  return projectPromptForSend(prompt,references,mentionInWords)
}

/**
 * **已经收下**的那条消息每次请求都要重新拼一遍：@ 过的素材后来没了，就写成它的文件名，不为它停下，
 * 也绝不把内部地址发出去。他指的那几样写成 ①②③，各是什么另说（`describePointed`）。要不要发，在收下之前那道门（`projectAgentPromptForSend`）就问完了。
 */
export function projectAcceptedPrompt(prompt: string, attachments: readonly AgentUserAttachment[]): string {
  return projectPromptForSend(prompt, numberPromptReferences(mediaReferences(attachments)), mentionInWords)
}

/** 一句话最多附这么多张指着的画面，多的写明没附。 */
const MAX_POINTED_PICTURES = 8

/** 他指的那几样：各是什么，画面按号附在后面。没附上的写明为什么，不拿整张图顶替。 */
async function pointedContent(
  things: readonly PointedThing[], imageInput: ImageInputSupport, picture: ((source: PointedPictureSource) => Promise<Uint8Array | null>) | undefined,
): Promise<{ text: string; parts: Array<TextPart | ImagePart> }> {
  const shown = picture && imageInput !== 'unsupported' ? things.filter(({ n, facts }) => n && facts?.picture).slice(0, MAX_POINTED_PICTURES) : []
  const bytes = new Map(await Promise.all(shown.map(async (entry) =>
    [entry.url, await picture!({ ...entry.facts!.picture!, ...(entry.thing.kind === 'area' ? { box: entry.thing.box } : {}) })] as const)))
  const text = describePointed(things, ({ url, n, thing, facts }) => {
    const mark = thingMark(n!)
    if (bytes.get(url)) return thing.kind === 'area' ? `Picture ${mark} below shows that area and nothing else.` : `It is picture ${mark} below.`
    if (!picture || !facts?.picture) return ''
    if (imageInput === 'unsupported') return 'You cannot see pictures, so its picture was not sent: do not guess what it looks like, tell the creator that a model that can see pictures is needed.'
    return bytes.has(url) ? 'Its picture could not be read, so it was not sent: do not guess what it looks like.' : `Its picture was not sent: only the first ${MAX_POINTED_PICTURES} are.`
  })
  return { text, parts: shown.flatMap((entry) => {
    const image = bytes.get(entry.url)
    return image ? [{ type: 'text' as const, text: `Picture ${thingMark(entry.n!)}:` }, { type: 'image' as const, image, mimeType: 'image/jpeg' }] : []
  }) }
}

export async function buildAgentUserContent(params: {
  prompt: string
  /** 这句话里指着的几样，和把它的画面裁出来的办法（整理对话时不给，只写字）。 */
  pointed?: readonly PointedThing[]
  pointedPicture?: (source: PointedPictureSource) => Promise<Uint8Array | null>
  attachments?: AgentUserAttachment[]
  /** 这条消息挂过、这次解不出来的附件有几个（`gone` 不在项目里了 / `unread` 没读到）。 */
  missing?: Readonly<{ gone: number; unread: number }>
  /** 由 `modelImageInputSupport` 给出；只有「不能」才不发图。 */
  imageInput: ImageInputSupport
  supportsPdfInput: boolean
  resolveBytes: (url: string) => Uint8Array | null
  /** 文档（docx/xlsx/csv/txt/md）抽文本，注入 prompt（任何文本模型可用）。 */
  extractText: (attachment: AgentUserAttachment) => Promise<string | null>
}): Promise<AgentUserContent> {
  const { prompt, attachments = [], missing = { gone: 0, unread: 0 }, imageInput, supportsPdfInput, resolveBytes, extractText } = params

  const mediaAttachments = mediaReferences(attachments)
  const ordered = numberPromptReferences(mediaAttachments)
  const references = mediaAttachments.map(({attachment:att,kind},index) => ({ reference:`@${ordered[index].kind}${ordered[index].index}`, assetId: att.assetId, name: att.fileName, contentType: att.contentType,
    // 图片给出项目里的相对路径：想再看一眼直接读，不用去找。不给绝对路径。
    ...(kind === 'image' ? { path: readLocalAssetAddress(att.url)?.relativePath } : {}) }))
  const referenceBlock = references.length ? `\n\n[Selected original media references]\n${JSON.stringify(references)}\nThese assetIds identify the exact user-selected originals. Reuse them as generation references when requested. An image's path is where the file lives in this project; the read tool shows it to you. Video/audio have not been watched or listened to: inspect_media reads technical facts only; do not invent their visible or audible content.` : ''
  const mediaParts: Array<ImagePart | FilePart> = []
  const docBlocks: string[] = []
  let droppedImages = 0
  let unreadImages = 0
  let droppedPdfs = 0
  let unreadPdfs = 0
  let failedDocs = 0

  for (const att of attachments) {
    if (/^(video|audio)\//.test(att.contentType)) {
      // Lane supports text/images. Preserve executable original references rather
      // than silently trying to extract an audiovisual file as a document.
      if (!att.assetId) throw new Error('project_agent_attachment_invalid')
      continue
    }
    if (att.kind === 'image') {
      // 「不知道」照发：真后端收得下就看图，拒图就走现有 Agent 错误面——不替它把图先丢了。
      if (imageInput === 'unsupported') { droppedImages += 1; continue }
      const bytes = resolveBytes(att.url)
      if (!bytes) { unreadImages += 1; continue }
      mediaParts.push({ type: 'image', image: bytes, mimeType: att.contentType })
    } else if (isPdf(att)) {
      if (!supportsPdfInput) { droppedPdfs += 1; continue }
      const bytes = resolveBytes(att.url)
      if (!bytes) { unreadPdfs += 1; continue }
      mediaParts.push({ type: 'file', data: bytes, mimeType: 'application/pdf', fileName: att.fileName })
    } else {
      const text = await extractText(att)
      if (text && text.trim()) docBlocks.push(`〈${att.fileName}〉\n${text.trim()}`)
      else failedDocs += 1
    }
  }

  // 每一种「没发出去」各说各的原因：混成一句，模型就会叫用户去换模型，而图其实是没了。
  const notes: string[] = []
  if (missing.gone > 0) {
    notes.push(`（注：这条消息里有 ${missing.gone} 个附件已经不在项目里，没有发给你；要用就请用户重新添加。）`)
  }
  if (missing.unread > 0) {
    notes.push(`（注：这条消息里有 ${missing.unread} 个附件这次没读到，没有发给你。）`)
  }
  if (droppedImages > 0) {
    notes.push(`（注：${droppedImages} 张图片未发送——当前模型不支持图片输入。可在助手里换一个支持图片的模型。）`)
  }
  if (unreadImages > 0) {
    notes.push(`（注：${unreadImages} 张图片未发送——读取失败。）`)
  }
  if (droppedPdfs > 0) {
    notes.push(`（注：${droppedPdfs} 个 PDF 未发送——当前模型不支持 PDF 输入。可换 Claude / GPT-4o / Gemini 等模型。）`)
  }
  if (unreadPdfs > 0) {
    notes.push(`（注：${unreadPdfs} 个 PDF 未发送——读取失败。）`)
  }
  if (failedDocs > 0) {
    notes.push(`（注：${failedDocs} 个文档未能读取内容。）`)
  }

  const docSection = docBlocks.length > 0 ? `\n\n[附件文档内容]\n${docBlocks.join('\n\n')}` : ''
  const pointed = await pointedContent(params.pointed ?? [], imageInput, params.pointedPicture)
  const text = `${[prompt, pointed.text, ...notes].filter(Boolean).join('\n\n')}${docSection}${referenceBlock}`
  if (!mediaParts.length && !pointed.parts.length) return text
  return [{ type: 'text', text }, ...mediaParts, ...pointed.parts]
}
