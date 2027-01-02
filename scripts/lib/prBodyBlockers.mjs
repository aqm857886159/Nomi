// PR 正文与底线签字判据（唯一实现；零 npm 依赖，供 PR Body 工作流与 check-pr-judgement 共用）：
//   1. 底线四样（扣钱、放行权限、改存盘格式、动用户文件）须由非作者在 PR 评论或正文写「通过 <提交号>」；
//      只判三句：是不是底线文件、签的是不是这个头（之后只动非底线文件继续算数；动了底线文件变回等待）、是不是作者自己；
//      没签 / 底线改动后待重签 → 等待（黄，不是红），照样合不进去；不通过 / 签错提交 / 作者自签 → 红。
//   2. 留言否决：可信成员的「不通过」挡住合入，直到同一头或新代码被重新「通过」。
//   3. 密钥与本机个人路径防泄露：不要求写任何字，只在公开正文真出现密钥或个人目录路径时判红。
// 其余纯形式/补行要求（自写行数、新依赖星数、运行号写法、老项目写法、新词/样张/棘轮）一律不拦，有用的信息由机器算出展示。
import { bottomLineRulesOf } from './bottomLinePaths.mjs'

export const PR_BODY_TEMPLATE = [
  '1. 创作者感觉到什么：',
  '2. 怎么验的：',
  '',
  '<!-- 碰到钱、存盘、权限、删用户文件时，由非作者在评论或正文写一行「通过 <提交号>」；其余不用补行。 -->',
  '',
].join('\n')

const norm = (value) => String(value ?? '').replaceAll('\\', '/')

/** 判定改动是否碰到底线四样（扣钱、放行权限、改存盘格式、动用户文件）。 */
export function classifyBottomLine(files = []) {
  const hits = []
  const byCategory = new Map()
  for (const file of files) {
    const p = norm(typeof file === 'string' ? file : file?.path)
    for (const rule of bottomLineRulesOf(p)) {
      hits.push({ category: rule.category, label: rule.label, path: p })
      if (!byCategory.has(rule.category)) byCategory.set(rule.category, { label: rule.label, paths: [] })
      byCategory.get(rule.category).paths.push(p)
    }
  }
  const categories = [...byCategory.keys()]
  const labels = categories.map((id) => byCategory.get(id).label)
  return {
    hit: categories.length > 0,
    categories,
    labels,
    hits,
    touchesSpend: byCategory.has('spend'),
    touchesPermission: byCategory.has('permission'),
    touchesSaveFormat: byCategory.has('save-format'),
    touchesUserFiles: byCategory.has('user-files'),
  }
}

