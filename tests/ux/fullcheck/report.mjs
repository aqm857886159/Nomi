// 全量体检的汇总：把各格（语言-主题-宽）各世界证据目录里的 explore.jsonl / screens.jsonl / steps.jsonl（+ axe.jsonl）算成两份只写事实的报告。
//   node tests/ux/fullcheck/report.mjs --run <run 目录> --inventory-dir <清点目录> [--cells zh-light-1100,en-light-1100]
//        [--baseline <第一段 run 目录> --baseline-cell zh-light-1100]
// 目录：<run>/<格>/<世界>/explore.jsonl（第二段）；第一段是 <run1>/<世界>/explore.jsonl（只有 zh-light-1100 一格）。
// 产物：<run>/coverage.json、<run>/features-verdict-input.json。不下结论、不给建议（findings-draft 由人按根因写）。
//
// 口径（第二段）：
//   · 「背后有弹层」（scope=behind-layer：弹层开着时它底下那页的控件）单独计数，不算没到达（M2）；
//   · scan / popups 模式按设计不点的行（skip 以「scan」「popups」开头）单独计数，不算没到达、也不算跳过的风险项；
//   · Esc 后焦点只认 focusReturned === false（M6：指针打开的不量，记 null）；
//   · 调试口听到的请求失败（M9）单列一类，带方法、地址、状态。
//   「范围内清单」：① 17 个「新手必会」功能的全部步骤 id；② 走到的屏上对上过的清单条目所在的 area（全部格合计 ≥2 条），
//   该 area 里 layer=control、kind 不是 state 的全部条目。清单有、界面没对上的 = 范围内清单减去任一格任一世界对上过的。
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const WORLDS = ['new-user', 'old-user', 'connected']
const SERIOUS_AXE_IMPACTS = new Set(['serious', 'critical'])
const UNNAMED_CONTROL_RULES = new Set([
  'button-name',
  'input-button-name',
  'aria-command-name',
  'aria-toggle-field-name',
  'aria-input-field-name',
  'role-img-alt',
  'svg-img-alt',
])
const readJsonl = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [])
const count = (list, keyOf) => list.reduce((acc, item) => { const key = keyOf(item); if (key != null) acc[key] = (acc[key] ?? 0) + 1; return acc }, {})
const reasonClass = (text) => String(text ?? '').replace(/（.*$/, '').trim() || '未知'

/** axe 严重问题的基线键（按屏 + 规则 + 选择器精确对账；基线不包庇新屏或同一屏新无名按钮）。 */
export function axeIssueKey({ cell = null, world = null, screen, ruleId, selector = '*' }) {
  const prefix = [cell, world].filter(Boolean).join('/')
  return `${prefix ? `${prefix}/` : ''}${screen}::${ruleId}::${selector || '*'}`
}

function violationTargets(violation) {
  if (Array.isArray(violation.nodeDetails) && violation.nodeDetails.length > 0) {
    return violation.nodeDetails.map((node) => ({
      selector: String(node.selector ?? '').trim() || '*',
      html: String(node.html ?? '').trim(),
      failureSummary: String(node.failureSummary ?? '').trim(),
    }))
  }
  if (Array.isArray(violation.sample) && violation.sample.length > 0) {
    return violation.sample.map((sel) => ({ selector: String(sel ?? '').trim() || '*', html: '', failureSummary: '' }))
  }
  const n = Math.max(1, Number(violation.nodes ?? 1))
  return Array.from({ length: n }, (_, idx) => ({ selector: `#node-${idx + 1}`, html: '', failureSummary: '' }))
}

function extractWorldAxeRecords(axeRows, screenStarts, world = null) {
  const byScreen = new Map()
  for (const row of screenStarts) {
    if (row.axe === undefined) continue
    byScreen.set(row.screen, {
      world: row.world ?? world,
      screen: row.screen,
      reached: Boolean(row.reached),
      shot: row.shot ?? null,
      ...(row.axe ?? {}),
    })
  }
  for (const row of axeRows) {
    byScreen.set(row.screen, {
      world: row.world ?? world,
      screen: row.screen,
      reached: row.reached !== false,
      shot: row.shot ?? null,
      error: row.error ?? null,
      violations: row.violations ?? [],
    })
  }
  return [...byScreen.values()]
}

