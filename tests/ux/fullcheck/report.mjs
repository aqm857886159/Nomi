// 全量体检的汇总：把各世界证据目录里的 explore.jsonl / screens.jsonl / steps.jsonl（+ axe.jsonl）算成两份只写事实的报告。
//   node tests/ux/fullcheck/report.mjs --run <run 目录> --inventory-dir <清点目录> [--worlds new-user,old-user,connected]
// 产物：<run>/coverage.json、<run>/features-verdict-input.json。不下结论、不给建议（findings-draft.md 由人按根因写）。
//
// 「范围内清单」的算法（写进 coverage.json 的 scopeRule）：
//   ① 17 个「新手必会」功能的全部步骤 id；
//   ② 走到的屏上对上过的清单条目所在的 area（同一 area 在各世界合计对上 ≥2 条才算这一屏经过了它），
//      该 area 里 layer=control、kind 不是 state 的全部条目。
//   清单有、界面没对上的 = 范围内清单减去任一世界对上过的；界面有、清单没有的 = 到达过但一条清单都没对上的行。
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'

const readJsonl = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [])
const count = (list, keyOf) => list.reduce((acc, item) => { const key = keyOf(item); if (key != null) acc[key] = (acc[key] ?? 0) + 1; return acc }, {})
const reasonClass = (text) => String(text ?? '').replace(/（.*$/, '').trim() || '未知'

/** 一行里能看出的问题类（features-verdict-input 和 coverage 共用同一套名字）。 */
export function problemClasses(row) {
  const out = []
  if (row.verdict === 'suspect-dead') out.push('疑似死按钮')
  if (row.verdict === 'inconclusive') out.push('判不了（没点时页面就在动）')
  if (row.popup?.outOfWindow?.length) out.push('弹层出窗口')
  if (row.popup?.feel?.some((finding) => finding.rule === 'text-overlap')) out.push('弹层里文字重叠')
  if (row.popup?.feel?.some((finding) => /trunc|clip/.test(finding.rule))) out.push('弹层里文字截断')
  if (row.popup && row.popup.escClosed === false) out.push('Esc 关不掉弹层')
  if (row.popup && row.popup.escClosed && row.popup.focusReturned === false) out.push('Esc 后焦点没回触发钮')
  if (row.noName) out.push('纯图标钮没名字')
  if (row.errors?.length) out.push('点了出错误日志')
  if (row.undo && row.undo.restored === false) out.push('删除后撤销没恢复')
  if (row.reached === false) out.push(`没到达：${reasonClass(row.unreached)}`)
  return out
}

