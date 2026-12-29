/**
 * 把单个样张格的「人看得见的内容」按从上到下阅读顺序序列化为文本，供 Vitest `toMatchFileSnapshot` 锁住批过的样子。
 *
 * 只记人看得见的，不记写法：
 * - 记：看得见的字；按钮/页签/链接/输入框/下拉/开关/勾选/单选/菜单项/滑块/进度（角色、名字、提示语、选中、不能点）；
 *   图标名；图片和视频（有没有、说明文字）。
 * - 层次只留：弹窗、菜单、列表、分组。
 * - 不记：空壳 div、class、style、data-*、testid、HTML 标签名。
 * - 颜色、大小、间距由每天主干截图对比（Lab Daily）把关。
 */

const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'link', 'meta'])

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

function rawClassString(el: Element): string {
  return typeof el.className === 'string' ? el.className : (el.getAttribute('class') ?? '')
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

function extractIconName(svg: Element): string {
  const cls = rawClassString(svg)
  const tabler = /\btabler-icon-([a-z0-9-]+)\b/.exec(cls)
  if (tabler) return tabler[1]
  if (/\bnomi-logo-mark\b/.test(cls)) return 'nomi-logo'
  if (/\bnomi-loading-mark\b/.test(cls)) return 'nomi-loading'
  const dataIcon = svg.getAttribute('data-icon')
  if (dataIcon) return normalizeDynamicText(dataIcon)
  const aria = svg.getAttribute('aria-label')
  if (aria) return normalizeDynamicText(aria)
  const titleEl = svg.querySelector('title')
  if (titleEl?.textContent?.trim()) return normalizeDynamicText(titleEl.textContent)
  const viewBox = svg.getAttribute('viewBox')
  return viewBox ? `svg(${viewBox})` : 'svg'
}

function collectVisibleText(node: Node): string {
  if (node.nodeType === 3) return normalizeDynamicText(node.textContent ?? '')
  if (node.nodeType !== 1) return ''
  const el = node as Element
  if (isHiddenElement(el)) return ''
  if (el.tagName.toLowerCase() === 'svg') return ''
  const parts: string[] = []
  for (const child of Array.from(el.childNodes)) {
    const chunk = collectVisibleText(child)
    if (chunk) parts.push(chunk)
  }
  return normalizeDynamicText(parts.join(' '))
}

function collectIcons(el: Element): string[] {
  const icons: string[] = []
  const walk = (node: Element) => {
    for (const child of Array.from(node.children)) {
      if (isHiddenElement(child)) continue
      if (child.tagName.toLowerCase() === 'svg') {
        icons.push(extractIconName(child))
      } else {
        walk(child)
      }
    }
  }
  walk(el)
  return icons
}

function labelledByText(el: Element): string {
  const ids = (el.getAttribute('aria-labelledby') ?? '').trim().split(/\s+/).filter(Boolean)
  if (!ids.length) return ''
  const doc = el.ownerDocument
  const parts = ids
    .map((id) => doc?.getElementById(id))
    .filter((target): target is HTMLElement => Boolean(target))
    .map((target) => collectVisibleText(target))
    .filter(Boolean)
  return normalizeDynamicText(parts.join(' '))
}

function accessibleLabel(el: Element): string {
  const aria = normalizeDynamicText(el.getAttribute('aria-label') ?? '')
  if (aria) return aria
  return labelledByText(el)
}

function isDisabled(el: Element): boolean {
  return el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true'
}

function isSelectedOrChecked(el: Element): boolean {
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio') && el.checked) return true
  for (const attr of ['aria-pressed', 'aria-selected', 'aria-checked', 'data-active']) {
    if (el.getAttribute(attr) === 'true') return true
  }
  return el.getAttribute('data-state') === 'checked' || el.getAttribute('data-state') === 'on'
}

type StructuralKind = '弹窗' | '菜单' | '列表' | '分组'

function structuralKindOf(el: Element): StructuralKind | null {
  const tag = el.tagName.toLowerCase()
  const role = (el.getAttribute('role') ?? '').toLowerCase()
  if (tag === 'dialog' || role === 'dialog' || role === 'alertdialog') return '弹窗'
  if (role === 'menu' || role === 'menubar' || role === 'listbox') return '菜单'
  if (tag === 'ul' || tag === 'ol' || tag === 'table' || role === 'list' || role === 'tablist' || role === 'table' || role === 'tree') return '列表'
  if (tag === 'fieldset' || role === 'group' || role === 'radiogroup' || role === 'toolbar') return '分组'
  if ((tag === 'section' || role === 'region') && accessibleLabel(el)) return '分组'
  return null
}

function structuralLabelOf(el: Element, kind: StructuralKind): string {
  const label = accessibleLabel(el)
  if (label) return label
  if (kind === '分组' && el.tagName.toLowerCase() === 'fieldset') {
    const legend = el.querySelector(':scope > legend')
    if (legend) return collectVisibleText(legend)
  }
  return ''
}

type ControlKind =
  | '按钮'
  | '页签'
  | '链接'
  | '输入框'
  | '下拉'
  | '开关'
  | '勾选'
  | '单选'
  | '菜单项'
  | '滑块'
  | '进度'

function controlKindOf(el: Element): ControlKind | null {
  const tag = el.tagName.toLowerCase()
  const role = (el.getAttribute('role') ?? '').toLowerCase()
  if (role === 'tab') return '页签'
  if (role === 'menuitem' || role === 'option') return '菜单项'
  if (role === 'switch') return '开关'
  if (role === 'checkbox' || role === 'menuitemcheckbox') return '勾选'
  if (role === 'radio' || role === 'menuitemradio') return '单选'
  if (role === 'slider') return '滑块'
  if (role === 'progressbar') return '进度'
  if (role === 'combobox') return '下拉'
  if (role === 'textbox' || role === 'searchbox' || role === 'spinbutton') return '输入框'
  if (role === 'link') return '链接'
  if (role === 'button') return '按钮'
  if (tag === 'button') return '按钮'
  if (tag === 'a' && el.hasAttribute('href')) return '链接'
  if (tag === 'textarea') return '输入框'
  if (tag === 'select') return '下拉'
  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase()
    if (type === 'hidden') return null
    if (type === 'checkbox') return '勾选'
    if (type === 'radio') return '单选'
    if (type === 'range') return '滑块'
    if (type === 'button' || type === 'submit' || type === 'reset') return '按钮'
    return '输入框'
  }
  return null
}

