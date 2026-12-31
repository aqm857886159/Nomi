// 官网说明小字的唯一出口（docs/design/nomi-design-system.md §1.5.2 第 5 条）。
// 页面上字号比正文小的整句说明，只能由这个函数写出来；样式只有 styles.mjs 里的一条 `.note`。
// 别处手写 `class="…-note"`、`hint`、`tip` 之类，check:site 的 check-site-notes 直接判红。
// 每页能有几条登记在 scripts/marketing/note-baseline.json，只许减。
// `inner` 必须是调用方已经转义好的 HTML（可以含链接）。`attrs` 只给 data-* / id 这类标记。
// 日期自己是一截：不断成「2026-12-」和「25」两行。
export function note(inner, attrs = '') {
  const text = inner.replace(/\d{4}-\d{2}-\d{2}(?![^<]*>)/g, '<span class="turn">$&</span>')
  return `<p class="note"${attrs ? ` ${attrs}` : ''}>${text}</p>`
}
