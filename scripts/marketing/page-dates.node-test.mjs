import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { beijingDate, contentHash, nextPageDates } from './page-dates.mjs'
import { ownContentOf } from './pages.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8')

test('beijingDate converts UTC timestamps to Asia/Shanghai (UTC+8) calendar day', () => {
  assert.equal(beijingDate('2026-12-28T15:59:59Z'), '2026-12-28')
  assert.equal(beijingDate('2026-12-28T16:00:00Z'), '2026-12-29')
  assert.equal(beijingDate('2026-12-29'), '2026-12-29')
})

test('what-is-nomi and before-you-connect keep their date when pagination links or astro hashes change', () => {
  const docCases = [
    ['/docs/start/what-is-nomi', 'marketing/docs/start/what-is-nomi.html'],
    ['/en/docs/start/what-is-nomi', 'marketing/en/docs/start/what-is-nomi.html'],
    ['/docs/mcp/before-you-connect', 'marketing/docs/mcp/before-you-connect.html'],
    ['/en/docs/mcp/before-you-connect', 'marketing/en/docs/mcp/before-you-connect.html'],
  ]

  for (const [route, file] of docCases) {
    const html = read(file)
    assert.match(html, /class="[^"]*\bpagination-links\b/, `${file} has Starlight pagination-links`)
    assert.match(html, /\bastro-[a-z0-9]{8}\b/, `${file} has Astro bundler hash classes`)

    const baseHash = contentHash(ownContentOf(html))
    const prevDates = { [route]: { hash: baseHash, date: '2026-12-27' } }

    // 1. 隔壁加页或改标题导致上下页翻页条变化：正文未变，日期不能跳。
    const changedPagination = html.replace(
      /(<div\b[^>]*\bclass="[^"]*\bpagination-links\b[^"]*"[^>]*>)[\s\S]*?(<\/div>)/i,
      '$1<a href="/docs/new-sibling" rel="next">Brand New Sibling Title</a>$2',
    )
    assert.notEqual(changedPagination, html, `${file} pagination mutation applied`)
    const afterPagination = nextPageDates(prevDates, { [route]: contentHash(ownContentOf(changedPagination)) }, '2026-12-29')
    assert.equal(afterPagination[route].date, '2026-12-27', `${route} keeps old date on pagination change`)

    // 2. Astro 重建换了作用域哈希：正文未变，日期不能跳。
    const changedAstroHash = html.replace(/\bastro-[a-z0-9]{8}\b/g, 'astro-zzzz9999')
    assert.notEqual(changedAstroHash, html, `${file} astro hash mutation applied`)
    const afterAstroHash = nextPageDates(prevDates, { [route]: contentHash(ownContentOf(changedAstroHash)) }, '2026-12-29')
    assert.equal(afterAstroHash[route].date, '2026-12-27', `${route} keeps old date on bundler hash change`)

    // 3. 阳性对照：真正改了正文内容，日期必须更新到当天。
    const changedBody = html.replace('</main>', '<p>Genuine body edit</p></main>')
    const afterBody = nextPageDates(prevDates, { [route]: contentHash(ownContentOf(changedBody)) }, '2026-12-29')
    assert.equal(afterBody[route].date, '2026-12-29', `${route} updates date on genuine body change`)
  }
})

test('three skill pages keep their date when the related-skills section changes', () => {
  const skillCases = [
    ['/skills/director-3dbox', 'marketing/skills/director-3dbox.html'],
    ['/skills/director-action', 'marketing/skills/director-action.html'],
    ['/skills/director-cinematography', 'marketing/skills/director-cinematography.html'],
  ]

  for (const [route, file] of skillCases) {
    const html = read(file)
    assert.match(html, /aria-labelledby="related-title"/, `${file} has related-title section`)

    const baseHash = contentHash(ownContentOf(html))
    const prevDates = { [route]: { hash: baseHash, date: '2026-12-27' } }

    const changedRelated = html.replace(
      /(<section\b[^>]*\baria-labelledby="related-title"[^>]*>)[\s\S]*?(<\/section>)/i,
      '$1<div><h2 id="related-title">同组的其他技能</h2><a href="/skills/new-skill">New Skill Card</a></div>$2',
    )
    assert.notEqual(changedRelated, html, `${file} related section mutation applied`)
    const afterRelated = nextPageDates(prevDates, { [route]: contentHash(ownContentOf(changedRelated)) }, '2026-12-29')
    assert.equal(afterRelated[route].date, '2026-12-27', `${route} keeps old date on related-cards change`)

    const changedBody = html.replace('</main>', '<p>Genuine skill edit</p></main>')
    const afterBody = nextPageDates(prevDates, { [route]: contentHash(ownContentOf(changedBody)) }, '2026-12-29')
    assert.equal(afterBody[route].date, '2026-12-29', `${route} updates date on genuine body edit`)
  }
})