/**
 * 读屏（axe）按屏一行汇总：
 *   · 每屏一行（screen、状态、新冒出来的严重问题数、没名字的按钮/控件列表、规则计数）；
 *   · 严重问题 = impact 为 serious 或 critical（如 button-name 是 critical）；
 *   · 对照已知基线（可选），新冒出来的严重问题 === 0 且没有扫描报错才算 pass。
 */
export function summarizeAxeScreens(records, { baseline = [], cell = null, world = null } = {}) {
  const baselineSet = new Set(Array.isArray(baseline) ? baseline : [])
  const deduped = new Map()
  for (const rec of records ?? []) {
    const recCell = rec.cell ?? cell ?? null
    const recWorld = rec.world ?? world ?? null
    const mapKey = `${recCell ?? ''}|${recWorld ?? ''}|${rec.screen}`
    deduped.set(mapKey, { ...rec, cell: recCell, world: recWorld })
  }
  const perScreen = []
  const allSeriousItems = []
  const allUnnamedButtons = []
  const ruleNodeTotals = {}

  for (const rec of deduped.values()) {
    const violations = Array.isArray(rec.violations) ? rec.violations : []
    const rules = {}
    const seriousItems = []
    const unnamedButtons = []
    let totalViolations = 0

    for (const v of violations) {
      const targets = violationTargets(v)
      const nodeCount = Number(v.nodes ?? targets.length) || targets.length
      totalViolations += nodeCount
      rules[v.id] = (rules[v.id] ?? 0) + nodeCount
      ruleNodeTotals[v.id] = (ruleNodeTotals[v.id] ?? 0) + nodeCount

      const isSerious = SERIOUS_AXE_IMPACTS.has(v.impact)
      const isUnnamedRule = UNNAMED_CONTROL_RULES.has(v.id)

      for (const target of targets) {
        const scopedKey = axeIssueKey({ cell: rec.cell, world: rec.world, screen: rec.screen, ruleId: v.id, selector: target.selector })
        const screenScopedKey = axeIssueKey({ screen: rec.screen, ruleId: v.id, selector: target.selector })
        const ruleScopedKey = `${rec.screen}::${v.id}`
        const isBaselined = baselineSet.has(scopedKey) || baselineSet.has(screenScopedKey) || baselineSet.has(ruleScopedKey)
        if (isUnnamedRule) {
          const btn = {
            screen: rec.screen,
            cell: rec.cell,
            world: rec.world,
            ruleId: v.id,
            impact: v.impact ?? 'critical',
            selector: target.selector,
            html: target.html,
            isNew: !isBaselined,
          }
          unnamedButtons.push(btn)
          allUnnamedButtons.push(btn)
        }
        if (isSerious) {
          const item = {
            key: scopedKey,
            screen: rec.screen,
            cell: rec.cell,
            world: rec.world,
            ruleId: v.id,
            impact: v.impact,
            selector: target.selector,
            html: target.html,
            help: v.help ?? '',
            isNew: !isBaselined,
          }
          seriousItems.push(item)
          allSeriousItems.push(item)
        }
      }
    }

    const seriousCount = seriousItems.length
    const newSeriousItems = seriousItems.filter((item) => item.isNew)
    const newSeriousCount = newSeriousItems.length
    const screenLabel = [rec.cell, rec.world, rec.screen].filter(Boolean).join('/')
    const status = !rec.reached ? `未到达（${rec.error ?? '未知'}）` : rec.error ? `扫描报错（${rec.error}）` : newSeriousCount > 0 ? `❌ 新严重 ${newSeriousCount}` : '✅ 0 新严重'
    const unnamedText = unnamedButtons.length > 0
      ? unnamedButtons.map((b) => `${b.selector}${b.html ? ` (${b.html.slice(0, 60)})` : ''}`).join('；')
      : '无'
    const line = `${screenLabel} | ${status} | 严重 ${seriousCount}（新 ${newSeriousCount}） | 无名控件：${unnamedText}`

    perScreen.push({
      cell: rec.cell,
      world: rec.world,
      screen: rec.screen,
      reached: Boolean(rec.reached),
      error: rec.error ?? null,
      shot: rec.shot ?? null,
      totalViolations,
      seriousCount,
      newSeriousCount,
      unnamedButtons,
      seriousItems,
      rules,
      line,
    })
  }

  const errors = perScreen.filter((row) => !row.reached || Boolean(row.error)).length
  const seriousCount = allSeriousItems.length
  const newSeriousCount = allSeriousItems.filter((item) => item.isNew).length

  return {
    screens: perScreen.length,
    reached: perScreen.filter((row) => row.reached && !row.error).length,
    errors,
    seriousCount,
    newSeriousCount,
    unnamedButtons: allUnnamedButtons,
    newUnnamedButtons: allUnnamedButtons.filter((b) => b.isNew),
    violations: ruleNodeTotals,
    perScreen,
    pass: newSeriousCount === 0 && errors === 0,
  }
}