/** 剥离 HTML 注释和围栏代码块，返回散文行数组。 */
export function extractProseLines(body) {
  const stripped = String(body ?? '').replace(/<!--[\s\S]*?(?:-->|$)/g, '')
  const out = []
  let inFence = false
  for (const raw of stripped.split(/\r?\n/)) {
    if (/^\s*```/.test(raw)) { inFence = !inFence; continue }
    if (!inFence) out.push(raw)
  }
  return out
}

const OPEN_BLOCKER_RE = /(?:仍有|尚有|还有|存在|未解除的?|未关闭的?)\s*阻断|阻断\s*[:：]\s*(?!无|0|没有)\S/

export function classifyVerdictLine(text) {
  const first = String(text ?? '')
    .split(/\r?\n/, 1)[0]
    .replace(/^[\s#>*「`\-*]+/u, '')
    .replace(/^【[^】\r\n]{1,32}】\s*/u, '')
    .trim()
  if (first.startsWith('不通过')) return { verdict: 'fail', blocked: true }
  if (/^通过(?=$|[\s\p{P}`])/u.test(first)) return { verdict: 'pass', blocked: OPEN_BLOCKER_RE.test(first) }
  return { verdict: 'unknown', blocked: false }
}

const HEX_SHA_RE = /\b([0-9a-fA-F]{7,40})\b/g
const EXPLICIT_HEAD_RE = /(?:合车)?(?:验收\s*HEAD|验收头|提交号|看的提交|commit)\s*[:：=]\s*([^\r\n]+)/gi
const KEY_ONLY_LINE = /^\s*(?:[-*]\s*)?(?:验收\s*HEAD|合车验收\s*HEAD|提交号|看的提交|验收线|实现线|线\/负责人|作者|报告链接|报告地址|报告)\s*[:：]/i
const LINE_ID_KEY = (text) => String(text ?? '')
  .replace(/[（(·].*$|^[\s`'"@【]+|[`'"】]/g, '')
  .trim()
  .normalize('NFKC')
  .toLowerCase()
  .replace(/[\s\p{Cf}]/gu, '')
  .replace(/^\p{P}+|\p{P}+$/gu, '')

const shaPrefixMatches = (a, b) => {
  const x = String(a || '').toLowerCase()
  const y = String(b || '').toLowerCase()
  return x.length >= 7 && y.length >= 7 && (x.startsWith(y) || y.startsWith(x))
}

function extractHexShas(text) {
  const out = []
  for (const m of String(text ?? '').matchAll(HEX_SHA_RE)) {
    const token = m[1].toLowerCase()
    if (token.length >= 7 && (/[0-9]/.test(token) || token.length >= 40) && !/^\d{7,12}$/.test(token)) {
      out.push(token)
    }
  }
  return out
}

function extractHeadsFromText(text, verdictLine = null) {
  const heads = []
  for (const match of String(text ?? '').matchAll(EXPLICIT_HEAD_RE)) {
    for (const m of match[1].matchAll(HEX_SHA_RE)) heads.push(m[1].toLowerCase())
  }
  if (heads.length === 0 && verdictLine) heads.push(...extractHexShas(verdictLine))
  return [...new Set(heads)]
}

function extractReviewerFromText(text, verdictLine = null) {
  const tag = /^[-*>\s`「]*【([^】\r\n]{1,32})】/u.exec(String(verdictLine ?? '').trim())?.[1]?.trim() ?? null
  const parenRaw = /(?:不?通过)\s*[（(]([^）)\r\n]{1,32})[）)]/u.exec(String(verdictLine ?? ''))?.[1]?.trim() ?? null
  const paren = parenRaw && !/^(?:复验|二次复验|重验)$/u.test(parenRaw) ? parenRaw : null
  const explicit = /(?:^|\n)\s*(?:[-*]\s*)?(?:审核人|复核人|验收人|验收线(?:\s*编号)?)\s*[:：]\s*([^，,；;|\r\n]+)/.exec(String(text ?? ''))?.[1]?.trim() ?? null
  return { primary: tag ?? paren ?? explicit, all: [tag, paren, explicit].filter(Boolean) }
}

function parseAuthors(body) {
  const raw = []
  for (const line of extractProseLines(body)) {
    const m = /^(?:[ \t]*[-*])?[ \t]*(?:作者|实现线|线\/负责人)\s*[:：][ \t]*([^\r\n]+)/.exec(line)
    if (!m) continue
    for (const item of m[1].split(/[，,、；;|＋+&]|\s+\/\s+/)) {
      const trimmed = item.trim()
      if (trimmed) raw.push(trimmed)
    }
  }
  return { raw, keys: raw.map(LINE_ID_KEY).filter(Boolean) }
}

function parseBodyVerdict(body) {
  const proseLines = extractProseLines(body)
  const text = proseLines.join('\n')
  let verdictLine = null
  for (const raw of proseLines) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const explicit = /^(?:[-*]\s*)?(?:报告首行|报告第一行|结论原文|复核|独立验收|验收结论)\s*[:：]\s*(.+)$/.exec(trimmed)
    if (explicit) { verdictLine = explicit[1].trim(); break }
    if (KEY_ONLY_LINE.test(trimmed)) continue
    const stripped = trimmed.replace(/^[-*>\s`「]*【[^】\r\n]{1,32}】\s*/u, '').replace(/^[-*>\s`「]+/, '')
    if (/^(?:通过(?=$|[\s\p{P}`])|不通过|有条件通过)/u.test(stripped)) { verdictLine = trimmed; break }
  }
  if (!verdictLine) return null
  const { verdict, blocked } = classifyVerdictLine(verdictLine)
  const reviewer = extractReviewerFromText(text, verdictLine)
  const heads = extractHeadsFromText(text, verdictLine)
  return { source: 'body', verdictLine, verdict, blocked, reviewer: reviewer.primary, reviewers: reviewer.all, heads }
}