function main() {
  const { values } = parseArgs({ options: { run: { type: 'string' }, 'inventory-dir': { type: 'string' }, worlds: { type: 'string', default: 'new-user,old-user,connected' } } })
  if (!values.run || !values['inventory-dir']) throw new Error('要 --run <run 目录> --inventory-dir <清点目录>')
  const run = path.resolve(values.run)
  const inventory = JSON.parse(fs.readFileSync(path.join(values['inventory-dir'], 'inventory.json'), 'utf8'))
  const items = Array.isArray(inventory) ? inventory : inventory.items
  const featuresJson = JSON.parse(fs.readFileSync(path.join(values['inventory-dir'], 'features.json'), 'utf8'))
  const features = (Array.isArray(featuresJson) ? featuresJson : featuresJson.features).filter((feature) => feature.level === '新手必会')
  const byId = new Map(items.map((item) => [item.id, item]))
  const worlds = values.worlds.split(',').map((w) => w.trim()).filter((w) => fs.existsSync(path.join(run, w)))

  const perWorld = {}
  const matchedAnywhere = new Set()
  const areaHits = {}
  const uiOnly = []
  const allRows = []
  for (const world of worlds) {
    const dir = path.join(run, world)
    const rows = readJsonl(path.join(dir, 'explore.jsonl'))
    const screens = readJsonl(path.join(dir, 'screens.jsonl'))
    const axe = readJsonl(path.join(dir, 'axe', 'axe.jsonl'))
    const runFile = ['both', 'explore', 'steps'].map((mode) => path.join(dir, `explore-run.${mode}.json`)).find((file) => fs.existsSync(file))
    const runInfo = runFile ? JSON.parse(fs.readFileSync(runFile, 'utf8')) : null
    allRows.push(...rows)
    for (const row of rows) {
      for (const { id } of row.inventory ?? []) {
        matchedAnywhere.add(id)
        const area = byId.get(id)?.area
        if (area) areaHits[area] = (areaHits[area] ?? 0) + 1
      }
      if (row.reached && !(row.inventory ?? []).length) uiOnly.push({ world, screen: row.screen, key: row.key })
    }
    const screenStarts = screens.filter((s) => !s.finished)
    perWorld[world] = {
      screens: screenStarts.length,
      screensReached: screenStarts.filter((s) => s.reached).length,
      screensFailed: screenStarts.filter((s) => !s.reached).map((s) => ({ screen: s.screen, error: String(s.error ?? '').slice(0, 200), shot: s.shot ?? null })),
      rows: rows.length,
      reached: rows.filter((r) => r.reached).length,
      clicked: rows.filter((r) => r.clicked).length,
      verdicts: count(rows.filter((r) => r.clicked), (r) => r.verdict ?? '未判'),
      skipped: count(rows.filter((r) => r.skip), (r) => reasonClass(r.skip)),
      unreachedByReason: count(rows.filter((r) => r.reached === false), (r) => reasonClass(r.unreached)),
      problems: count(rows.flatMap(problemClasses), (p) => p),
      axe: axe.length ? { screens: axe.length, reached: axe.filter((a) => a.reached).length, violations: count(axe.flatMap((a) => a.violations ?? []), (v) => v.id) } : null,
      run: runInfo,
    }
  }

  const passedAreas = new Set(Object.entries(areaHits).filter(([, n]) => n >= 2).map(([area]) => area))
  const stepIds = new Set(features.flatMap((feature) => feature.steps))
  const inScope = items.filter((item) => stepIds.has(item.id) || (item.layer === 'control' && item.kind !== 'state' && passedAreas.has(item.area)))
  const inventoryNotInUi = inScope.filter((item) => !matchedAnywhere.has(item.id))
  const coverage = {
    scopeRule: '范围内 = 17 个新手必会功能的步骤 id + 走到的屏上对上过（各世界合计 ≥2 条）的 area 里 layer=control、kind≠state 的条目',
    worlds,
    inScopeInventory: inScope.length,
    inScopeMatched: inScope.length - inventoryNotInUi.length,
    snapped: allRows.filter((r) => r.reached).length,
    clicked: allRows.filter((r) => r.clicked).length,
    unreachedByReason: count(allRows.filter((r) => r.reached === false), (r) => reasonClass(r.unreached)),
    mismatch: {
      uiNotInInventory: uiOnly.length,
      inventoryNotInUi: inventoryNotInUi.length,
      inventoryNotInUiByWorld: count(inventoryNotInUi, (item) => item.world ?? '未标'),
      inventoryNotInUiByArea: count(inventoryNotInUi, (item) => item.area ?? '未标'),
    },
    passedAreas: [...passedAreas].sort(),
    perWorld,
    samples: { uiNotInInventory: uiOnly.slice(0, 40), inventoryNotInUi: inventoryNotInUi.slice(0, 40).map((item) => ({ id: item.id, world: item.world, reach: item.reach })) },
  }
  fs.writeFileSync(path.join(run, 'coverage.json'), `${JSON.stringify(coverage, null, 2)}\n`)

  const verdicts = features.map((feature) => {
    const byWorld = {}
    for (const world of worlds) {
      const step = readJsonl(path.join(run, world, 'steps.jsonl')).filter((row) => row.feature === feature.id).at(-1)
      const related = allRows.filter((row) => row.world === world && (row.inventory ?? []).some(({ id }) => feature.steps.includes(id)))
      byWorld[world] = step ? {
        walked: step.walked,
        stuckStep: step.stuck ? { n: step.stuck, id: step.steps?.[step.stuck - 1]?.id ?? null, why: step.why ?? step.steps?.[step.stuck - 1]?.why ?? null } : (step.walked ? null : { n: null, why: step.why ?? null }),
        steps: step.steps?.length ?? 0,
        clicks: step.clicks ?? 0,
        screen: step.screen,
        shots: (step.steps ?? []).map((s) => s.shot).filter(Boolean),
        problemGroups: count(related.flatMap(problemClasses), (p) => p),
      } : { walked: null, why: '这个世界没跑 steps' }
    }
    return { id: feature.id, name: feature.name?.zh, prerequisites: feature.prerequisites, steps: feature.steps, byWorld }
  })
  fs.writeFileSync(path.join(run, 'features-verdict-input.json'), `${JSON.stringify(verdicts, null, 2)}\n`)
  console.log(`汇总完成：${worlds.join(' / ')} · 范围内清单 ${coverage.inScopeInventory} 条 · 对上 ${coverage.inScopeMatched} · 点了 ${coverage.clicked} → ${run}`)
}

if (import.meta.url === `file://${process.argv[1]}`) main()
