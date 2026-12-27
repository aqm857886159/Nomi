// Read only Playwright verdicts. Compose the review from the original images.
import fs from 'node:fs'
import path from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { checkSelection, tilesForPart } from './pairedSelection.mjs'
import { pairTolerance } from './pairTolerance.mjs'

const read = file => JSON.parse(fs.readFileSync(file, 'utf8'))
function sameNames(observed, wanted, label) {
  const expected = new Set(wanted)
  if (!Array.isArray(observed) || observed.length !== expected.size ||
    new Set(observed).size !== expected.size || observed.some(name => !expected.has(name))) {
    throw new Error('Missing, extra or duplicate ' + label)
  }
}

// Every selected name must have exactly one owner and one outcome per pass.
// The registration diff comes from both build graphs, separately from Playwright's reports.
// 画不出来的格是一种结果，排最前面；别的格照常有结论。
export function collectReview(plan, parts) {
  checkSelection(plan, plan.head, plan.commit)
  if (![plan.head, plan.commit].every(sha => /^[a-f0-9]{40}$/.test(sha)) ||
      ![1, 5].includes(plan.passes) || (plan.passes === 5 && plan.commit !== plan.head)) throw new Error('Invalid revision pair')
  const self = plan.head === plan.commit
  if (self && (plan.added.length || plan.removed.length)) throw new Error('A self comparison cannot change its registry')
  sameNames(parts.map(part => part.shard), Array.from({ length: plan.parts }, (_, i) => i + 1), 'shards')
  const rows = []
  const added = new Set(plan.added), removed = new Set(plan.removed)
  sameNames([...plan.added, ...plan.removed], plan.tiles.filter(name => added.has(name) || removed.has(name)), 'registry changes')
  const browser = parts[0]?.browser
  for (const part of parts) {
    if (part.status !== 'complete' || part.headCommit !== plan.head || part.baseCommit !== plan.commit ||
      part.parts !== plan.parts || part.runner?.platform !== 'linux' || !browser || part.browser !== browser ||
      part.tolerance?.threshold !== pairTolerance.threshold || part.tolerance?.maxDiffPixels !== pairTolerance.maxDiffPixels ||
      !Array.isArray(part.reference?.failures) || part.runs?.length !== plan.passes ||
      part.runs.some(run => !Array.isArray(run.failures))) throw new Error('Incomplete or mismatched visual evidence')
    const expected = tilesForPart(plan, plan.parts === 1 ? undefined : part.shard)
    const before = expected.filter(name => !added.has(name))
    const failed = new Map()
    for (const [side, failures] of [['base', part.reference.failures], ...part.runs.map(run => ['head', run.failures])]) {
      for (const { name, reason } of failures) {
        if (!expected.includes(name)) throw new Error('Incomplete comparison: ' + name)
        if (!failed.has(name)) failed.set(name, { name, kind: 'failed', shard: part.shard, side, reason, sides: side === 'head' && before.includes(name) ? ['base'] : [] })
      }
    }
    rows.push(...failed.values())
    const both = before.filter(name => !removed.has(name) && !failed.has(name))
    sameNames(part.selected, expected, 'selected tiles')
    sameNames(part.baseline, before, 'reference tiles')
    for (const run of part.runs) {
      if (run.unstable?.length !== 0 || run.compared !== both.length) throw new Error('Incomplete comparison')
      sameNames(run.added.filter(name => !failed.has(name)), expected.filter(name => added.has(name) && !failed.has(name)), 'additions')
      sameNames(run.removed, expected.filter(name => removed.has(name)), 'removals')
      const changed = new Set(run.changed.map(item => item.name))
      sameNames(run.changed.map(item => item.name), both.filter(name => changed.has(name)), 'pixel changes')
      if (self && changed.size) throw new Error('The same commit rendered differently')
      for (const [kind, names] of [['changed', changed], ['added', run.added], ['removed', run.removed]]) {
        for (const name of names) if (!failed.has(name)) rows.push({ name, kind, shard: part.shard, sides: sides[kind] })
      }
    }
  }
  return rows.sort((a, b) => (b.kind === 'failed') - (a.kind === 'failed') || a.name.localeCompare(b.name, 'en'))
}

