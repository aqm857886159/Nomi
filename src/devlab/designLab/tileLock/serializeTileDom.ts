/**
 * 把单个样张格的可见 DOM 序列化为稳定的结构文本，供 Vitest `toMatchFileSnapshot` 锁住批过的样子。
 *
 * 记录内容：按顺序的可见词、按钮及名字/状态、图标名、占位字、嵌套层级（谁在谁里面）、组件的 className。
 * 抹平动态噪声：UUID、React/Mantine/Radix 生成编号、时间戳、blob/data-url 长度细节、空白差异。
 */

const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'link', 'meta'])
const SEMANTIC_TAGS = new Set([
  'button', 'a', 'input', 'textarea', 'select', 'option',
  'img', 'video', 'audio', 'canvas',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'nav', 'header', 'footer', 'aside', 'main', 'section', 'article', 'form',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'ul', 'ol', 'li', 'label', 'dialog', 'details', 'summary',
])

const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi
const GENERATED_ID_RE = /\b(?:mantine|radix|react-aria|tiptap)-[a-z0-9_-]{4,}\b|:[rR][0-9a-zA-Z]+:|«[rR][0-9a-zA-Z]+»/g
const ISO_TIME_RE = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?\b/g
const CLOCK_TIME_RE = /\b(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?\b/g
const BLOB_URL_RE = /\bblob:[^\s"')]+/g
const DATA_URI_RE = /\bdata:(image\/[a-z0-9.+-]+);base64,[A-Za-z0-9+/=]+/gi

export function normalizeDynamicText(raw: string): string {
  return raw
    .replace(UUID_RE, '<uuid>')
    .replace(GENERATED_ID_RE, '<id>')
    .replace(ISO_TIME_RE, '<iso-time>')
    .replace(CLOCK_TIME_RE, '<time>')
    .replace(BLOB_URL_RE, 'blob:<url>')
    .replace(DATA_URI_RE, 'data:$1;base64')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeClassName(el: Element): string {
  const raw = typeof el.className === 'string'
    ? el.className
    : (el.getAttribute('class') ?? '')
  if (!raw.trim()) return ''
  const tokens = raw
    .trim()
    .split(/\s+/)
    .map((token) => token.replace(GENERATED_ID_RE, '<id>'))
    .filter(Boolean)
  return tokens.join(' ')
}

function isHiddenElement(el: Element): boolean {
  if (el.hasAttribute('hidden')) return true
  const tag = el.tagName.toLowerCase()
  if (SKIP_TAGS.has(tag)) return true
  const styleAttr = el.getAttribute('style') ?? ''
  if (/(?:^|;)\s*display\s*:\s*none\b/i.test(styleAttr)) return true
  if (/(?:^|;)\s*visibility\s*:\s*hidden\b/i.test(styleAttr)) return true
  return false
}

function extractIconLabel(svg: Element): string {
  const cls = normalizeClassName(svg)
  const tabler = /\btabler-icon-([a-z0-9-]+)\b/.exec(cls)
  if (tabler) return tabler[1]
  const dataIcon = svg.getAttribute('data-icon') || svg.getAttribute('data-testid')
  if (dataIcon) return normalizeDynamicText(dataIcon)
  const aria = svg.getAttribute('aria-label')
  if (aria) return normalizeDynamicText(aria)
  const titleEl = svg.querySelector('title')
  if (titleEl?.textContent?.trim()) return normalizeDynamicText(titleEl.textContent)
  const viewBox = svg.getAttribute('viewBox')
  return viewBox ? `svg(${viewBox})` : 'svg'
}

function elementDirectText(el: Element): string {
  const parts: string[] = []
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === 3) {
      const text = normalizeDynamicText(child.textContent ?? '')
      if (text) parts.push(text)
    }
  }
  return parts.join(' ')
}

function formatElementHeader(el: Element): string {
  const tag = el.tagName.toLowerCase()
  if (tag === 'svg') {
    const iconName = extractIconLabel(el)
    const cls = normalizeClassName(el)
    return cls ? `<icon name="${iconName}" class="${cls}">` : `<icon name="${iconName}">`
  }

  const attrs: string[] = []
  const role = el.getAttribute('role')
  if (role) attrs.push(`role="${role}"`)
  const typeAttr = el.getAttribute('type')
  if (typeAttr && (tag === 'input' || tag === 'button')) attrs.push(`type="${typeAttr}"`)
  const testId = el.getAttribute('data-testid')
  if (testId) attrs.push(`testid="${normalizeDynamicText(testId)}"`)
  const board = el.getAttribute('data-board')
  if (board) attrs.push(`board="${normalizeDynamicText(board)}"`)
  const ariaLabel = el.getAttribute('aria-label')
  if (ariaLabel) attrs.push(`aria-label="${normalizeDynamicText(ariaLabel)}"`)
  const title = el.getAttribute('title')
  if (title) attrs.push(`title="${normalizeDynamicText(title)}"`)
  const placeholder = el.getAttribute('placeholder') || el.getAttribute('data-placeholder')
  if (placeholder) attrs.push(`placeholder="${normalizeDynamicText(placeholder)}"`)
  if (tag === 'img') {
    const alt = el.getAttribute('alt')
    if (alt) attrs.push(`alt="${normalizeDynamicText(alt)}"`)
  }
  if ((tag === 'input' || tag === 'textarea') && 'value' in el) {
    const val = normalizeDynamicText(String((el as HTMLInputElement).value ?? ''))
    if (val) attrs.push(`value="${val}"`)
  }
  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') attrs.push('disabled')
  for (const stateAttr of ['aria-pressed', 'aria-selected', 'aria-checked', 'aria-expanded', 'data-active', 'data-state']) {
    const val = el.getAttribute(stateAttr)
    if (val !== null && val !== '' && val !== 'false') attrs.push(`${stateAttr}="${val}"`)
  }
  const cls = normalizeClassName(el)
  if (cls) attrs.push(`class="${cls}"`)

  return attrs.length > 0 ? `<${tag} ${attrs.join(' ')}>` : `<${tag}>`
}

function isInterestingElement(el: Element): boolean {
  const tag = el.tagName.toLowerCase()
  if (tag === 'svg' || SEMANTIC_TAGS.has(tag)) return true
  if (normalizeClassName(el)) return true
  return Boolean(
    el.getAttribute('role')
    || el.getAttribute('data-testid')
    || el.getAttribute('data-board')
    || el.getAttribute('aria-label')
    || el.getAttribute('title')
    || el.getAttribute('placeholder')
    || el.getAttribute('data-placeholder'),
  )
}

function serializeNode(node: Node, depth: number, lines: string[]): void {
  if (node.nodeType === 3) {
    const text = normalizeDynamicText(node.textContent ?? '')
    if (text) lines.push(`${'  '.repeat(depth)}"${text}"`)
    return
  }
  if (node.nodeType !== 1) return
  const el = node as Element
  if (isHiddenElement(el)) return

  const tag = el.tagName.toLowerCase()
  if (tag === 'svg') {
    lines.push(`${'  '.repeat(depth)}${formatElementHeader(el)}`)
    return
  }

  const keepSelf = isInterestingElement(el)
  const childLines: string[] = []
  const nextDepth = keepSelf ? depth + 1 : depth

  for (const child of Array.from(el.childNodes)) {
    serializeNode(child, nextDepth, childLines)
  }

  if (!keepSelf) {
    lines.push(...childLines)
    return
  }

  // Leaf semantic element with pure text only: keep compact on one line for readability
  const isSimpleLeaf =
    childLines.length === 1
    && el.children.length === 0
    && elementDirectText(el).length > 0

  if (isSimpleLeaf) {
    lines.push(`${'  '.repeat(depth)}${formatElementHeader(el)} "${elementDirectText(el)}"`)
    return
  }

  // Skip completely empty non-interactive generic divs/spans that carry neither text nor semantic children
  if (childLines.length === 0 && !SEMANTIC_TAGS.has(tag) && !el.getAttribute('role') && !el.getAttribute('data-board') && !el.getAttribute('data-testid') && !el.getAttribute('aria-label') && !el.getAttribute('data-placeholder')) {
    return
  }

  lines.push(`${'  '.repeat(depth)}${formatElementHeader(el)}`)
  lines.push(...childLines)
}

/**
 * 序列化一格的可见 DOM（包含舞台本体 + 挂到 document.body 的可见 Portal，如菜单/弹层/Toast）。
 */
export function serializeTileDom(shotContainer: Element, docBody: Element): string {
  const lines: string[] = []
  for (const child of Array.from(shotContainer.childNodes)) {
    serializeNode(child, 0, lines)
  }

  // 收集 body 下不属于舞台宿主的可见 portal（Radix Menu / Tooltip / Mantine Modal / Notifications）
  const portalLines: string[] = []
  const hostRoot = shotContainer.closest('[data-tile-lock-root="true"]') ?? shotContainer
  for (const sibling of Array.from(docBody.children)) {
    if (sibling === hostRoot) continue
    if (isHiddenElement(sibling)) continue
    const sub: string[] = []
    serializeNode(sibling, 1, sub)
    if (sub.length > 0) portalLines.push(...sub)
  }

  if (portalLines.length > 0) {
    lines.push('<portals>')
    lines.push(...portalLines)
  }

  return `${lines.join('\n')}\n`
}