/** 生成「每屏一行」的 axe Markdown 摘要块（可直接嵌入晨报 / fullRun 报告）。 */
export function formatAxeMarkdown(axeSummary) {
  if (!axeSummary || axeSummary.screens === 0) {
    return [
      '## 1. 读屏（axe）',
      '',
      '- 状态：跳过（本轮未产出 axe 扫描记录；跳过 ≠ 通过）',
      '',
    ].join('\n')
  }
  const mdCell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
  const verdict = axeSummary.pass
    ? `✅ 通过（共 ${axeSummary.screens} 屏，新冒出来的严重问题 0 个）`
    : `❌ 未通过（共 ${axeSummary.screens} 屏，新冒出来的严重问题 ${axeSummary.newSeriousCount} 个，扫描异常 ${axeSummary.errors} 屏）`
  const lines = [
    '## 1. 读屏（axe）',
    '',
    `- 结论：${verdict}`,
    '- 口径：颜色对比度（`color-contrast`）仅在真浏览器里测量；每屏一行，新严重问题（`serious` / `critical`）须为 0。',
    '',
    '| 屏 | 状态 | 新严重问题 | 总违规节点 | 读不出的按钮 / 控件 |',
    '|---|---|---:|---:|---|',
    ...axeSummary.perScreen.map((row) => {
      const name = [row.cell, row.world, row.screen].filter(Boolean).join('/')
      const state = !row.reached ? `❌ 未到达：${row.error ?? '未知'}` : row.error ? `❌ 报错：${row.error}` : row.newSeriousCount > 0 ? '❌ 有新严重问题' : '✅ 正常'
      const unnamed = row.unnamedButtons.length
        ? row.unnamedButtons.map((b) => `\`${b.selector}\` (${b.ruleId})`).join('、')
        : '—'
      return `| ${mdCell(name)} | ${mdCell(state)} | ${row.newSeriousCount} | ${row.totalViolations} | ${mdCell(unnamed)} |`
    }),
    '',
  ]
  return lines.join('\n')
}

/** 弹层开着时底下那页的控件（M2）。 */
export const isBehindLayer = (row) => row.scope === 'behind-layer'
/** scan / popups 模式按设计不点的行。 */
export const isModeSkip = (row) => /^(scan|popups)/.test(String(row.skip ?? ''))
/** 真没到达：reached=false，且不是背后有弹层。 */
export const isUnreached = (row) => row.reached === false && !isBehindLayer(row)

/**
 * 只在弹层背后出现过的控件：同一世界里按「角色 + 名字」认（同一颗钮在不同屏上 key 前缀不同），所有行都是背后有弹层、
 * 一次也没在这一屏该点的范围里出现过的，就是这一轮从没量到的——单独报，不让「背后有弹层不算没到达」把它们藏掉。
 */
export function onlyBehindLayer(rows) {
  const sig = (row) => `${row.tag ?? ''}|${String(row.label ?? '').replace(/\s+/g, ' ').trim()}`
  const seen = new Set(rows.filter((row) => !isBehindLayer(row)).map(sig))
  return [...new Set(rows.filter(isBehindLayer).map(sig))].filter((key) => !seen.has(key))
}

/** 一行里能看出的问题类（features-verdict-input 和 coverage 共用同一套名字）。 */
export function problemClasses(row) {
  if (isBehindLayer(row)) return []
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
  if (row.netFailures?.length) out.push('点了有请求失败')
  if (row.undo && row.undo.restored === false) out.push('删除后撤销没恢复')
  if (isUnreached(row)) out.push(`没到达：${reasonClass(row.unreached)}`)
  return out
}