export const TRUSTED_COMMENT_ASSOCIATIONS = Object.freeze(new Set(['OWNER', 'MEMBER', 'COLLABORATOR']))

export function isTrustedReviewerAssociation(association, { allowMissing = false } = {}) {
  if (association == null || association === '') return Boolean(allowMissing)
  return TRUSTED_COMMENT_ASSOCIATIONS.has(String(association).trim().toUpperCase())
}

const effectiveTimestamp = (comment) => comment?.updatedAt || comment?.updated_at || comment?.createdAt || comment?.created_at || ''

function parseCommentVerdicts(comments) {
  if (!Array.isArray(comments) || comments.length === 0) return { ok: true, entries: [] }
  const missingEditTs = comments.find((c) => c?.includesCreatedEdit === true && !c?.updatedAt && !c?.updated_at)
  if (missingEditTs) {
    return { ok: false, reason: 'PR 留言已被编辑但缺少最后编辑时间 updatedAt，无法核实评审先后（fail-closed）', entries: [] }
  }
  const entries = []
  for (const comment of comments) {
    if (!comment || typeof comment.body !== 'string') continue
    const firstLine = comment.body.split(/\r?\n/, 1)[0].trim()
    const { verdict, blocked } = classifyVerdictLine(firstLine)
    if (verdict === 'unknown') continue
    const reviewer = extractReviewerFromText(comment.body, firstLine)
    const heads = extractHeadsFromText(comment.body, firstLine)
    entries.push({
      source: 'comment',
      comment,
      ts: Date.parse(effectiveTimestamp(comment)),
      when: effectiveTimestamp(comment) || '最新留言',
      authorAssociation: comment.authorAssociation,
      verdictLine: firstLine,
      verdict,
      blocked,
      reviewer: reviewer.primary,
      reviewers: reviewer.all,
      heads,
    })
  }
  return { ok: true, entries }
}

/**
 * 留言否决判据：同一个提交头上，可信成员后写的「不通过」拦住合入；同秒平手 fail-closed。
 */