function hasNestedControlsOrStructure(el: Element): boolean {
  for (const desc of Array.from(el.querySelectorAll('*'))) {
    if (isHiddenElement(desc)) continue
    if (controlKindOf(desc) !== null || structuralKindOf(desc) !== null) return true
    const tag = desc.tagName.toLowerCase()
    if (tag === 'img' || tag === 'video' || tag === 'audio') return true
  }
  return false
}

function formatControlLine(el: Element, kind: ControlKind): string {
  const tag = el.tagName.toLowerCase()
  const parts: string[] = [kind]
  const aria = accessibleLabel(el)
  const title = normalizeDynamicText(el.getAttribute('title') ?? '')
  const placeholder = normalizeDynamicText(
    el.getAttribute('placeholder')
    ?? el.getAttribute('data-placeholder')
    ?? el.closest('[data-placeholder]')?.getAttribute('data-placeholder')
    ?? '',
  )

  let visibleText = ''
  if (tag === 'input') {
    const input = el as HTMLInputElement
    const type = (input.type || 'text').toLowerCase()
    if (type === 'button' || type === 'submit' || type === 'reset') {
      visibleText = normalizeDynamicText(input.value ?? '')
    }
  } else if (tag === 'select') {
    const select = el as HTMLSelectElement
    const selectedOpt = select.selectedOptions?.[0]
    visibleText = normalizeDynamicText(selectedOpt?.textContent ?? '')
  } else if (tag !== 'textarea') {
    visibleText = collectVisibleText(el)
  }

  const primaryName = kind === '输入框' || kind === '滑块' || kind === '进度'
    ? aria
    : (visibleText || aria)

  if (primaryName) parts.push(`「${primaryName}」`)
  if (aria && primaryName && aria !== primaryName) parts.push(`语义名：${aria}`)
  if (title && title !== primaryName && title !== aria) parts.push(`提示：${title}`)
  if (placeholder) parts.push(`占位：${placeholder}`)

  if (kind === '输入框') {
    const val = (tag === 'input' || tag === 'textarea')
      ? normalizeDynamicText(String((el as HTMLInputElement).value ?? ''))
      : visibleText
    if (val && val !== primaryName) parts.push(`值：${val}`)
  } else if (kind === '下拉') {
    const val = tag === 'select'
      ? ''
      : normalizeDynamicText(el.getAttribute('value') ?? '')
    if (val && val !== primaryName) parts.push(`值：${val}`)
  } else if (kind === '滑块' || kind === '进度') {
    const val = normalizeDynamicText(
      el.getAttribute('aria-valuetext')
      ?? el.getAttribute('aria-valuenow')
      ?? (tag === 'input' ? String((el as HTMLInputElement).value ?? '') : ''),
    )
    if (val) parts.push(`值：${val}`)
  }

  const icons = collectIcons(el)
  if (icons.length > 0) parts.push(`图标：${icons.join(',')}`)
  if (isSelectedOrChecked(el)) parts.push('选中')
  if (el.getAttribute('aria-expanded') === 'true') parts.push('展开')
  if (isDisabled(el)) parts.push('不能点')

  return parts.join(' ')
}