/** 一个世界目录的事实汇总（第一段、第二段同一套口径，方便并排）。 */
export function summarizeWorld(dir, { axeBaseline = [], cell = null, world = null } = {}) {
  const rows = readJsonl(path.join(dir, 'explore.jsonl'))
  const screens = readJsonl(path.join(dir, 'screens.jsonl'))
  const axe = readJsonl(path.join(dir, 'axe', 'axe.jsonl'))
  const runFiles = ['explore', 'popups', 'scan', 'both', 'steps'].map((mode) => path.join(dir, `explore-run.${mode}.json`)).filter((file) => fs.existsSync(file))
  const runs = runFiles.map((file) => JSON.parse(fs.readFileSync(file, 'utf8')))
  const screenStarts = screens.filter((s) => !s.finished)
  const axeRecords = extractWorldAxeRecords(axe, screenStarts, world ?? path.basename(dir))
  const axeSummary = axeRecords.length > 0 ? summarizeAxeScreens(axeRecords, { baseline: axeBaseline, cell, world: world ?? path.basename(dir) }) : null
  const netFailures = rows.flatMap((row) => (row.netFailures ?? []).map((failure) => ({ screen: row.screen, key: row.key, method: failure.method ?? null, url: failure.url ?? null, status: failure.status ?? null, errorText: failure.errorText ?? null })))
  return {
    rows,
    axeRecords,
    summary: {
      screens: screenStarts.length,
      screensReached: screenStarts.filter((s) => s.reached).length,
      screensFailed: screenStarts.filter((s) => !s.reached).map((s) => ({ screen: s.screen, error: String(s.error ?? '').slice(0, 200), shot: s.shot ?? null })),
      rows: rows.length,
      reached: rows.filter((r) => r.reached).length,
      clicked: rows.filter((r) => r.clicked).length,
      behindLayer: rows.filter(isBehindLayer).length,
      onlyBehindLayer: onlyBehindLayer(rows).length,
      onlyBehindLayerSamples: onlyBehindLayer(rows).slice(0, 20),
      modeSkipped: rows.filter(isModeSkip).length,
      unreached: rows.filter(isUnreached).length,
      verdicts: count(rows.filter((r) => r.clicked), (r) => r.verdict ?? '未判'),
      skipped: count(rows.filter((r) => r.skip && !isModeSkip(r)), (r) => reasonClass(r.skip)),
      unreachedByReason: count(rows.filter(isUnreached), (r) => reasonClass(r.unreached)),
      unreachedByDetail: count(rows.filter(isUnreached), (r) => String(r.unreached ?? '未知')),
      problems: count(rows.flatMap(problemClasses), (p) => p),
      netFailures: { total: netFailures.length, byStatus: count(netFailures, (f) => String(f.status ?? f.errorText ?? '未知')), samples: netFailures.slice(0, 20) },
      hoveredFirst: rows.filter((r) => r.hoveredFirst).length,
      driftRestored: count(rows.filter((r) => r.drifter), (r) => r.drifter?.restoredBy ?? '没还原'),
      axe: axeSummary,
      runs: runs.map((run) => ({ mode: run.mode ?? null, segments: run.segments?.length ?? null, ms: run.ms ?? null, complete: run.complete ?? null, restarts: run.restarts ?? 0, resets: run.resets?.length ?? 0, freshProjects: run.freshProjects?.length ?? 0, ladders: run.ladders?.length ?? 0, freshWorlds: (run.segments ?? []).reduce((sum, seg) => sum + (seg.freshWorlds ?? 0), 0), toursEnded: (run.segments ?? []).reduce((sum, seg) => sum + (seg.toursEnded ?? 0), 0) })),
    },
  }
}

