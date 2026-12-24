// 正文里的逐行声明。示例代码中的文字不作承诺，也不能充当归属声明。
function* proseLines(body) {
  let inFence = false
  for (const raw of String(body || '').split(/\r?\n/)) {
    if (/^\s*```/.test(raw)) { inFence = !inFence; continue }
    if (inFence) continue
    yield raw
  }
}

const PACKAGE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i
const FILE = /^(?:[\p{L}\d_@.-]+\/)*[\p{L}\d_@.-]+\.[a-z0-9]+$/iu

function validOwner(value) {
  const match = /^(现成库|唯一主人)\s*[（(]\s*(`?)([^\s`（）()]+)\2\s*[）)]$/.exec(value)
  if (!match) return false
  const [, kind, , name] = match
  if (/^(?:无|待定|不适用|自行实现|tbd|todo|none|null)$/i.test(name)) return false
  return kind === '现成库' ? PACKAGE.test(name) : FILE.test(name) && !name.split('/').includes('..')
}

export function checkSingleOwner(body, title, files) {
  if (!/^\s*(?:feat|fix)(?:\([^)]+\))?!?\s*[:：]/i.test(title) || !files.some(({ path }) => /^(?:src|electron)\//.test(path))) {
    return { ok: true, lines: [] }
  }
  const owners = []
  for (const line of proseLines(String(body ?? '').replace(/<!--[\s\S]*?(?:-->|$)/g, ''))) {
    const match = /^\s*(?:[-*]\s+)?归谁\s*[:：](.*)$/.exec(line)
    if (match) owners.push(match[1].trim())
  }
  if (owners.length !== 1 || !validOwner(owners[0])) {
    return { ok: false, lines: ['✖ 改动 src/ 或 electron/ 的 feat / fix 请写一行「归谁：现成库（包名）」或「归谁：唯一主人（仓库相对文件路径）」。'] }
  }
  return { ok: true, lines: [`✅ 归谁：${owners[0]}`] }
}

/**
 * 正文里的「承诺」：写下「后续提交 / 等 X 合入后再做」，合并时没人回头核对——#1136 正文自己写了「加节点条等 #1133 合入后作为本 PR 后续提交」，
 * 结果没做就合进去了，用户看真 App 才发现（2026-10-10，逃逸账本 FB-20261010-shell-canvas-chrome-parity）。
 * 判据：正文某一行出现承诺措辞，且这一行没有标「已完成 <提交号>」或「移交 <PR / 待办 / 文档>」，合并档判红（推送档只警告）。
 * 标法只认这两种——「已完成」要带提交号（让人能核）；「移交」要有去处（#PR、待办编号、docs/ 路径），不许一句「以后再说」。
 */
export const DEFERRED_PROMISE = /后续提交|后续\s*PR|后面(?:再)?(?:补|做|提交)|之后(?:再)?(?:补|做)|稍后(?:补|提交)|(?:等|待)\s*[^。\n;；]{0,30}?(?:合入|合并|落地)\s*后/
const PROMISE_SETTLED = /已完成\s*[`(（]?\s*[0-9a-f]{7,40}\b|移交\s*[：:]?\s*(?:#\d+|PR\s*#?\d+|待办\s*\S+|docs\/\S+)/
/** 这条规则生效日：之前开的 PR 只警告（它们的正文不是按这条写的）。 */
export const PROMISE_RULE_EFFECTIVE_AT = '2026-10-10T00:00:00Z'

export function checkDeferredPromises(body, { stage = 'merge', createdAt = null, enforce = false } = {}) {
  const offending = []
  for (const raw of proseLines(body)) {
    if (DEFERRED_PROMISE.test(raw) && !PROMISE_SETTLED.test(raw)) offending.push(raw.trim().slice(0, 120))
  }
  if (offending.length === 0) return { ok: true, lines: [] }
  const grandfathered = !enforce && createdAt && new Date(createdAt) < new Date(PROMISE_RULE_EFFECTIVE_AT)
  const soft = stage === 'push' || grandfathered
  const head = soft ? '⚠' : '✖'
  return {
    ok: soft,
    lines: [
      `${head} PR 正文里有没落实的承诺（「后续提交 / 等 … 合入后」这类），每一条要标「已完成 <提交号>」或「移交 <#PR / 待办编号 / docs 路径>」：${grandfathered ? '（规则生效前开的 PR，只警告）' : stage === 'push' ? '（推送档只警告，「PR Body」检查与合并前扫描判红）' : ''}`,
      ...offending.map((line) => `    - ${line}`),
    ],
  }
}