export function checkCommentVeto(comments, { body = '', headSha = null, headRelation = undefined } = {}) {
  const parsed = parseCommentVerdicts(comments)
  if (!parsed.ok) return { ok: false, status: 'failure', waitingForReview: false, applicable: true, lines: [`✖ ${parsed.reason}`] }
  if (parsed.entries.length === 0) return { ok: true, status: 'pass', waitingForReview: false, applicable: false, lines: [] }

  const normalizedHead = headSha ? String(headSha).toLowerCase() : null
  const matchesHead = (shas, mode = 'veto') => {
    if (!normalizedHead) return shas.length > 0
    if (shas.some((sha) => shaPrefixMatches(sha, normalizedHead))) return true
    if (typeof headRelation === 'function') {
      return shas.some((sha) => headRelation(sha, normalizedHead, { acceptedHeads: shas, mode })?.ok === true)
    }
    return false
  }

  const activeVetoes = []
  const priorHeadVetoes = []
  const passes = []
  for (const entry of parsed.entries) {
    if (entry.verdict === 'fail' || entry.blocked) {
      if (!isTrustedReviewerAssociation(entry.authorAssociation, { allowMissing: true })) continue
      if (entry.heads.length === 0 || matchesHead(entry.heads, 'veto')) activeVetoes.push(entry)
      else priorHeadVetoes.push(entry)
    } else if (entry.verdict === 'pass' && !entry.blocked) {
      if (!isTrustedReviewerAssociation(entry.authorAssociation, { allowMissing: false })) continue
      if (!normalizedHead || (entry.heads.length > 0 && matchesHead(entry.heads, 'approval'))) passes.push(entry)
    }
  }

  const latestOf = (list) => list.reduce((best, cur) => (Number.isFinite(cur.ts) && (!Number.isFinite(best.ts) || cur.ts >= best.ts) ? cur : best))
  const isClearedByComment = (v) => Number.isFinite(v.ts) && passes.some((p) => Number.isFinite(p.ts) && p.ts > v.ts)

  const unclearedActive = activeVetoes.filter((v) => !isClearedByComment(v))
  if (unclearedActive.length > 0) {
    const latest = latestOf(unclearedActive)
    return {
      ok: false,
      status: 'failure',
      waitingForReview: false,
      applicable: true,
      veto: { comment: latest.comment, firstLine: latest.verdictLine.slice(0, 80) },
      lines: [`✖ PR 留言存在未解除的「不通过」（${latest.when}）：${latest.verdictLine.slice(0, 80)}`],
    }
  }

  const bodyPass = body ? parseBodyVerdict(body) : null
  const bodyPassMatchesHead = Boolean(
    bodyPass?.verdict === 'pass'
    && !bodyPass.blocked
    && evaluateHeads(bodyPass.heads, headSha, headRelation).state === 'valid',
  )
  const unclearedPrior = priorHeadVetoes.filter((v) => !isClearedByComment(v) && !bodyPassMatchesHead)
  if (unclearedPrior.length > 0) {
    const latest = latestOf(unclearedPrior)
    return {
      ok: false,
      status: 'waiting',
      waitingForReview: true,
      applicable: true,
      veto: { comment: latest.comment, firstLine: latest.verdictLine.slice(0, 80) },
      lines: [`⏳ 上次「不通过」（${latest.when}）后已推新提交，等非作者复核并在评论或正文写「通过 <提交号>」`],
    }
  }
  return { ok: true, status: 'pass', waitingForReview: false, applicable: false, lines: [] }
}

function evaluateHeads(heads, headSha, headRelation) {
  if (!heads.length) return { state: 'mismatch', reason: '签字缺少提交号（在「通过」同行或下写 `验收 HEAD：<提交号>`）' }
  if (!headSha) return { state: 'unknown', reason: '拿不到 PR 当前 head，无法核对提交号（fail-closed）' }
  const normalizedHead = String(headSha).toLowerCase()
  if (heads.some((sha) => shaPrefixMatches(sha, normalizedHead))) {
    return { state: 'valid', note: `签字提交 ${normalizedHead.slice(0, 12)} = PR 当前 head` }
  }
  if (typeof headRelation === 'function') {
    let outdated = null
    let mismatch = null
    let unknown = null
    for (const sha of heads) {
      const relation = headRelation(sha, normalizedHead, { acceptedHeads: heads })
      if (relation?.ok) return { state: 'valid', note: `签字提交 ${sha.slice(0, 12)}：${relation.note}` }
      if (relation?.state === 'outdated') outdated = relation
      else if (relation?.unknown) unknown = relation
      else if (relation) mismatch = relation
    }
    if (outdated) return { state: 'outdated', changedFiles: outdated.changedFiles ?? [], reason: outdated.reason }
    if (mismatch) return { state: 'mismatch', reason: mismatch.reason }
    return { state: 'unknown', reason: unknown?.reason ?? '算不了提交历史（fail-closed）' }
  }
  return { state: 'mismatch', reason: `签字提交 ${heads[0].slice(0, 12)} 与 PR 当前 head ${normalizedHead.slice(0, 12)} 对不上` }
}

/**
 * 底线签字判据（只判三句：是不是底线文件、签的是不是这个头、是不是作者自己）：
 *   · 接受可信成员在 PR 评论里的「通过 <提交号>」，也兼容 PR 正文里的「通过 <提交号>」；
 *   · 没签、或签了旧提交后又改了底线文件 → waiting（黄，不是红）；
 *   · 不通过、作者自己签、签错提交、算不了提交历史 → failure（红）。
 */