const labels = { failed: '画不出来', changed: '变化', added: '新增', removed: '移除' }
const sides = { changed: ['base', 'head', 'diff'], added: ['head'], removed: ['base'] }
const pixels = (row, side) => 'parts/' + row.shard + '/' + row.name + '-' + side + '.png'

async function overview(dir, screen, rows) {
  // Keep the two revisions on the same row. Use more columns for long screens.
  const columns = Math.max(1, Math.ceil(Math.sqrt(rows.length / 6)))
  const canvas = createCanvas(columns * 500, 40 + Math.ceil(rows.length / columns) * 160)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#eff1f5'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#162435'
  ctx.font = '15px sans-serif'
  for (let i = 0; i < columns; ++i) {
    ctx.fillText('BASE', i * 500 + 10, 25)
    ctx.fillText('HEAD', i * 500 + 255, 25)
  }
  ctx.font = '13px sans-serif'
  for (const [i, row] of rows.entries()) {
    const x = (i % columns) * 500, y = Math.floor(i / columns) * 160 + 40
    ctx.fillText(row.kind + '   ' + row.name, x + 10, y + 15, 476)
    for (const [index, side] of ['base', 'head'].entries()) {
      if (!row.sides.includes(side)) continue
      const image = await loadImage(path.join(dir, pixels(row, side)))
      const scale = Math.min(235 / image.width, 124 / image.height, 1)
      ctx.drawImage(image, x + index * 245 + 10, y + 24, image.width * scale, image.height * scale)
    }
  }
  const file = screen + '-overview.png'
  fs.writeFileSync(path.join(dir, file), await canvas.encode('png'))
  return file
}

const preview = (row, side) => {
  if (!row.sides.includes(side)) return row.kind === 'failed' ? '<span>没有图</span>' : '<span>此版本无此格</span>'
  const link = pixels(row, side)
  return '<a href="' + link + '"><img loading="lazy" src="' + link + '" alt="' + row.name + ' · ' + side + '"></a>'
}

const style = `body{max-width:1320px;margin:3rem auto;padding:0 2rem;font:16px system-ui;color:#162435}img{max-width:100%}
h1{font-size:26px}h2{margin-top:3rem}summary{cursor:pointer;padding:1rem 0}section{border-top:1px solid #d0d7df;margin:1.5rem 0}
div{display:grid;gap:16px;grid-auto-flow:column;grid-auto-columns:1fr}a{color:#17609b}code{user-select:all;overflow-wrap:anywhere}`