/** 扫描整个 run 目录（支持 <run>/<格>/<世界> 与 <run>/<世界> 两种布局）的 axe 记录并按屏一行汇总。 */
export function summarizeRunAxe(runDir, { cells = null, baseline = [] } = {}) {
  const run = path.resolve(runDir)
  if (!fs.existsSync(run)) return summarizeAxeScreens([], { baseline })
  const detectedCells = (cells ?? fs.readdirSync(run).filter((name) => /^(zh|en)-(light|dark)-\d+$/.test(name)))
    .map((c) => c.trim())
    .filter((c) => fs.existsSync(path.join(run, c)))
    .sort()
  const records = []
  if (detectedCells.length > 0) {
    for (const cell of detectedCells) {
      for (const world of WORLDS) {
        const dir = path.join(run, cell, world)
        if (!fs.existsSync(dir)) continue
        const screens = readJsonl(path.join(dir, 'screens.jsonl')).filter((s) => !s.finished)
        const axe = readJsonl(path.join(dir, 'axe', 'axe.jsonl'))
        for (const rec of extractWorldAxeRecords(axe, screens, world)) {
          records.push({ ...rec, cell, world })
        }
      }
    }
  } else {
    for (const world of WORLDS) {
      const dir = path.join(run, world)
      if (!fs.existsSync(dir)) continue
      const screens = readJsonl(path.join(dir, 'screens.jsonl')).filter((s) => !s.finished)
      const axe = readJsonl(path.join(dir, 'axe', 'axe.jsonl'))
      for (const rec of extractWorldAxeRecords(axe, screens, world)) {
        records.push({ ...rec, cell: null, world })
      }
    }
    const rootAxe = readJsonl(path.join(run, 'axe.jsonl'))
    for (const rec of rootAxe) records.push(rec)
  }
  return summarizeAxeScreens(records, { baseline })
}

/** 第一段 / 第二段同格同世界并排：按「没到达的原因」逐类比，外加点了几个。 */
export function compareWorld(stage1, stage2) {
  const reasons = [...new Set([...Object.keys(stage1.unreachedByReason ?? {}), ...Object.keys(stage2.unreachedByReason ?? {})])].sort()
  const details = [...new Set([...Object.keys(stage1.unreachedByDetail ?? {}), ...Object.keys(stage2.unreachedByDetail ?? {})])].sort()
  return {
    clicked: { stage1: stage1.clicked, stage2: stage2.clicked },
    onlyBehindLayer: { stage1: stage1.onlyBehindLayer ?? 0, stage2: stage2.onlyBehindLayer ?? 0 },
    unreached: { stage1: stage1.unreached ?? Object.values(stage1.unreachedByReason ?? {}).reduce((a, b) => a + b, 0), stage2: stage2.unreached },
    behindLayer: { stage1: stage1.behindLayer ?? 0, stage2: stage2.behindLayer },
    byReason: Object.fromEntries(reasons.map((reason) => [reason, { stage1: stage1.unreachedByReason?.[reason] ?? 0, stage2: stage2.unreachedByReason?.[reason] ?? 0 }])),
    byDetail: Object.fromEntries(details.map((detail) => [detail, { stage1: stage1.unreachedByDetail?.[detail] ?? 0, stage2: stage2.unreachedByDetail?.[detail] ?? 0 }])),
  }
}

/** 步骤名：v2 步骤可以是字符串 id 或对象。 */
export const stepName = (step) => (typeof step === 'string' ? step : step.id ?? step.gap ?? step.find?.selector ?? step.find?.hook ?? [].concat(step.find?.uiKey ?? []).join('|'))

function loadFeatures(inventoryDir) {
  const v2 = path.join(inventoryDir, 'features.v2.json')
  const file = fs.existsSync(v2) ? v2 : path.join(inventoryDir, 'features.json')
  const json = JSON.parse(fs.readFileSync(file, 'utf8'))
  return { file, features: (Array.isArray(json) ? json : json.features).filter((feature) => feature.level === '新手必会') }
}

function loadAxeBaseline(file) {
  if (!file || !fs.existsSync(file)) return []
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  return Array.isArray(raw) ? raw : (raw.knownIssues ?? [])
}