export function checkBottomLineReview(body, { bottomLine, comments = undefined, stage = 'merge', headSha = null, headRelation = undefined } = {}) {
  if (!bottomLine?.hit) {
    return { ok: true, status: 'pass', waitingForReview: false, applicable: false, lines: ['· 未碰底线（扣钱 / 放行权限 / 改存盘格式 / 动用户文件），无需签字'] }
  }

  const authors = parseAuthors(body)
  const fileList = (bottomLine.hits ?? []).slice(0, 4).map((h) => h.path).join('、')
  const fileSuffix = (bottomLine.hits?.length ?? 0) > 4 ? ` 等 ${bottomLine.hits.length} 份` : ''
  const whoHint = authors.raw.length ? `（作者 ${authors.raw.join('、')} 不能自签）` : ''
  const waitingTarget = `${bottomLine.labels.join('、')}${fileList ? `（${fileList}${fileSuffix}）` : ''}${whoHint}`

  const candidates = []
  const commentVerdicts = parseCommentVerdicts(comments)
  if (!commentVerdicts.ok) {
    return { ok: false, status: 'failure', waitingForReview: false, applicable: true, lines: [`✖ ${commentVerdicts.reason}`] }
  }
  const trustedComments = commentVerdicts.entries
    .filter((entry) => entry.verdict === 'pass' && !entry.blocked && isTrustedReviewerAssociation(entry.authorAssociation, { allowMissing: false }))
    .sort((a, b) => (Number.isFinite(b.ts) ? b.ts : 0) - (Number.isFinite(a.ts) ? a.ts : 0))
  candidates.push(...trustedComments)

  const bodyVerdict = parseBodyVerdict(body)
  if (bodyVerdict) {
    if (bodyVerdict.verdict === 'fail' || bodyVerdict.blocked || /^有条件通过/u.test(bodyVerdict.verdictLine.replace(/^[-*>\s`「]*【[^】\r\n]{1,32}】\s*/u, '').replace(/^[-*>\s`「]+/, ''))) {
      const msg = bodyVerdict.verdict === 'fail'
        ? `评审结论为不通过（${bodyVerdict.verdictLine.slice(0, 60)}）`
        : bodyVerdict.blocked
          ? `评审结论仍带未解除阻断（${bodyVerdict.verdictLine.slice(0, 60)}）`
          : `评审结论不是明确通过（${bodyVerdict.verdictLine.slice(0, 60)}）`
      return { ok: false, status: 'failure', waitingForReview: false, applicable: true, lines: [`✖ ${msg}`] }
    }
    if (bodyVerdict.verdict === 'pass') candidates.push(bodyVerdict)
  }

  if (candidates.length === 0) {
    const line = `⏳ 等非作者核对：${waitingTarget}；在评论或正文写「通过 <提交号>」后自动变绿`
    return { ok: stage === 'push', status: 'waiting', waitingForReview: stage !== 'push', applicable: true, lines: [line] }
  }

  let selfApprovedBy = null
  let outdatedResult = null
  let hardError = null
  for (const candidate of candidates) {
    const selfMatch = candidate.reviewers.find((r) => authors.keys.includes(LINE_ID_KEY(r)))
    if (selfMatch) {
      selfApprovedBy ??= selfMatch
      continue
    }
    const check = evaluateHeads(candidate.heads, headSha, headRelation)
    if (check.state === 'valid') {
      return {
        ok: true,
        status: 'pass',
        waitingForReview: false,
        applicable: true,
        lines: [`✅ 底线已核对通过（${bottomLine.labels.join('、')}，${check.note}）`],
      }
    }
    if (check.state === 'outdated') outdatedResult ??= check
    else hardError ??= check
  }

  if (outdatedResult) {
    const line = `⏳ ${outdatedResult.reason}，等非作者重新核对当前提交（${waitingTarget}）`
    return { ok: stage === 'push', status: 'waiting', waitingForReview: stage !== 'push', applicable: true, lines: [line] }
  }
  if (selfApprovedBy && !hardError) {
    return {
      ok: false,
      status: 'failure',
      waitingForReview: false,
      applicable: true,
      lines: [`✖ 审核人 ${selfApprovedBy} 也在作者名单中——作者自己签不算，须由非作者给出「通过 <提交号>」`],
    }
  }
  const msg = hardError?.reason ?? '签字提交与当前 head 对不上'
  if (stage === 'push' && hardError?.state !== 'unknown') {
    return { ok: true, status: 'waiting', waitingForReview: false, applicable: true, lines: [`⚠ ${msg}（推送档只提醒，合并档必过）`] }
  }
  return { ok: false, status: 'failure', waitingForReview: false, applicable: true, lines: [`✖ ${msg}`] }
}