// 报错原文是外面来的文本：去掉终端颜色和换行，只留一句。
const why = row => (row.side === 'base' ? '前一版' : '这一版') + '画不出来：' + stripVTControlCharacters(row.reason).replace(/[\s`<>&]+/g, ' ').trim().slice(0, 200)
const whose = (plan, row) => {
  const merges = plan.touched[row.name] ?? []
  return merges.length ? '碰过它：' + merges.slice(0, 3).join('、') + (merges.length > 3 ? ` 等 ${merges.length} 份` : '') : '没查到碰过它的请求'
}

// 一条 Issue 正文最多六万多字，所以格数有上限；全的那份在附件里。
const LISTED = 300

/** 文字版：运行摘要和每天那条 Issue 用的是同一份。 */
function summaryOf(plan, rows, title) {
  const of = kind => rows.filter(row => row.kind === kind)
  const failed = of('failed'), changed = of('changed')
  const lines = [`**${title}**`, '', `从 ${plan.commit} 到 ${plan.head}`]
  if (failed.length) lines.push('', '### 画不出来', ...failed.slice(0, LISTED).map(row => `- \`${row.name}\` · ${whose(plan, row)}<br>\`${why(row)}\``))
  for (const [screen, entries] of Object.entries(Object.groupBy(changed.slice(0, LISTED), row => row.name.split('/')[0]))) {
    lines.push('', `### ${screen} · 变了 ${entries.length} 格`, ...entries.map(row => `- \`${row.name}\` · ${whose(plan, row)}`))
  }
  if (Math.max(failed.length, changed.length) > LISTED) lines.push('', `只列到第 ${LISTED} 格，全的在附件的 index.html 里。`)
  for (const kind of ['added', 'removed']) {
    const names = of(kind).map(row => `\`${row.name}\``)
    if (names.length) lines.push('', `${labels[kind]} ${names.length} 格：${names.slice(0, 60).join('、')}${names.length > 60 ? ' 等' : ''}`)
  }
  const named = new Set([...failed, ...changed].flatMap(row => plan.touched[row.name]?.slice(0, 3) ?? []))
  const merges = plan.merges.filter(merge => named.has(merge.number))
  // 标题放进代码字体：里面的「#号」多半是别处的单号，不让它变成链接。
  if (merges.length) lines.push('', '### 碰过这些格的请求', ...merges.map(({ number, title: name }) => `- ${number} \`${name.replaceAll('`', "'")}\``))
  return lines.join('\n') + '\n'
}

export async function writeReview(dir, plan, parts) {
  const rows = collectReview(plan, parts)
  const measured = Object.assign({}, ...parts.map(part => part.durationMs))
  const timings = Object.fromEntries(plan.tiles.filter(name => measured[name] > 0).sort().map(name => [name, measured[name]]))
  fs.writeFileSync(path.join(dir, 'tile-duration-ms.json'), JSON.stringify(timings, null, 2) + '\n')
  const count = Object.fromEntries(Object.keys(labels).map(kind => [kind, rows.filter(row => row.kind === kind).length]))
  const title = `${count.failed ? `画不出来 ${count.failed} 格 · ` : ''}变了 ${count.changed} 格 · 新增 ${count.added} 格 · 移除 ${count.removed} 格（拍了 ${plan.tiles.length} 格）`
  const html = ['<!doctype html><html lang="zh"><meta charset="utf-8"><title>画面对照</title><style>' + style + '</style>',
    '<h1>' + title + '</h1><div><b>改前 · ' + plan.commit.slice(0, 12) + '</b><b>改后 · ' + plan.head.slice(0, 12) + '</b></div>']
  for (const [heading, entries] of Object.entries(Object.groupBy(rows, row => row.kind === 'failed' ? labels.failed : row.name.split('/')[0]))) {
    // 少一张图就别交半份对照。
    for (const row of entries) for (const side of row.sides) fs.accessSync(path.join(dir, pixels(row, side)))
    html.push('<section><h2>' + heading + ' · ' + entries.length + ' 格</h2>')
    const many = rows.length > 60 && heading !== labels.failed
    if (many) {
      const image = await overview(dir, heading, entries)
      html.push('<a href="' + image + '"><img src="' + image + '" alt="' + heading + '"></a>')
    }
    html.push('<details' + (many ? '' : ' open') + '><summary>查看单格</summary>')
    for (const row of entries) {
      html.push('<h3>' + labels[row.kind] + ' · ' + row.name + '</h3><p>' + whose(plan, row) + (row.kind === 'failed' ? '。' + why(row) : '') + '</p><div>' + preview(row, 'base') + preview(row, 'head') + (row.kind === 'changed' ? preview(row, 'diff') : '') + '</div>')
    }
    html.push('</details></section>')
  }
  const summary = summaryOf(plan, rows, title)
  fs.writeFileSync(path.join(dir, 'index.html'), html.join('\n') + '</html>\n')
  fs.writeFileSync(path.join(dir, 'summary.md'), summary)
  fs.writeFileSync(path.join(dir, 'changes.json'), JSON.stringify({ commit: plan.commit, head: plan.head, count, rows }, null, 2))
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary)
  console.log(title)
  return count
}

if (import.meta.main) {
  const dir = path.resolve('outputs/design-lab')
  const plan = read(path.join(dir, 'selection.json'))
  const parts = plan.parts ? fs.readdirSync(path.join(dir, 'parts')).map(id => read(path.join(dir, 'parts', id, 'relative.json'))) : []
  // 变了不红：变没变对，是每天看的人判。有一格画不出来才红，下一次也就还从同一版比起，不会把那格漏过去。
  if ((await writeReview(dir, plan, parts)).failed) process.exitCode = 1
}