function main() {
  const { values } = parseArgs({ options: {
    run: { type: 'string' }, 'inventory-dir': { type: 'string' }, cells: { type: 'string' },
    baseline: { type: 'string' }, 'baseline-cell': { type: 'string', default: 'zh-light-1100' },
    'axe-baseline': { type: 'string' }, 'axe-only': { type: 'boolean', default: false },
    'axe-report': { type: 'string' },
  } })
  if (!values.run) throw new Error('要 --run <run 目录>')
  const run = path.resolve(values.run)
  const axeBaseline = loadAxeBaseline(values['axe-baseline'])
  const requestedCells = values.cells ? values.cells.split(',') : null

  if (values['axe-only']) {
    const axe = summarizeRunAxe(run, { cells: requestedCells, baseline: axeBaseline })
    const md = formatAxeMarkdown(axe)
    fs.writeFileSync(path.join(run, 'axe-summary.json'), `${JSON.stringify(axe, null, 2)}\n`)
    if (values['axe-report']) {
      fs.mkdirSync(path.dirname(path.resolve(values['axe-report'])), { recursive: true })
      fs.writeFileSync(path.resolve(values['axe-report']), md)
    }
    process.stdout.write(md)
    if (!axe.pass) process.exitCode = 1
    return
  }

  if (!values['inventory-dir']) throw new Error('要 --run <run 目录> --inventory-dir <清点目录>')
  const inventory = JSON.parse(fs.readFileSync(path.join(values['inventory-dir'], 'inventory.json'), 'utf8'))
  const items = Array.isArray(inventory) ? inventory : inventory.items
  const { file: featuresFile, features } = loadFeatures(values['inventory-dir'])
  const byId = new Map(items.map((item) => [item.id, item]))
  const cells = (requestedCells ?? fs.readdirSync(run).filter((name) => /^(zh|en)-(light|dark)-\d+$/.test(name))).map((c) => c.trim()).filter((c) => fs.existsSync(path.join(run, c))).sort()

  const perCell = {}
  const matchedAnywhere = new Set()
  const areaHits = {}
  const uiOnly = []
  const allRows = []
  const allAxeRecords = []
  for (const cell of cells) {
    perCell[cell] = {}
    for (const world of WORLDS) {
      const dir = path.join(run, cell, world)
      if (!fs.existsSync(path.join(dir, 'explore.jsonl')) && !fs.existsSync(path.join(dir, 'screens.jsonl')) && !fs.existsSync(path.join(dir, 'axe', 'axe.jsonl'))) continue
      const { rows, axeRecords, summary } = summarizeWorld(dir, { axeBaseline, cell, world })
      perCell[cell][world] = summary
      allRows.push(...rows.map((row) => ({ ...row, cell })))
      allAxeRecords.push(...axeRecords.map((rec) => ({ ...rec, cell, world })))
      for (const row of rows) {
        for (const { id } of row.inventory ?? []) {
          matchedAnywhere.add(id)
          const area = byId.get(id)?.area
          if (area) areaHits[area] = (areaHits[area] ?? 0) + 1
        }
        if (row.reached && !(row.inventory ?? []).length) uiOnly.push({ cell, world, screen: row.screen, key: row.key })
      }
    }
  }

  let stage1Compare = null
  if (values.baseline && perCell[values['baseline-cell']]) {
    stage1Compare = { cell: values['baseline-cell'], baseline: path.resolve(values.baseline), worlds: {} }
    for (const world of WORLDS) {
      const dir = path.join(path.resolve(values.baseline), world)
      const now = perCell[values['baseline-cell']][world]
      if (!now || !fs.existsSync(path.join(dir, 'explore.jsonl'))) continue
      stage1Compare.worlds[world] = compareWorld(summarizeWorld(dir).summary, now)
    }
  }

  const passedAreas = new Set(Object.entries(areaHits).filter(([, n]) => n >= 2).map(([area]) => area))
  const stepIds = new Set(features.flatMap((feature) => (feature.steps ?? []).map((step) => (typeof step === 'string' ? step : step.id)).filter(Boolean)))
  const inScope = items.filter((item) => stepIds.has(item.id) || (item.layer === 'control' && item.kind !== 'state' && passedAreas.has(item.area)))
  const inventoryNotInUi = inScope.filter((item) => !matchedAnywhere.has(item.id))
  const coverage = {
    scopeRule: '范围内 = 17 个新手必会功能的步骤 id + 走到的屏上对上过（全部格合计 ≥2 条）的 area 里 layer=control、kind≠state 的条目',
    countingRule: '背后有弹层（弹层开着时底下那页的控件）单独计、不算没到达；scan / popups 模式按设计不点的行单独计；焦点只认 focusReturned=false；请求失败来自调试口旁路',
    cells,
    inScopeInventory: inScope.length,
    inScopeMatched: inScope.length - inventoryNotInUi.length,
    reachRate: Object.fromEntries(cells.map((cell) => {
      const worlds = Object.values(perCell[cell])
      const reached = worlds.reduce((sum, w) => sum + w.reached, 0)
      const unreached = worlds.reduce((sum, w) => sum + w.unreached, 0)
      const rate = (r, u) => (r + u ? Number((r / (r + u)).toFixed(3)) : null)
      const byWorld = Object.fromEntries(Object.entries(perCell[cell]).map(([world, w]) => [world, { reached: w.reached, unreached: w.unreached, clicked: w.clicked, behindLayer: w.behindLayer, onlyBehindLayer: w.onlyBehindLayer, modeSkipped: w.modeSkipped, rate: rate(w.reached, w.unreached) }]))
      return [cell, { reached, unreached, behindLayer: worlds.reduce((sum, w) => sum + w.behindLayer, 0), onlyBehindLayer: worlds.reduce((sum, w) => sum + w.onlyBehindLayer, 0), clicked: worlds.reduce((sum, w) => sum + w.clicked, 0), rate: rate(reached, unreached), byWorld }]
    })),
    stage1Compare,
    mismatch: {
      uiNotInInventory: uiOnly.length,
      inventoryNotInUi: inventoryNotInUi.length,
      inventoryNotInUiByWorld: count(inventoryNotInUi, (item) => item.world ?? '未标'),
      inventoryNotInUiByArea: count(inventoryNotInUi, (item) => item.area ?? '未标'),
    },
    passedAreas: [...passedAreas].sort(),
    axe: summarizeAxeScreens(allAxeRecords, { baseline: axeBaseline }),
    perCell,
    samples: { uiNotInInventory: uiOnly.slice(0, 40), inventoryNotInUi: inventoryNotInUi.slice(0, 40).map((item) => ({ id: item.id, world: item.world, reach: item.reach })) },
  }
  fs.writeFileSync(path.join(run, 'coverage.json'), `${JSON.stringify(coverage, null, 2)}\n`)
  if (values['axe-report']) {
    fs.mkdirSync(path.dirname(path.resolve(values['axe-report'])), { recursive: true })
    fs.writeFileSync(path.resolve(values['axe-report']), formatAxeMarkdown(coverage.axe))
  }

  const verdicts = features.map((feature) => {
    const byCell = {}
    for (const cell of cells) {
      const worlds = feature.world ? [feature.world] : WORLDS
      for (const world of worlds) {
        const step = readJsonl(path.join(run, cell, world, 'steps.jsonl')).filter((row) => row.feature === feature.id).at(-1)
        if (!step) continue
        const stuck = step.stuck ? step.steps?.[step.stuck - 1] : null
        byCell[cell] = {
          world,
          walked: step.walked,
          stuckStep: stuck ? { n: step.stuck, name: stepName(stuck.id ? stuck.id : stuck), why: stuck.why ?? null } : (step.walked === false ? { n: null, why: step.why ?? null } : null),
          gap: step.gap ?? null,
          steps: (step.steps ?? []).map((s) => ({ n: s.n, id: s.id ?? null, find: s.find ?? null, reached: s.reached, clicked: s.clicked ?? false, by: s.by ?? null, why: s.why ?? null, waitedMs: s.waitedMs ?? null, advanced: s.advanced ?? null, regoto: s.regoto ?? null })),
          clicks: step.clicks ?? 0,
          screen: step.screen,
          shots: (step.steps ?? []).flatMap((s) => [s.shot, s.after]).filter(Boolean),
        }
      }
    }
    return { id: feature.id, name: feature.name?.zh, world: feature.world ?? null, screen: feature.screen ?? null, prerequisites: feature.prerequisites, steps: (feature.steps ?? []).map(stepName), byCell }
  })
  fs.writeFileSync(path.join(run, 'features-verdict-input.json'), `${JSON.stringify(verdicts, null, 2)}\n`)
  const rates = Object.entries(coverage.reachRate).map(([cell, r]) => `${cell} ${r.rate ?? '—'}（点了 ${r.clicked}）`).join(' · ')
  console.log(`汇总完成：${cells.join(' / ')} · 功能清单 ${path.basename(featuresFile)} · 范围内清单 ${coverage.inScopeInventory} 条 · 对上 ${coverage.inScopeMatched} · 到达率 ${rates} → ${run}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
