// Read only Playwright verdicts. Compose the review from the original images.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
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
      part.reference?.failures?.length !== 0 || part.runs?.length !== plan.passes) throw new Error('Incomplete or mismatched visual evidence')
    const expected = tilesForPart(plan, plan.parts === 1 ? undefined : part.shard)
    const before = expected.filter(name => !added.has(name))
    const both = before.filter(name => !removed.has(name))
    sameNames(part.selected, expected, 'selected tiles')
    sameNames(part.baseline, before, 'reference tiles')
    for (const run of part.runs) {
      if (run.failures?.length !== 0 || run.unstable?.length !== 0 || run.compared !== both.length) throw new Error('Incomplete comparison')
      sameNames(run.added, expected.filter(name => added.has(name)), 'additions')
      sameNames(run.removed, expected.filter(name => removed.has(name)), 'removals')
      const changed = new Set(run.changed.map(item => item.name))
      sameNames(run.changed.map(item => item.name), both.filter(name => changed.has(name)), 'pixel changes')
      if (self && changed.size) throw new Error('The same commit rendered differently')
      for (const [kind, names] of [['changed', changed], ['added', run.added], ['removed', run.removed]]) {
        for (const name of names) rows.push({ name, kind, shard: part.shard })
      }
    }
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name, 'en'))
}

const labels = { changed: '变化', added: '新增', removed: '移除' }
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
      if (!sides[row.kind].includes(side)) continue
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
  if (!sides[row.kind].includes(side)) return '<span>此版本无此格</span>'
  const link = pixels(row, side)
  return '<a href="' + link + '"><img loading="lazy" src="' + link + '" alt="' + row.name + ' · ' + side + '"></a>'
}

const style = `body{max-width:1320px;margin:3rem auto;padding:0 2rem;font:16px system-ui;color:#162435}img{max-width:100%}
h1{font-size:26px}h2{margin-top:3rem}summary{cursor:pointer;padding:1rem 0}section{border-top:1px solid #d0d7df;margin:1.5rem 0}
div{display:grid;gap:16px;grid-template-columns:1fr 1fr}a{color:#17609b}code{user-select:all;overflow-wrap:anywhere}`

// 图号：只由「原来就有、画面变了」的那些格的名字和前后两张图决定。重跑、别处又推了一次，只要这批图没变，号就不变。
function reviewMark(dir, changed) {
  if (!changed.length) return ''
  const hash = createHash('sha256')
  for (const row of changed) {
    hash.update(row.name + '\0')
    for (const side of ['base', 'head']) hash.update(fs.readFileSync(path.join(dir, pixels(row, side))))
  }
  return hash.digest('hex').slice(0, 12)
}

export async function writeReview(dir, plan, parts) {
  const rows = collectReview(plan, parts)
  const measured = Object.assign({}, ...parts.map(part => part.durationMs))
  const timings = Object.fromEntries(plan.tiles.filter(name => measured[name] > 0).sort().map(name => [name, measured[name]]))
  fs.writeFileSync(path.join(dir, 'tile-duration-ms.json'), JSON.stringify(timings, null, 2) + '\n')
  const changedRows = rows.filter(row => row.kind === 'changed')
  const changed = changedRows.length
  const mark = reviewMark(dir, changedRows)
  const title = plan.tiles.length + ' 格 · 变化 ' + changed + ' · 新增 ' + plan.added.length + ' · 移除 ' + plan.removed.length
  const html = ['<!doctype html><html lang="zh"><meta charset="utf-8"><title>画面对照</title><style>' + style + '</style>',
    '<h1>' + title + '</h1><div><b>主干 · ' + plan.commit.slice(0, 12) + '</b><b>候选 · ' + plan.head.slice(0, 12) + '</b></div>']
  const summary = ['### ' + title, '', plan.commit + ' → ' + plan.head + ' · ' + plan.passes + ' 轮', '']
  const screens = Object.groupBy(rows, row => row.name.split('/')[0])
  if (changed) {
    const line = '图看过 ' + mark
    html.push('<p>逐格看过「变化」的 ' + changed + ' 格、确认都是你要的以后，在 PR 正文里写一句　<code>' + line + '</code></p>')
    summary.push('下载产物 lab-review，打开 index.html，逐格看过「变化」的 ' + changed + ' 格，再在 PR 正文里写一句 `' + line + '`。', '')
  }
  for (const [screen, entries] of Object.entries(screens)) {
    // 少一张图就别交半份对照。
    for (const row of entries) for (const side of sides[row.kind]) fs.accessSync(path.join(dir, pixels(row, side)))
    summary.push('- ' + screen + ' · ' + entries.length + ' 格')
    html.push('<section><h2>' + screen + ' · ' + entries.length + ' 格</h2>')
    if (rows.length > 60) {
      const image = await overview(dir, screen, entries)
      html.push('<a href="' + image + '"><img src="' + image + '" alt="' + screen + '"></a>')
    }
    html.push('<details' + (rows.length > 60 ? '' : ' open') + '><summary>查看单格</summary>')
    for (const row of entries) {
      summary.push('  - ' + labels[row.kind] + ' · `' + row.name + '`')
      const diff = row.kind === 'changed' ? ' · <a href="' + pixels(row, 'diff') + '">差异图</a>' : ''
      html.push('<h3>' + labels[row.kind] + ' · ' + row.name + diff + '</h3><div>' + preview(row, 'base') + preview(row, 'head') + '</div>')
    }
    html.push('</details></section>')
  }
  fs.writeFileSync(path.join(dir, 'index.html'), html.join('\n') + '</html>\n')
  fs.writeFileSync(path.join(dir, 'changes.json'), JSON.stringify({ ...plan, mark, rows }, null, 2))
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'changed=' + changed + '\nmark=' + mark + '\n')
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary.join('\n') + '\n')
  console.log(title)
  return changed
}

if (import.meta.main) {
  const dir = path.resolve('outputs/design-lab')
  const plan = read(path.join(dir, 'selection.json'))
  const parts = plan.parts ? fs.readdirSync(path.join(dir, 'parts')).map(id => read(path.join(dir, 'parts', id, 'relative.json'))) : []
  const changed = await writeReview(dir, plan, parts)
  // A failed measurement above always stops the workflow. On a pull request the
  // Quality Gate decides whether the author has looked; a manual run is strict.
  if (changed && process.env.GITHUB_EVENT_NAME !== 'pull_request') process.exitCode = 1
}