function shannonEntropy(text) {
  const freq = new Map()
  for (const ch of text) freq.set(ch, (freq.get(ch) ?? 0) + 1)
  let h = 0
  for (const count of freq.values()) {
    const p = count / text.length
    h -= p * Math.log2(p)
  }
  return h
}

const VENDOR_SECRET_RULES = [
  { name: 'Anthropic API key', re: /\bsk-ant-[A-Za-z0-9_-]{24,}/g, minEntropy: 2.5 },
  { name: 'OpenAI 兼容 API key', re: /\bsk-(?!ant-)[A-Za-z0-9_-]{24,}\b/g, minEntropy: 2.5 },
  { name: 'GitHub token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b/g, minEntropy: 2.5 },
  { name: 'GitHub 细粒度 PAT', re: /\bgithub_pat_[A-Za-z0-9_]{60,}\b/g, minEntropy: 2.5 },
  { name: 'AWS Access Key ID', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, minEntropy: 2.0 },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g, minEntropy: 2.5 },
  { name: 'Slack token', re: /\bxox[abporsu]-[A-Za-z0-9-]{20,}/g, minEntropy: 2.5 },
  { name: 'Replicate API token', re: /\br8_[A-Za-z0-9]{37,}\b/g, minEntropy: 2.5 },
  { name: 'HuggingFace token', re: /\bhf_[A-Za-z0-9]{34,}\b/g, minEntropy: 2.5 },
]

