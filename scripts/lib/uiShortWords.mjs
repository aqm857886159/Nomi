// 新增界面短词门岗（纯 Node 内置零依赖，供 check-pr-judgement 与 PR Body 共用）：
// 只管还没进样张页的界面——已经有格的组件由样张锁格（__snapshots__/*.snap + 改批过的样子非作者通过）管，不重复问。
// 退场条件：当 src/workbench/ 所有页面目录均已接入面板进样张覆盖测试且全绿（预计 2027-01-15）即可整文件删除本门岗。
//
// 请求在 src/i18n/locales/ 新增了界面短词（中文 6 个字以内，键和值都是新的；改名、改长句不算），
// 且该词未出现在本次 PR 改动/新增的样张文本快照里，正文要有一行「图：<哪张批过的图> → <哪几个词>」；
// 纯修 bug 没有图的写「图：没有，因为……」，由没写这份的人在「通过」里点头才算。
import { LAB_TILE_SNAPSHOT_RE } from './bottomLinePaths.mjs'

const LOCALE_FILE_RE = /^src\/i18n\/locales\/[^/]+\.ts$/
const TEST_FILE_RE = /(?:\.(?:test|spec|node-test)\.ts$|(?:^|\/)__tests__\/)/
const HAN_RE = /[\u4e00-\u9fff]/
const INTERPOLATION_RE = /\{\{/
export const MAX_UI_SHORT_WORD_LENGTH = 6

const PLACEHOLDER_RE = /[<＜>＞]|^(?:待填|待定|待补|无|没有|tbd|todo|n\/a|…+|\.+|原因)$/i
const PICTURE_LINE_RE = /^(?:[-*>\s]*)图\s*[:：]\s*(.+?)\s*(?:→|->|=>)\s*(.+)$/
const NO_PICTURE_LINE_RE = /^(?:[-*>\s]*)图\s*[:：]\s*没有\s*(?:[,，:：(（]?\s*因为\s*[:：]?\s*)(.+)$/

/** 从单个 src/i18n/locales/*.ts 文件解析所有顶层 `export const zh... = { ... }` 的字符串叶子（keyPath → value）。 */
export function parseZhLocaleStrings(source) {
  const entries = new Map()
  if (typeof source !== 'string' || !source) return entries
  const tokens = []
  let i = 0
  while (i < source.length) {
    const ch = source[i]
    if (/\s/.test(ch)) { i += 1; continue }
    if (ch === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2)
      i = end < 0 ? source.length : end + 2
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      i += 1
      let val = ''
      let hasExpr = false
      while (i < source.length && source[i] !== quote) {
        if (source[i] === '\\') {
          const next = source[i + 1]
          if (next === 'n') val += '\n'
          else if (next === 't') val += '\t'
          else if (next === 'r') val += '\r'
          else val += next ?? ''
          i += 2
          continue
        }
        if (quote === '`' && source[i] === '$' && source[i + 1] === '{') hasExpr = true
        val += source[i]
        i += 1
      }
      i += 1
      tokens.push({ type: hasExpr ? 'tpl' : 'str', value: val })
      continue
    }
    if ('{}:,[]()=<>+'.includes(ch)) {
      tokens.push({ type: 'punc', value: ch })
      i += 1
      continue
    }
    const match = /^[\w$-]+/.exec(source.slice(i))
    if (match) {
      tokens.push({ type: 'id', value: match[0] })
      i += match[0].length
      continue
    }
    tokens.push({ type: 'other', value: ch })
    i += 1
  }

  for (let t = 0; t < tokens.length; t += 1) {
    if (
      tokens[t].type === 'id' &&
      tokens[t].value === 'export' &&
      tokens[t + 1]?.value === 'const' &&
      tokens[t + 2]?.type === 'id' &&
      /^zh[A-Z0-9_]/.test(tokens[t + 2].value)
    ) {
      const rootName = tokens[t + 2].value
      let k = t + 3
      let typeDepth = 0
      while (k < tokens.length) {
        const v = tokens[k].value
        if (v === '{' || v === '[' || v === '(' || v === '<') typeDepth += 1
        else if (v === '}' || v === ']' || v === ')' || v === '>') typeDepth = Math.max(0, typeDepth - 1)
        else if (v === '=' && typeDepth === 0) break
        k += 1
      }
      if (tokens[k + 1]?.value !== '{') continue
      k += 2
      const walkObj = (prefix) => {
        while (k < tokens.length) {
          if (tokens[k].value === '}') { k += 1; return }
          if (tokens[k].value === ',') { k += 1; continue }
          const keyTok = tokens[k]
          if ((keyTok.type === 'id' || keyTok.type === 'str') && tokens[k + 1]?.value === ':') {
            const key = prefix ? `${prefix}.${keyTok.value}` : keyTok.value
            k += 2
            if (tokens[k]?.value === '{') {
              k += 1
              walkObj(key)
            } else if (tokens[k]?.type === 'str') {
              let val = tokens[k].value
              k += 1
              while (tokens[k]?.value === '+' && tokens[k + 1]?.type === 'str') {
                val += tokens[k + 1].value
                k += 2
              }
              entries.set(key, val)
            } else {
              let depth = 0
              while (k < tokens.length) {
                const v = tokens[k].value
                if (v === '{' || v === '[' || v === '(') depth += 1
                else if (v === '}' || v === ']' || v === ')') {
                  if (depth === 0) break
                  depth -= 1
                } else if (v === ',' && depth === 0) {
                  break
                }
                k += 1
              }
            }
          } else {
            k += 1
          }
        }
      }
      walkObj(rootName)
      t = k - 1
    }
  }
  return entries
}

/** 是否属于界面短词：含中文、不含插值模板、去首尾空白后 6 个字以内。 */
export function isUiShortWord(value) {
  const trimmed = String(value ?? '').trim()
  if (!trimmed || trimmed.length > MAX_UI_SHORT_WORD_LENGTH) return false
  if (INTERPOLATION_RE.test(trimmed)) return false
  return HAN_RE.test(trimmed)
}

export function isZhLocaleFile(filePath) {
  const normalized = String(filePath ?? '').replaceAll('\\', '/')
  return LOCALE_FILE_RE.test(normalized) && !TEST_FILE_RE.test(normalized)
}

/**
 * 找出本次改动在 src/i18n/locales/ 里「键和值都是新的」中文短词（6 个字以内）。
 * - 原来已有的键改了文案 → 键不是新的，不算；
 * - 原来已有的文案换了键名或挪了文件 → 值不是新的，不算；
 * - 超过 6 个字、含插值或纯英文 → 不算。
 */
export function detectNewUiShortWords({ files = [], show, base = 'base', head = 'head' }) {
  const localeFiles = files.filter((file) => isZhLocaleFile(typeof file === 'string' ? file : file?.path))
  if (!localeFiles.length) return { words: [], entries: [] }

  const baseKeys = new Set()
  const baseValues = new Set()
  const headEntries = []

  for (const file of localeFiles) {
    const filePath = String(typeof file === 'string' ? file : file.path).replaceAll('\\', '/')
    const status = typeof file === 'string' ? 'M' : file.status
    const before = status === 'A' || status === 'added' ? null : show(base, filePath)
    const after = status === 'D' || status === 'removed' ? null : show(head, filePath)
    for (const [key, val] of parseZhLocaleStrings(before)) {
      baseKeys.add(`${filePath}:${key}`)
      baseValues.add(val.trim())
    }
    for (const [key, val] of parseZhLocaleStrings(after)) {
      headEntries.push({ file: filePath, key, word: val.trim() })
    }
  }

  // 已经在本次 PR 的样张快照（src/devlab/designLab/**/__snapshots__/*.snap）里渲染出来的新词，
  // 由样张锁格门岗（改已有快照须非作者「通过」/ 新增样张格直接按组件拍图）负责，不重复问。
  const snapshotTexts = []
  for (const file of files) {
    const filePath = String(typeof file === 'string' ? file : file?.path ?? '').replaceAll('\\', '/')
    const status = typeof file === 'string' ? 'M' : file?.status
    if (!LAB_TILE_SNAPSHOT_RE.test(filePath) || status === 'D' || status === 'removed') continue
    const snapText = show(head, filePath)
    if (typeof snapText === 'string' && snapText) snapshotTexts.push(snapText)
  }

  const words = []
  const entries = []
  const seen = new Set()
  for (const item of headEntries) {
    if (baseKeys.has(`${item.file}:${item.key}`)) continue
    if (baseValues.has(item.word)) continue
    if (!isUiShortWord(item.word)) continue
    if (snapshotTexts.some((text) => text.includes(item.word))) continue
    if (seen.has(item.word)) continue
    seen.add(item.word)
    words.push(item.word)
    entries.push(item)
  }
  return { words, entries }
}

const stripWrappingQuotes = (token) => token.replace(/^[「『"'`（(【[]+|[」』"'`）)】\]]+$/g, '').trim()

function extractClaimedWords(raw, targetWords) {
  const cleaned = String(raw ?? '').replace(/[`*]/g, '').trim()
  const tokens = new Set(
    cleaned
      .split(/[、,，/；;\s]+/)
      .map(stripWrappingQuotes)
      .filter(Boolean),
  )
  const matched = []
  for (const word of targetWords) {
    const normWord = stripWrappingQuotes(word)
    if (tokens.has(word) || tokens.has(normWord)) {
      matched.push(word)
      continue
    }
    // 兼容词本身带标点（如「不再问，」）或用「」紧挨着写的情况
    if (cleaned.includes(`「${word}」`) || cleaned.includes(`"${word}"`) || (word.length >= 2 && /[，,。！？!?]/.test(word) && cleaned.includes(word))) {
      matched.push(word)
    }
  }
  return matched
}

/**
 * 校验 PR 正文是否交代了新增界面短词的出处图：
 * - 有「图：<批过的图> → <词>」覆盖全部新短词 → 直接通过；
 * - 无图但写了「图：没有，因为<原因>」→ 放过本条，但返回 needsReview: true，交由非作者在「通过」里点头；
 * - 否则合并档阻断，直接列出漏掉的词和该写的那一行。
 */
export function checkUiShortWordsLine(proseLines, { words = [], stage = 'merge', missingPictures = () => [] } = {}) {
  if (!Array.isArray(words) || words.length === 0) {
    return { ok: true, applicable: false, needsReview: false, missing: [], lines: [] }
  }
  const covered = new Set()
  let noPictureReason = null
  const gone = new Set()

  for (const raw of proseLines ?? []) {
    const line = String(raw ?? '').replace(/[`*]/g, '').trim()
    if (!line) continue
    const noPic = NO_PICTURE_LINE_RE.exec(line)
    if (noPic) {
      const reason = noPic[1].replace(/[)）\s]+$/, '').trim()
      if (reason.replace(/\s+/g, '').length >= 4 && !PLACEHOLDER_RE.test(reason)) {
        noPictureReason = reason
      }
      continue
    }
    const pic = PICTURE_LINE_RE.exec(line)
    if (pic) {
      const picture = pic[1].trim()
      if (picture.replace(/\s+/g, '').length < 2 || PLACEHOLDER_RE.test(picture)) continue
      const absent = missingPictures(picture)
      for (const path of absent) gone.add(path)
      if (absent.length) continue
      for (const word of extractClaimedWords(pic[2], words)) covered.add(word)
    }
  }

  const missing = words.filter((word) => !covered.has(word))
  if (missing.length === 0) {
    return {
      ok: true,
      applicable: true,
      needsReview: false,
      missing: [],
      lines: [`✅ 新增界面短词（${words.join('、')}）：正文已写明出处图`],
    }
  }
  if (gone.size && !noPictureReason) {
    return {
      ok: true,
      applicable: true,
      needsReview: true,
      missing,
      lines: [`· 新增界面短词（${words.join('、')}）：写的图不在仓里（${[...gone].join('、')}），核不了，须非作者在「通过」里点头`],
    }
  }
  if (noPictureReason) {
    return {
      ok: true,
      applicable: true,
      needsReview: true,
      missing,
      lines: [`· 新增界面短词（${words.join('、')}）：声明无图（${noPictureReason.slice(0, 60)}），须非作者在「通过」里点头`],
    }
  }
  const list = missing.join('、')
  const message = `新增了界面短词（${list}），正文没有写明出自哪张批过的图。加一行「图：<哪张批过的图> → ${list}」；纯修 bug 没有图则写「图：没有，因为<原因>」，并由没写这份的人在「通过」里点头`
  if (stage === 'push') {
    return { ok: true, applicable: true, needsReview: false, missing, lines: [`⚠ ${message}（推送档只提醒，合并档必过）`] }
  }
  return { ok: false, applicable: true, needsReview: false, missing, lines: [`✖ ${message}`] }
}

/**
 * 图那一栏里点了名、这份代码里却没有的图文件（01-01 复跑：missing.png 能过）。
 * 裸名按文件名在整棵树里找；链接不在这里核。找不到不等于是假的（走查截图不进仓），所以只是「核不了」：交给非作者「通过」。
 */
export function repoPicturesMissing(text, files) {
  const names = String(text ?? '').replace(/https?:\/\/\S+/g, ' ').match(/[\w.\-/\u4e00-\u9fff]+\.(?:png|jpe?g|webp|gif)/gi) ?? []
  return names.filter((name) => !files.some((file) => file === name || file.endsWith(`/${name}`)))
}

const APPROVED_PIC_PLACEHOLDER = /[<＜>＞]|^(?:待填|待定|待补|无|没有|tbd|todo|n\/a|…+|\.+|某图|图名|某人|谁)$/i
const APPROVED_PIC_REF_RE = /(?:designs\/[^\s，,；;。()（）]+|https?:\/\/[^\s，,；;。()（）]+|design-lab\.html[^\s，,；;。()（）]*|[\w-]+\/[\w-]+)/i
const APPROVED_PIC_LINE_RE = /^(?:[-*>\s]*)(?:批过的图|新批的图|批的图|照批过的图|图)\s*[:：]\s*(.+)$/
const normIdentity = (text) => String(text ?? '').replace(/[（(·].*$|^[\s`'"@【]+|[`'"】]/g, '').trim().normalize('NFKC').toLowerCase().replace(/[\s\p{Cf}]/gu, '').replace(/^\p{P}+|\p{P}+$/gu, '')

/**
 * 跟着新批的图走：改了已有样张文本快照（.snap）且正文写了批过的图和点头人（非作者、非占位词）就直接放行，不再二次卡住。
 */
export function checkApprovedPictureNod(proseLines, body, { missingPictures = () => [] } = {}) {
  const author = /(?:^|\n)\s*(?:[-*]\s*)?(?:作者|实现线|线\/负责人)\s*[:：]\s*([^，,；;|\r\n]+)/.exec(String(body ?? ''))?.[1]?.trim() ?? null
  for (const raw of proseLines ?? []) {
    const line = String(raw ?? '').replace(/[`*]/g, '').trim()
    const match = APPROVED_PIC_LINE_RE.exec(line)
    if (!match) continue
    const rest = match[1].trim()
    const nodderMatch = /(?:[·,，；;\s]|^)(?:点头人?|批准人?|审批人?|拍板人?)\s*[:：]\s*([^，,；;。()（）\s]+)|\(([^()]{1,24}?)(?:点头|批准|拍板|通过)\)|（([^（）]{1,24}?)(?:点头|批准|拍板|通过)）/.exec(rest)
    if (!nodderMatch) continue
    const nodder = (nodderMatch[1] ?? nodderMatch[2] ?? nodderMatch[3] ?? '').trim()
    const picturePart = rest.slice(0, nodderMatch.index).replace(/[·,，；;\s]+$/, '').trim()
    if (!nodder || nodder.length < 2 || APPROVED_PIC_PLACEHOLDER.test(nodder)) continue
    if (!picturePart || picturePart.length < 2 || APPROVED_PIC_PLACEHOLDER.test(picturePart)) continue
    if (!APPROVED_PIC_REF_RE.test(picturePart) && picturePart.length < 4) continue
    if (author && normIdentity(author) && normIdentity(author) === normIdentity(nodder)) {
      return { ok: false, matched: true, reason: `批过的图点头人 ${nodder} 与作者 ${author} 相同，不能自批` }
    }
    const absent = missingPictures(picturePart)
    if (absent.length) return { ok: false, matched: false, reason: null, unverified: absent }
    return { ok: true, matched: true, picture: picturePart, nodder }
  }
  return { ok: false, matched: false, reason: null }
}
