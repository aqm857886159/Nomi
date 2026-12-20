import assert from 'node:assert/strict'
import test from 'node:test'
import { CAP, inlineSelections } from './check-desktop-strings-single-home.mjs'

test('#2156 15bc4d4233: widget label → L bypasses desktopT', () => {
  const hits = inlineSelections('widget.ts', `
    const L = (ctx: ResultFormatContext, zh: string, en: string) => ctx.locale === "en" ? en : zh
    const label = (zh: string, en: string) => L({ locale }, zh, en)
    const title = label('Nomi 活生成', 'Nomi Live Draft')
  `)
  assert.deepEqual(hits, ['widget.ts:2', 'widget.ts:3'])
  assert.ok(hits.length > CAP)
})

test('desktopT selects the widget title, language codes are data', () => {
  const hits = inlineSelections('widget.tsx', `
    const title = desktopT('mcp.open', {}, locale)
    const language = locale === 'en' ? 'en' : 'zh'
    const matches = locale === 'zh-CN' ? hasHan : !hasHan
  `)
  assert.equal(CAP, 0)
  assert.deepEqual(hits, [])
})