function formatMediaLine(el: Element): string | null {
  const tag = el.tagName.toLowerCase()
  if (tag === 'img') {
    const hasSrc = Boolean((el.getAttribute('src') ?? '').trim())
    const alt = normalizeDynamicText(el.getAttribute('alt') ?? el.getAttribute('title') ?? accessibleLabel(el))
    return alt ? `图片（${hasSrc ? '有' : '空'}）「${alt}」` : `图片（${hasSrc ? '有' : '空'}）`
  }
  if (tag === 'video') {
    const hasSrc = Boolean((el.getAttribute('src') ?? '').trim() || el.querySelector('source[src]'))
    const label = normalizeDynamicText(accessibleLabel(el) || (el.getAttribute('title') ?? ''))
    return label ? `视频（${hasSrc ? '有' : '空'}）「${label}」` : `视频（${hasSrc ? '有' : '空'}）`
  }
  if (tag === 'audio') {
    const hasSrc = Boolean((el.getAttribute('src') ?? '').trim() || el.querySelector('source[src]'))
    const label = normalizeDynamicText(accessibleLabel(el) || (el.getAttribute('title') ?? ''))
    return label ? `音频（${hasSrc ? '有' : '空'}）「${label}」` : `音频（${hasSrc ? '有' : '空'}）`
  }
  if (tag === 'canvas') {
    const label = normalizeDynamicText(accessibleLabel(el) || (el.getAttribute('title') ?? ''))
    return label ? `画布「${label}」` : '画布'
  }
  return null
}

function containsSpecialDescendant(el: Element): boolean {
  for (const desc of Array.from(el.querySelectorAll('*'))) {
    if (isHiddenElement(desc)) continue
    const tag = desc.tagName.toLowerCase()
    if (tag === 'svg' || tag === 'img' || tag === 'video' || tag === 'audio' || tag === 'canvas') return true
    if (controlKindOf(desc) !== null || structuralKindOf(desc) !== null) return true
    if (desc.getAttribute('data-placeholder')) return true
  }
  return false
}

function pushText(lines: string[], depth: number, text: string): void {
  const clean = normalizeDynamicText(text)
  if (!clean) return
  lines.push(`${'  '.repeat(depth)}字：${clean}`)
}