const PRIVATE_KEY_RE = /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/
const BEARER_TOKEN_RE = /\bBearer\s+([A-Za-z0-9._-]{24,})\b/g
const KEYWORD_SECRET_RE = /\b(api[_-]?key|apikey|access[_-]?key|secret[_-]?key|auth[_-]?token|access[_-]?token|api[_-]?token|client[_-]?secret|private[_-]?key|password|passwd|db_?key|session_key)\b\s*[:=]\s*["'`]?([A-Za-z0-9+/=_-]{16,})["'`]?/gi
const FAKE_SECRET_WORD_RE = /^(?:placeholder|example|dummy|sample|test[-_]?only|your[-_]|changeme|redacted|xxx+|0+)$/i
const WECHAT_DBKEY_RE = /x'[0-9a-fA-F]{96}'/
const WXID_RE = /\bwxid_[a-z0-9]{8,}\b/
const LOCAL_PATH_RULES = [
  { name: 'macOS 个人目录路径', re: /(?:^|[\s(`'"[：:（「])\/Users\/[^\s)'"`\]，,；;）>]+/g },
  { name: 'macOS 本机临时路径', re: /(?:^|[\s(`'"[：:（「])\/private\/tmp\/[^\s)'"`\]，,；;）>]+/g },
  { name: 'Windows 个人目录路径', re: /(?:^|[\s(`'"[：:（「])[A-Za-z]:[\\/]Users[\\/][^\s)'"`\]，,；;）>]+/gi },
]

/** PR 正文严禁明文密钥、API key、token、私钥或本机个人路径（含代码块内，公开仓直接泄露）。 */
export function checkBodySecrets(body) {
  const text = String(body ?? '')
  const findings = []
  if (PRIVATE_KEY_RE.test(text)) findings.push('明文私钥块（PRIVATE KEY）')
  if (WECHAT_DBKEY_RE.test(text)) findings.push('明文微信 db_key')
  if (WXID_RE.test(text)) findings.push('个人 wxid 标识')
  for (const rule of VENDOR_SECRET_RULES) {
    for (const match of text.matchAll(rule.re)) {
      if (shannonEntropy(match[0]) >= rule.minEntropy) { findings.push(`${rule.name}（已脱敏，长度 ${match[0].length}）`); break }
    }
  }
  for (const match of text.matchAll(BEARER_TOKEN_RE)) {
    if (!FAKE_SECRET_WORD_RE.test(match[1]) && shannonEntropy(match[1]) >= 3.0) { findings.push(`Bearer token（已脱敏，长度 ${match[1].length}）`); break }
  }
  for (const match of text.matchAll(KEYWORD_SECRET_RE)) {
    if (!FAKE_SECRET_WORD_RE.test(match[2]) && shannonEntropy(match[2]) >= 3.0 && !/^[a-z]+(?:-[a-z]+){2,}$/i.test(match[2])) {
      findings.push(`明文凭证赋值 ${match[1]}（已脱敏，长度 ${match[2].length}）`)
      break
    }
  }
  for (const rule of LOCAL_PATH_RULES) {
    if (rule.re.test(text)) findings.push(`${rule.name}（请改用仓库相对路径或链接，勿暴露本机路径）`)
  }
  if (findings.length === 0) return { ok: true, lines: [] }
  return { ok: false, lines: findings.map((item) => `✖ 正文疑似泄露敏感信息：${item}`) }
}

/** 底线签字 + 留言否决 + 敏感信息防泄露汇总（机器算得出的自写净增、新依赖只展示、不拦人）。 */
export function runBodyBlockers({
  body,
  files,
  comments = undefined,
  selfWrittenGrowth = null,
  newDependencyNames = [],
  stage = 'merge',
  headSha = null,
  headRelation = undefined,
}) {
  const bottomLine = classifyBottomLine(files)
  const review = checkBottomLineReview(body, { bottomLine, comments, stage, headSha, headRelation })
  const commentVeto = checkCommentVeto(comments, { body, headSha, headRelation })
  const secrets = checkBodySecrets(body)

  const infoLines = []
  if (selfWrittenGrowth > 0) infoLines.push(`ℹ 自写登记范围净增 +${selfWrittenGrowth} 行（仅供参考，登记表由 check:self-written 守，不拦正文）`)
  if (newDependencyNames.length > 0) infoLines.push(`ℹ 新引进依赖：${newDependencyNames.join('、')}（仅供参考，不拦正文）`)
  const modifiedLabTiles = (files ?? [])
    .filter((f) => f && f.status !== 'A' && f.status !== 'added')
    .map((f) => /^src\/devlab\/designLab\/.*\/__snapshots__\/([^/]+)\.snap$/i.exec(String(f.path ?? '').replaceAll('\\', '/'))?.[1] ?? null)
    .filter(Boolean)
  if (modifiedLabTiles.length > 0) {
    infoLines.push(`ℹ 改了 ${modifiedLabTiles.length} 格批过的样子：${modifiedLabTiles.slice(0, 3).join('、')}`)
  }

  const hasHardFailure = (!review.ok && !review.waitingForReview) || (!commentVeto.ok && !commentVeto.waitingForReview) || !secrets.ok
  const ok = review.ok && commentVeto.ok && secrets.ok
  const waitingForReview = !hasHardFailure && Boolean(review.waitingForReview || commentVeto.waitingForReview)
  const status = ok ? 'pass' : (waitingForReview ? 'waiting' : 'failure')
  const headerLine = bottomLine.hit
    ? `· 底线命中：${bottomLine.labels.join('、')}（${bottomLine.hits.slice(0, 4).map((h) => h.path).join('、')}${bottomLine.hits.length > 4 ? ' …' : ''}）`
    : '· 未碰底线（扣钱 / 放行权限 / 改存盘格式 / 动用户文件）'

  return {
    bottomLine,
    blockers: { review, commentVeto, secrets },
    ok,
    waitingForReview,
    status,
    lines: [headerLine, ...review.lines, ...commentVeto.lines, ...secrets.lines, ...infoLines],
  }
}
