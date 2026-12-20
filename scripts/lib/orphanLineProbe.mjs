// 短末行量具（量具 v2，2026-12-13 立）：一段文字排成多行后，最后一行只剩 1–2 个真字（标点、空格不算）
// 或只剩一个很短的英文单词，就是「孤字」——排版很丑，且应当由文字原件的 `text-wrap` 统一解决，不靠逐处手调。
//
// 判红：末行真字全是 CJK 且 ≤2 个；或末行只有一个英文词、真字 ≤12 个；并且末行宽度 <50% 最宽一行。整段只有一行不算。
// 做法：逐字取位置、按行（纵向中心差 >4px 为新行）分组，只数最后一行。
//
// 返回项带 shortLabel（整段 ≤3 个英文词或 ≤6 个中文真字的短标签）与 longBlock（>6 行），调用方只列表、不判红。
// 用在两处：官网构建后的页面（`scripts/check-site-orphan-lines.mjs`，三种宽度）与设计实验室每格
// （`tests/ux/design-lab/design-lab.orphan-lines.spec.mjs`，中英 × 默认 / 最窄）。
// 不量：不平衡的文字（名单只有一份：src/design/unbalancedText.json，CSS 也读它——等宽块、可编辑区、流式中的模型输出；
// 下面读成 UNBALANCED_TEXT_SELECTOR，由调用方当参数传进浏览器）、读屏专用的 1px 块、line-clamp 截断的块（可见部分以省略号收尾）、输入框里的字。
// `probeOrphanLines` 会被 `page.evaluate` 序列化进浏览器，所以必须自包含：不许引用模块里的任何别的名字。

import fs from 'node:fs'

/** 不平衡的文字（唯一名单，与 tailwind.config.ts 的根上例外同读一份 JSON）。 */
export const UNBALANCED_TEXT_SELECTOR = JSON.parse(fs.readFileSync(new URL('../../src/design/unbalancedText.json', import.meta.url), 'utf8')).selector

/** 在页面里跑：返回孤字列表（空 = 通过）。`unbalancedSelector` 必传：`page.evaluate(probeOrphanLines, UNBALANCED_TEXT_SELECTOR)`。 */
export function probeOrphanLines(unbalancedSelector) {
  if (typeof unbalancedSelector !== 'string' || !unbalancedSelector) throw new Error('probeOrphanLines 要传「不平衡」名单（本模块导出的 UNBALANCED_TEXT_SELECTOR）')
  const PUNCT_OR_SPACE = /[\s\p{P}\p{S}]/u
  const CJK = /[㐀-鿿぀-ヿ]/
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'svg', 'IFRAME', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'OPTION', 'PRE', 'CODE', 'KBD', 'SAMP'])
  const out = []
  const blocks = [...document.querySelectorAll('body *')].filter((el) => {
    if (SKIP_TAGS.has(el.tagName)) return false
    const style = getComputedStyle(el)
    if (style.display === 'inline' || style.display === 'none' || style.visibility === 'hidden') return false
    if (!el.checkVisibility?.({ checkVisibilityCSS: true })) return false
    // 读屏专用的 1px 隐藏块、被 line-clamp 截断的块（可见的最后一行以「…」收尾，被截掉的行看不见）都不是排版对象。
    if (el.getBoundingClientRect().width < 8) return false
    // 自己或任一祖先带 line-clamp：可见行数由截断说了算（卡片标题 line-clamp-1 里的 <p> 折成两行，第二行根本看不见）。
    for (let node = el; node; node = node.parentElement) {
      const clamp = getComputedStyle(node).webkitLineClamp
      if (clamp && clamp !== 'none') return false
    }
    const hasOwnText = [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())
    if (!hasOwnText) return false
    // 不平衡的文字（还在变的字、等宽块）换行规则对它是「普通换行」，末行长短不归它管，不量。
    if (el.closest(unbalancedSelector)) return false
    return ![...el.children].some((child) => getComputedStyle(child).display !== 'inline')
  })
  for (const el of blocks) {
    const chars = []
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let node
    while ((node = walker.nextNode())) {
      for (let i = 0; i < node.length; i += 1) {
        const range = document.createRange()
        range.setStart(node, i)
        range.setEnd(node, i + 1)
        const box = range.getBoundingClientRect()
        if (box.width > 0) chars.push([Math.round(box.top + box.height / 2), node.data[i], box.left, box.right])
      }
    }
    if (!chars.length) continue
    const tops = [...new Set(chars.map((c) => c[0]))].sort((a, b) => a - b)
    const lines = []
    for (const top of tops) if (!lines.length || top - lines[lines.length - 1] > 4) lines.push(top)
    if (lines.length < 2) continue
    const last = lines[lines.length - 1]
    const lastText = chars.filter((c) => Math.abs(c[0] - last) <= 4).map((c) => c[1]).join('')
    // 末行宽度要明显短于最宽的一行（<50%）才算孤字：窄栏里每行本来只放 3–4 个字，末行 2 个字已经是半行以上，不丑。
    const extent = (rows) => Math.max(...rows.map((c) => c[3])) - Math.min(...rows.map((c) => c[2]))
    const lastRows = chars.filter((c) => Math.abs(c[0] - last) <= 4)
    const widest = Math.max(...lines.map((top) => extent(chars.filter((c) => Math.abs(c[0] - top) <= 4))))
    if (extent(lastRows) >= widest * 0.5) continue
    const real = [...lastText].filter((ch) => !PUNCT_OR_SPACE.test(ch))
    const cjk = real.filter((ch) => CJK.test(ch)).length
    const latinWords = lastText.trim().split(/\s+/).filter((word) => /[A-Za-z0-9]/.test(word)).length
    const bad = (cjk > 0 && cjk <= 2 && latinWords === 0) || (cjk === 0 && latinWords === 1 && real.length <= 12)
    if (!bad) continue
    // 整段本来就很短（≤3 个英文词或 ≤6 个中文真字）的标签：是窄格子的布局问题（该整块不断开或加宽），不是换行规则的事，单列不判红。
    const wholeReal = [...el.textContent].filter((ch) => !PUNCT_OR_SPACE.test(ch))
    const wholeCjk = wholeReal.filter((ch) => CJK.test(ch)).length
    const wholeWords = el.textContent.trim().split(/\s+/).filter((word) => /[A-Za-z0-9]/.test(word)).length
    const shortLabel = wholeCjk <= 6 && wholeWords <= 3
    out.push({
      shortLabel,
      // 超过 6 行的块：Chromium 的 balance 不作用（引擎边界），换行规则管不到，调用方只列表、不判红。
      longBlock: lines.length > 6,
      width: innerWidth,
      tag: el.tagName.toLowerCase(),
      className: String(el.className?.baseVal ?? el.className ?? '').slice(0, 60),
      lines: lines.length,
      lastLine: lastText.trim(),
      text: el.textContent.trim().replace(/\s+/g, ' ').slice(0, 60),
    })
  }
  return out
}

/** 量具列出但不判红的两类：短标签（布局问题）、超过 6 行的长块（Chromium 的 balance 管不到）。官网与实验室两道门岗共用这一处。 */
export const isListedOnly = (hit) => hit.shortLabel || hit.longBlock