function serializeElement(el: Element, depth: number, lines: string[]): void {
  if (isHiddenElement(el)) return
  const tag = el.tagName.toLowerCase()

  if (tag === 'svg') {
    lines.push(`${'  '.repeat(depth)}图标：${extractIconName(el)}`)
    return
  }

  const mediaLine = formatMediaLine(el)
  if (mediaLine) {
    lines.push(`${'  '.repeat(depth)}${mediaLine}`)
    return
  }

  const controlKind = controlKindOf(el)
  if (controlKind !== null) {
    // 某些整张卡片标成 role="button"，里面还嵌套了别的按钮或图片：展开内部避免吞掉子元素
    if (tag !== 'button' && tag !== 'input' && tag !== 'textarea' && tag !== 'select' && hasNestedControlsOrStructure(el)) {
      const label = accessibleLabel(el)
      const header = label ? `${controlKind}「${label}」` : controlKind
      const childLines: string[] = []
      serializeChildren(el, depth + 1, childLines)
      if (childLines.length > 0 || label) {
        lines.push(`${'  '.repeat(depth)}${header}`)
        lines.push(...childLines)
      }
      return
    }
    lines.push(`${'  '.repeat(depth)}${formatControlLine(el, controlKind)}`)
    return
  }

  const structKind = structuralKindOf(el)
  if (structKind !== null) {
    const childLines: string[] = []
    serializeChildren(el, depth + 1, childLines)
    if (childLines.length === 0) return
    const label = structuralLabelOf(el, structKind)
    lines.push(`${'  '.repeat(depth)}${label ? `${structKind}「${label}」` : structKind}`)
    lines.push(...childLines)
    return
  }

  // 纯文字子树（无任何控件/图标/媒体/层次结构）：合并成一行「字：…」，换外层 span/div 写法绝不红
  if (!containsSpecialDescendant(el) && !el.getAttribute('data-placeholder')) {
    pushText(lines, depth, collectVisibleText(el))
    return
  }

  serializeChildren(el, depth, lines)
}

function serializeChildren(parent: Element, depth: number, lines: string[]): void {
  let pendingText: string[] = []
  const flushText = () => {
    if (pendingText.length === 0) return
    pushText(lines, depth, pendingText.join(' '))
    pendingText = []
  }

  for (const child of Array.from(parent.childNodes)) {
    if (child.nodeType === 3) {
      const chunk = normalizeDynamicText(child.textContent ?? '')
      if (chunk) pendingText.push(chunk)
      continue
    }
    if (child.nodeType !== 1) continue
    const el = child as Element
    if (isHiddenElement(el)) continue
    const tag = el.tagName.toLowerCase()
    const isInlineTextOnly = (tag === 'span' || tag === 'strong' || tag === 'em' || tag === 'b' || tag === 'i' || tag === 'code' || tag === 'small' || tag === 'mark')
      && controlKindOf(el) === null
      && structuralKindOf(el) === null
      && !containsSpecialDescendant(el)
    if (isInlineTextOnly) {
      const chunk = collectVisibleText(el)
      if (chunk) pendingText.push(chunk)
      continue
    }
    flushText()
    serializeElement(el, depth, lines)
  }
  flushText()
}

/**
 * 序列化一格人看得见的内容（包含舞台本体 + 挂到 document.body 的可见弹层/菜单/提示）。
 */
export function serializeTileDom(shotContainer: Element, docBody: Element): string {
  const lines: string[] = []
  serializeChildren(shotContainer, 0, lines)

  const hostRoot = shotContainer.closest('[data-tile-lock-root="true"]') ?? shotContainer
  for (const sibling of Array.from(docBody.children)) {
    if (sibling === hostRoot) continue
    if (isHiddenElement(sibling)) continue
    serializeElement(sibling, 0, lines)
  }

  return `${lines.join('\n')}\n`
}
