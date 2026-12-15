// 模型页「分数和价钱」/「分数」板块：双尺寸 SVG（桌面 600px .c-wide + 手机 360px .c-narrow，字号 >= 13px）+ 收起的对比表 <details>。
// 所有名次、分数、区间、票数全部读自 marketing/content/benchmarks/<id>.json 快照；
// 所有价格全部读自 scripts/marketing/prices.mjs（estimateVideo10s1080p），绝不手写或回退 0。
import { MODEL_SCORES_PRICE_NOTES, PRICE_CHECKED, estimateVideo10s1080p } from '../prices.mjs'
import { escapeAttr, escapeText, localizedPath } from '../shell.mjs'
import { formatDurationMaxText, primaryDurationOf } from './common.mjs'
import { findBenchmarkRow, formatInteger, formatRoundedScore, getBenchmark, getBenchmarkSnapshot } from './benchmarks.mjs'
import { libraryPaths, modelEditorial, publicModels } from './data.mjs'
import { resolveFactOwner } from './works.mjs'

function shortRowLabel(row, includeRankPrefix = false, maxLen = 18) {
  let label = String(row.model ?? '')
    .replace(/^Dreamina\s+/i, '')
    .replace(/\s*\(Gemini[^)]*\)/i, '')
    .replace(/\s*1080p\s*\(Pro\)/i, '')
    .replace(/\s*\(768p\)/i, '')
    .replace(/\s*\(max\)/i, '')
    .replace(/\s*\(high\)/i, '')
    .replace(/^Happy Wan$/i, 'HappyWan')
    .trim()
  const prefix = includeRankPrefix ? `#${row.rank} ` : ''
  const budget = Math.max(8, maxLen - prefix.length)
  if (label.length > budget) label = `${label.slice(0, budget - 1)}…`
  return `${prefix}${label}`
}

function selectChartRows(snapshot, targetRowSlug) {
  const rows = snapshot.rows || []
  if (rows.length <= 10) {
    return { rows, includeRankPrefix: false, scopeCount: rows.length }
  }
  const top = rows.slice(0, 8)
  const inTop = Boolean(targetRowSlug && top.some((r) => r.slug === targetRowSlug))
  if (inTop) {
    return { rows: top, includeRankPrefix: false, scopeCount: 8 }
  }
  const idx = targetRowSlug ? rows.findIndex((r) => r.slug === targetRowSlug) : -1
  if (idx < 0) return { rows: top, includeRankPrefix: false, scopeCount: 8 }
  const tail = []
  if (idx - 1 >= 6) tail.push(rows[idx - 1])
  tail.push(rows[idx])
  const headCount = 8 - tail.length
  return {
    rows: [...rows.slice(0, headCount), ...tail],
    includeRankPrefix: true,
    scopeCount: null,
  }
}

function niceStep(span) {
  if (span <= 140) return 50
  if (span <= 520) return 100
  return 200
}

function renderSingleRankSvg(rows, targetRowSlug, { width, labelX, plotLeft, plotRight, tickFont, rowFont, maxLabelChars = 18, titleId, titleText, borrowed = false }) {
  const lows = rows.map((r) => r.ciLow ?? (r.ci != null ? r.elo - r.ci : r.elo))
  const highs = rows.map((r) => r.ciHigh ?? (r.ci != null ? r.elo + r.ci : r.elo))
  const minVal = Math.min(...lows)
  const maxVal = Math.max(...highs)
  const step = niceStep(maxVal - minVal)
  const domainMin = Math.floor((minVal - 12) / step) * step
  const domainMax = Math.ceil((maxVal + 18) / step) * step
  const span = Math.max(1, domainMax - domainMin)
  const xOf = (v) => plotLeft + ((v - domainMin) / span) * (plotRight - plotLeft)

  const rowGap = 31.8
  const firstY = 28
  const gridBottom = firstY + (rows.length - 1) * rowGap + 14
  const height = Math.round(gridBottom + 32)

  const gridLines = []
  for (let tick = domainMin; tick <= domainMax; tick += step) {
    const tx = xOf(tick)
    if (tx < plotLeft - 4 || tx > plotRight + 4) continue
    gridLines.push(
      `<line x1="${tx.toFixed(1)}" y1="12" x2="${tx.toFixed(1)}" y2="${gridBottom.toFixed(1)}" stroke="#24231f" stroke-width="1"/>` +
      `<text x="${tx.toFixed(1)}" y="${(gridBottom + 20).toFixed(1)}" fill="#8e897f" font-size="${tickFont}" text-anchor="middle" font-family="Inter, sans-serif">${tick}</text>`,
    )
  }

  const rowEls = rows.map((r, i) => {
    const isHighlighted = Boolean(targetRowSlug && r.slug === targetRowSlug)
    const cy = firstY + i * rowGap
    const low = r.ciLow ?? (r.ci != null ? r.elo - r.ci : r.elo)
    const high = r.ciHigh ?? (r.ci != null ? r.elo + r.ci : r.elo)
    const cx = xOf(r.elo)
    const x1 = xOf(low)
    const x2 = xOf(high)
    const dotFill = isHighlighted ? '#7db4ff' : '#6b675f'
    const textFill = isHighlighted ? '#f2efe8' : '#b9b4aa'
    const weight = isHighlighted ? '600' : '400'
    const radius = isHighlighted ? 6 : 5
    const scoreStr = formatRoundedScore(r.elo)
    const lowStr = formatRoundedScore(low)
    const highStr = formatRoundedScore(high)
    const label = shortRowLabel(r, r._withRankPrefix, maxLabelChars)
    const scoreX = Math.min(width - 4, Math.max(x2, cx) + 8)
    const anchor = scoreX > width - 28 ? 'end' : 'start'
    const adjustedScoreX = anchor === 'end' ? Math.max(plotLeft, Math.min(x1, cx) - 8) : scoreX
    const highlightAttr = isHighlighted
      ? (borrowed ? ` data-borrowed-model="${escapeAttr(targetRowSlug)}"` : ' data-current-model="true"')
      : ''
    return `<g data-rank="${r.rank}" data-elo="${r.elo}"${highlightAttr}>` +
      `<text x="${labelX}" y="${(cy + 4).toFixed(1)}" fill="${textFill}" font-size="${rowFont}" font-weight="${weight}" text-anchor="end" font-family="Inter, sans-serif">${escapeText(label)}</text>` +
      `<line x1="${x1.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${cy.toFixed(1)}" stroke="${dotFill}" stroke-width="2" stroke-linecap="round"/>` +
      `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${radius}" fill="${dotFill}" stroke="#0b0b0c" stroke-width="2"><title>${escapeText(`${r.model} ${scoreStr} (${lowStr}–${highStr})`)}</title></circle>` +
      `<text x="${adjustedScoreX.toFixed(1)}" y="${(cy + 4).toFixed(1)}" fill="${textFill}" font-size="${rowFont}" font-weight="${weight}" text-anchor="${anchor}" font-family="Inter, sans-serif">${escapeText(scoreStr)}</text>` +
      `</g>`
  })

  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="${escapeAttr(titleId)}" class="mp-svg"><title id="${escapeAttr(titleId)}">${escapeText(titleText)}</title>${gridLines.join('')}${rowEls.join('')}</svg>`
}

export function renderRankChartFigure(evalOrBenchmarkId, currentSlug, locale, options = {}) {
  const isResolvedObj = Boolean(evalOrBenchmarkId && typeof evalOrBenchmarkId === 'object')
  const benchmarkId = isResolvedObj ? evalOrBenchmarkId.benchmark : evalOrBenchmarkId
  const bench = getBenchmark(benchmarkId)
  const snapshot = getBenchmarkSnapshot(benchmarkId)
  if (!bench || !snapshot) return ''
  const isZh = locale === 'zh-CN'
  const currentRow = isResolvedObj
    ? evalOrBenchmarkId
    : findBenchmarkRow(benchmarkId, currentSlug, { locale, worksDir: options.worksDir })
  const targetRowSlug = currentRow?.ownerSlug ?? currentRow?.slug ?? null
  const isBorrowed = Boolean(currentRow?.borrowed && currentRow?.ownerName)
  const { rows: rawRows, includeRankPrefix, scopeCount } = selectChartRows(snapshot, targetRowSlug)
  const rows = rawRows.map((r) => ({ ...r, _withRankPrefix: includeRankPrefix }))

  const boardTitle = bench.displayTitle[locale] ?? bench.shortName
  const headText = scopeCount
    ? (isZh ? `${boardTitle} · 前 ${scopeCount}` : `${boardTitle} · Top ${scopeCount}`)
    : boardTitle

  let subText = ''
  if (currentRow) {
    const whoZh = isBorrowed ? `${currentRow.ownerName} ` : '当前模型'
    if (currentRow.winRate != null) {
      subText = isZh
        ? `${whoZh}第 ${currentRow.rank} · 盲测胜率 ${Math.round(currentRow.winRate)}%`
        : isBorrowed
          ? `${currentRow.ownerName} #${currentRow.rank} · ${Math.round(currentRow.winRate)}% blind win rate`
          : `#${currentRow.rank} overall · ${Math.round(currentRow.winRate)}% blind win rate`
    } else if (currentRow.anchor) {
      subText = isZh
        ? `${isBorrowed ? `${currentRow.ownerName} ` : ''}第 ${currentRow.rank} · ${formatRoundedScore(currentRow.elo)} Elo 固定基准锚点`
        : `${isBorrowed ? `${currentRow.ownerName} ` : ''}#${currentRow.rank} · ${formatRoundedScore(currentRow.elo)} Elo fixed anchor baseline`
    } else {
      subText = isZh
        ? `${whoZh}第 ${currentRow.rank}（共 ${snapshot.totalModels} 款参评模型）`
        : isBorrowed
          ? `${currentRow.ownerName} #${currentRow.rank} of ${snapshot.totalModels} evaluated models`
          : `#${currentRow.rank} of ${snapshot.totalModels} evaluated models`
    }
  }

  const titleText = isZh
    ? `${boardTitle}分数和 95% 置信区间`
    : `${boardTitle} Elo scores and 95% confidence intervals`

  const wideSvg = renderSingleRankSvg(rows, targetRowSlug, {
    width: 600,
    labelX: 150,
    plotLeft: 162,
    plotRight: 546,
    tickFont: 13,
    rowFont: 13,
    maxLabelChars: 18,
    titleId: `rk-${benchmarkId}-600`,
    titleText,
    borrowed: isBorrowed,
  })
  const narrowSvg = renderSingleRankSvg(rows, targetRowSlug, {
    width: 360,
    labelX: 132,
    plotLeft: 142,
    plotRight: 312,
    tickFont: 13,
    rowFont: 13,
    maxLabelChars: 15,
    titleId: `rk-${benchmarkId}-360`,
    titleText,
    borrowed: isBorrowed,
  })

  const metaParts = [isZh ? '点是分数，横线是 95% 区间' : 'Dot is score; bar is 95% CI']
  if (snapshot.totalPrompts && snapshot.totalVotes) {
    metaParts.push(
      isZh
        ? `${formatInteger(snapshot.totalPrompts)} 题、${formatInteger(snapshot.totalVotes)} 票`
        : `${formatInteger(snapshot.totalPrompts)} prompts, ${formatInteger(snapshot.totalVotes)} votes`,
    )
  } else if (currentRow?.votes) {
    metaParts.push(
      isZh
        ? `${formatInteger(currentRow.votes)} ${bench.sampleUnit['zh-CN']}`
        : `${formatInteger(currentRow.votes)} ${bench.sampleUnit.en}`,
    )
  }
  metaParts.push(isZh ? `读于 ${snapshot.checkedAt}` : `read ${snapshot.checkedAt}`)

  return `<figure class="mp-chart-card" data-benchmark-chart="${escapeAttr(benchmarkId)}">
  <figcaption class="mp-chart-cap">
    <span class="mp-chart-title">${escapeText(headText)}</span>
    ${subText ? `<span class="mp-chart-sub">${escapeText(subText)}</span>` : ''}
  </figcaption>
  <div class="c-wide">${wideSvg}</div>
  <div class="c-narrow">${narrowSvg}</div>
  <p class="mp-chart-foot">${escapeText(metaParts.join(' · '))}</p>
</figure>`
}

function estimateSvgTextWidth(text, fontSize) {
  let width = 4
  for (const ch of String(text)) {
    if (/[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/u.test(ch)) {
      width += fontSize * 1.02
    } else if (ch === ' ' || ch === '.' || ch === '·' || ch === ':') {
      width += fontSize * 0.36
    } else {
      width += fontSize * 0.6
    }
  }
  return width
}

function boxOverlapArea(a, b) {
  const xOverlap = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
  const yOverlap = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
  return xOverlap * yOverlap
}

function renderSingleScatterSvg(points, currentSlug, locale, { width, height, plotLeft, plotRight, plotTop, plotBottom, fontSize, titleId }) {
  const isZh = locale === 'zh-CN'
  const maxCost = Math.max(...points.map((p) => p.cost10s))
  const tickCeil = Math.max(2, Math.ceil(maxCost))
  const elos = points.map((p) => p.elo)
  const minElo = Math.min(...elos)
  const maxElo = Math.max(...elos)
  const step = niceStep(maxElo - minElo)
  const yMin = Math.floor((minElo - 20) / step) * step
  const yMax = Math.ceil((maxElo + 20) / step) * step
  const ySpan = Math.max(1, yMax - yMin)

  const xOf = (cost) => plotLeft + (cost / tickCeil) * (plotRight - plotLeft)
  const yOf = (elo) => plotBottom - ((elo - yMin) / ySpan) * (plotBottom - plotTop)

  const yGrid = []
  for (let yTick = yMin; yTick <= yMax; yTick += step) {
    const py = yOf(yTick)
    yGrid.push(
      `<line x1="${plotLeft}" y1="${py.toFixed(1)}" x2="${plotRight}" y2="${py.toFixed(1)}" stroke="#24231f" stroke-width="1"/>` +
      `<text x="${plotLeft - 8}" y="${(py + 4).toFixed(1)}" fill="#8e897f" font-size="${fontSize}" text-anchor="end" font-family="Inter, sans-serif">${yTick}</text>`,
    )
  }

  const xTicks = []
  const xStep = tickCeil > 6 && width < 400 ? 2 : 1
  for (let c = 0; c <= tickCeil; c += xStep) {
    const px = xOf(c)
    xTicks.push(
      `<text x="${px.toFixed(1)}" y="${plotBottom + 20}" fill="#8e897f" font-size="${fontSize}" text-anchor="middle" font-family="Inter, sans-serif">$${c}</text>`,
    )
  }

  const hint = isZh ? '↖ 又好又便宜' : '↖ Better & cheaper'
  const enriched = points.map((p) => {
    const cx = xOf(p.cost10s)
    const cy = yOf(p.elo)
    const r = p.isCurrent ? 7 : 6
    const labelText = `${p.label} · ${p.formattedPrice}`
    const labelWidth = estimateSvgTextWidth(labelText, fontSize)
    return { ...p, cx, cy, r, labelText, labelWidth }
  })

  const obstacles = [
    {
      left: plotLeft + 8,
      right: plotLeft + 10 + estimateSvgTextWidth(hint, fontSize),
      top: 9,
      bottom: 26,
    },
    ...enriched.map((p) => ({
      left: p.cx - p.r - 2,
      right: p.cx + p.r + 2,
      top: p.cy - p.r - 2,
      bottom: p.cy + p.r + 2,
    })),
  ]

  const placementOrder = [...enriched].sort(
    (a, b) => Number(b.isCurrent) - Number(a.isCurrent) || b.elo - a.elo,
  )
  const placedBySlug = new Map()

  for (const p of placementOrder) {
    const nearRight = p.cx > plotLeft + (plotRight - plotLeft) * 0.62
    const sideA = nearRight ? 'end' : 'start'
    const sideB = nearRight ? 'start' : 'end'
    const candidateSpecs = [
      [sideA, 4],
      [sideB, 4],
      [sideA, -10],
      [sideA, 17],
      ['middle', -11],
      ['middle', 19],
      [sideB, -10],
      [sideB, 17],
      [sideA, -23],
      [sideA, 30],
      ['middle', -24],
      ['middle', 32],
      [sideB, -23],
      [sideB, 30],
      [sideA, -36],
      [sideA, 43],
    ]

    let best = null
    for (let idx = 0; idx < candidateSpecs.length; idx += 1) {
      const [anchor, dy] = candidateSpecs[idx]
      const lx = anchor === 'start' ? p.cx + 11 : anchor === 'end' ? p.cx - 11 : p.cx
      const ly = p.cy + dy
      const box = {
        left: anchor === 'start' ? lx - 1 : anchor === 'end' ? lx - p.labelWidth - 1 : lx - p.labelWidth / 2 - 1,
        right: anchor === 'start' ? lx + p.labelWidth + 1 : anchor === 'end' ? lx + 1 : lx + p.labelWidth / 2 + 1,
        top: ly - fontSize + 1,
        bottom: ly + 3,
      }
      const overflow =
        Math.max(0, plotLeft + 2 - box.left) +
        Math.max(0, box.right - (width - 6)) +
        Math.max(0, 8 - box.top) +
        Math.max(0, box.bottom - (plotBottom - 2))
      let overlap = 0
      for (const obs of obstacles) {
        overlap += boxOverlapArea(box, obs)
      }
      const score = overlap * 100 + overflow * 60 + idx * 0.5
      if (overlap === 0 && overflow === 0) {
        best = { lx, ly, anchor, box, score: 0 }
        break
      }
      if (!best || score < best.score) {
        best = { lx, ly, anchor, box, score }
      }
    }

    obstacles.push(best.box)
    placedBySlug.set(p.slug, best)
  }

  const paintOrder = [...enriched].sort((a, b) => Number(a.isCurrent) - Number(b.isCurrent))
  const pointEls = paintOrder.map((p) => {
    const fill = p.isCurrent ? '#7db4ff' : '#6b675f'
    const textFill = p.isCurrent ? '#f2efe8' : '#b9b4aa'
    const weight = p.isCurrent ? '600' : '400'
    const pos = placedBySlug.get(p.slug)
    const scorePart = p.borrowedOwnerName
      ? `${p.borrowedOwnerName} ${formatRoundedScore(p.elo)}`
      : formatRoundedScore(p.elo)
    return `<g data-scatter-slug="${escapeAttr(p.slug)}">` +
      `<circle cx="${p.cx.toFixed(1)}" cy="${p.cy.toFixed(1)}" r="${p.r}" fill="${fill}" stroke="#0b0b0c" stroke-width="2"><title>${escapeText(`${p.label} ${p.formattedPrice} · ${scorePart}`)}</title></circle>` +
      `<text x="${pos.lx.toFixed(1)}" y="${pos.ly.toFixed(1)}" fill="${textFill}" font-size="${fontSize}" font-weight="${weight}" text-anchor="${pos.anchor}" font-family="Inter, sans-serif">${escapeText(p.labelText)}</text>` +
      `</g>`
  })

  const titleText = isZh
    ? '10 秒 1080P 预估价钱和盲测分数散点图'
    : '10 s 1080p estimated price vs blind arena score'

  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="${escapeAttr(titleId)}" class="mp-svg"><title id="${escapeAttr(titleId)}">${escapeText(titleText)}</title>${yGrid.join('')}${xTicks.join('')}<text x="${plotLeft + 10}" y="23" fill="#8e897f" font-size="${fontSize}" font-family="Inter, sans-serif">${escapeText(hint)}</text>${pointEls.join('')}</svg>`
}

export function renderPriceScoreScatterFigure(evalOrBenchmarkId, currentSlug, locale, data, modelNameFn, pricingMap, options = {}) {
  const isResolvedObj = Boolean(evalOrBenchmarkId && typeof evalOrBenchmarkId === 'object')
  const benchmarkId = isResolvedObj ? evalOrBenchmarkId.benchmark : evalOrBenchmarkId
  const bench = getBenchmark(benchmarkId)
  const snapshot = getBenchmarkSnapshot(benchmarkId)
  if (!bench || !snapshot || snapshot.kind !== 'video') return null
  const currentEval = isResolvedObj
    ? evalOrBenchmarkId
    : findBenchmarkRow(benchmarkId, currentSlug, { locale, worksDir: options.worksDir })
  const isBorrowed = Boolean(currentEval?.borrowed && currentEval?.ownerName)

  const bySlug = new Map(data.models.map((m) => [m.slug, m]))
  const seenSlugs = new Set()
  const points = []

  for (const row of snapshot.rows) {
    const isCurrentOwnerRow = Boolean(
      row.slug && (row.slug === currentSlug || (isBorrowed && row.slug === currentEval.ownerSlug)),
    )
    // 如果当前模型借用母模型分数（如 happywan-prime 借用 happywan），用当前模型的价格画点并在副标题点名分数归属
    const targetSlug = isCurrentOwnerRow ? currentSlug : row.slug
    if (!targetSlug || seenSlugs.has(targetSlug)) continue
    const est = estimateVideo10s1080p(targetSlug, pricingMap)
    if (!est) continue
    seenSlugs.add(targetSlug)
    const modelObj = bySlug.get(targetSlug)
    const label = modelObj ? modelNameFn(modelObj, locale) : shortRowLabel(row, false)
    points.push({
      slug: targetSlug,
      label,
      elo: row.elo,
      cost10s: est.cost10s,
      formattedPrice: est.formatted,
      isCurrent: targetSlug === currentSlug,
      borrowedOwnerName: isCurrentOwnerRow && isBorrowed ? currentEval.ownerName : null,
    })
  }

  if (points.length < 2) return null

  // 当同一榜单已核实 1080P 价格的模型超过 6 个时，优先保留当前模型 + 分数前 5 个有价模型，防止文字叠成一团
  let displayPoints = points
  if (points.length > 6) {
    const topFive = points.filter((p) => !p.isCurrent).slice(0, 5)
    const cur = points.find((p) => p.isCurrent)
    displayPoints = cur ? [cur, ...topFive] : points.slice(0, 6)
  }

  const isZh = locale === 'zh-CN'
  const boardShort = bench.displayTitle[locale] ?? bench.shortName
  const wideSvg = renderSingleScatterSvg(displayPoints, currentSlug, locale, {
    width: 600,
    height: 300,
    plotLeft: 52,
    plotRight: 576,
    plotTop: 38,
    plotBottom: 260,
    fontSize: 13,
    titleId: `sc-${benchmarkId}-600`,
  })
  const narrowSvg = renderSingleScatterSvg(displayPoints, currentSlug, locale, {
    width: 360,
    height: 280,
    plotLeft: 52,
    plotRight: 336,
    plotTop: 38,
    plotBottom: 240,
    fontSize: 14,
    titleId: `sc-${benchmarkId}-360`,
  })

  const footNote = isZh
    ? `只画已核实 1080P 价的模型 · ${MODEL_SCORES_PRICE_NOTES['zh-CN']}`
    : `Plots models with verified 1080p rates only · ${MODEL_SCORES_PRICE_NOTES.en}`

  const scatterSubText = isBorrowed
    ? (isZh
        ? `10 秒 1080P 预估价 · 分数取自 ${currentEval.ownerName}（${boardShort}）`
        : `10 s · 1080p est. · ${currentEval.ownerName} score (${boardShort})`)
    : (isZh ? `10 秒 1080P 预估价 · ${boardShort}` : `10 s · 1080p est. · ${boardShort}`)

  return `<figure class="mp-chart-card" data-price-scatter="${escapeAttr(benchmarkId)}">
  <figcaption class="mp-chart-cap">
    <span class="mp-chart-title">${isZh ? '价钱和分数' : 'Price vs score'}</span>
    <span class="mp-chart-sub">${escapeText(scatterSubText)}</span>
  </figcaption>
  <div class="c-wide">${wideSvg}</div>
  <div class="c-narrow">${narrowSvg}</div>
  <p class="mp-chart-foot" data-scores-price-note>${escapeText(footNote)}</p>
</figure>`
}

function totalRefCount(model) {
  const refs = model?.facts?.references ?? {}
  let sum = 0
  for (const key of ['image_ref', 'video_ref', 'audio_ref']) {
    if (Number.isInteger(refs[key]) && refs[key] > 0) sum += refs[key]
  }
  if (sum > 0) return sum
  let frames = 0
  for (const key of ['first_frame', 'last_frame']) {
    if (Number.isInteger(refs[key]) && refs[key] > 0) frames += refs[key]
  }
  return frames > 0 ? frames : null
}

function normalizeMakerKey(maker) {
  const raw = String(maker ?? '').toLowerCase()
  if (/alibaba|阿里|tongyi|通义/.test(raw)) return 'alibaba'
  if (/bytedance|字节/.test(raw)) return 'bytedance'
  if (/google|谷歌|deepmind/.test(raw)) return 'google'
  if (/openai/.test(raw)) return 'openai'
  if (/kuaishou|快手|kling|可灵/.test(raw)) return 'kuaishou'
  if (/minimax/.test(raw)) return 'minimax'
  if (/black forest/.test(raw)) return 'bfl'
  if (/higgsfield/.test(raw)) return 'higgsfield'
  if (/runway/.test(raw)) return 'runway'
  return raw.trim()
}

function pickComparisonPeers(data, model, editorial, primaryEval, worksDir) {
  const published = publicModels(data).filter(
    (m) => m.kind === model.kind && m.slug !== model.slug && modelEditorial(m.slug, 'zh-CN') && modelEditorial(m.slug, 'en'),
  )
  const bySlug = new Map(published.map((m) => [m.slug, m]))
  const primaryBenchmarkId = primaryEval?.benchmark ?? null
  const snapshot = primaryBenchmarkId ? getBenchmarkSnapshot(primaryBenchmarkId) : null
  const currentRow = primaryEval ?? null

  const ownerSlugOf = (slug) => resolveFactOwner(slug, { worksDir }).ownerSlug
  const isSameModel = (slugA, slugB) =>
    slugA === slugB || ownerSlugOf(slugA) === ownerSlugOf(slugB)

  const chosen = []
  const currentMakerKey = normalizeMakerKey(editorial?.maker ?? modelEditorial(model.slug, 'en')?.maker)

  if (snapshot && currentRow) {
    const candidates = []
    for (const row of snapshot.rows || []) {
      if (!row.slug) continue
      const matchedSlug = bySlug.has(row.slug) && !isSameModel(row.slug, model.slug)
        ? row.slug
        : published.find((m) => ownerSlugOf(m.slug) === row.slug && !isSameModel(m.slug, model.slug))?.slug
      if (!matchedSlug) continue
      if (candidates.some((c) => isSameModel(c.model.slug, matchedSlug))) continue
      const candidateModel = bySlug.get(matchedSlug)
      const makerKey = normalizeMakerKey(
        modelEditorial(matchedSlug, 'en')?.maker ?? modelEditorial(matchedSlug, 'zh-CN')?.maker,
      )
      candidates.push({
        model: candidateModel,
        rank: row.rank,
        dist: Math.abs(row.rank - currentRow.rank),
        makerKey,
      })
    }
    candidates.sort((a, b) => a.dist - b.dist || a.rank - b.rank)

    // 第一轮：取同一榜单上名次最近的两家（不同厂商，排除同模型变体与自家同系）
    const seenMakers = new Set([currentMakerKey])
    for (const cand of candidates) {
      if (chosen.length >= 2) break
      if (cand.makerKey && seenMakers.has(cand.makerKey)) continue
      if (cand.makerKey) seenMakers.add(cand.makerKey)
      chosen.push(cand.model)
    }

    // 第二轮兜底：榜单上凑不足两家不同厂商时，从同榜非变体候选按名次距离补齐
    for (const cand of candidates) {
      if (chosen.length >= 2) break
      if (!chosen.some((m) => isSameModel(m.slug, cand.model.slug))) {
        chosen.push(cand.model)
      }
    }
  }

  for (const slug of editorial.relatedModels ?? []) {
    if (chosen.length >= 2) break
    if (bySlug.has(slug) && !isSameModel(slug, model.slug) && !chosen.some((m) => isSameModel(m.slug, slug))) {
      chosen.push(bySlug.get(slug))
    }
  }
  for (const candidate of published) {
    if (chosen.length >= 2) break
    if (!isSameModel(candidate.slug, model.slug) && !chosen.some((m) => isSameModel(m.slug, candidate.slug))) {
      chosen.push(candidate)
    }
  }
  return [model, ...chosen]
}

export function renderScoresSection({
  model,
  editorial,
  resolvedEvaluations,
  locale,
  data,
  modelNameFn,
  resolutionsOfFn,
  pricingMap,
  worksDir,
}) {
  const rankedEvals = resolvedEvaluations.filter((item) => item.benchmark && item.status !== 'unlisted')
  if (rankedEvals.length === 0) return ''

  const isZh = locale === 'zh-CN'
  // 首图优先选本模型实测上榜的那张榜，其次选名次最靠前的榜（如 HappyWan 选 higgsfield-video #1，Nano Banana 3 选 higgsfield-image #2）
  const sortedRanked = [...rankedEvals].sort(
    (a, b) => Number(Boolean(a.borrowed)) - Number(Boolean(b.borrowed)) || (a.rank ?? 999) - (b.rank ?? 999),
  )
  const primaryEval = sortedRanked[0]

  const rankFig1 = renderRankChartFigure(primaryEval, model.slug, locale, { worksDir })
  const scatterFig = model.kind === 'video'
    ? renderPriceScoreScatterFigure(primaryEval, model.slug, locale, data, modelNameFn, pricingMap, { worksDir })
    : null
  const secondaryEval = !scatterFig && sortedRanked.length > 1 ? sortedRanked[1] : null
  const secondFig = scatterFig ?? (secondaryEval ? renderRankChartFigure(secondaryEval, model.slug, locale, { worksDir }) : '')

  // 对比表（当前模型 + 同一榜单上排除变体后名次最近的两家对照模型）
  const comparedModels = pickComparisonPeers(data, model, editorial, primaryEval, worksDir)
  const videoEstimates = model.kind === 'video'
    ? comparedModels.map((m) => estimateVideo10s1080p(m.slug, pricingMap))
    : []
  const hasAnyTablePrice = videoEstimates.some(Boolean)
  const hasAnyPrice = Boolean(scatterFig || hasAnyTablePrice)

  const tableRows = []
  if (model.kind === 'video' && hasAnyTablePrice) {
    const minCost = Math.min(...videoEstimates.filter(Boolean).map((e) => e.cost10s))
    const cells = comparedModels.map((m, idx) => {
      const est = videoEstimates[idx]
      const best = est && Math.abs(est.cost10s - minCost) < 1e-6
      const cls = [idx === 0 ? 'is-cur' : '', best ? 'is-best' : ''].filter(Boolean).join(' ')
      const text = est ? est.formatted : (isZh ? '未核实' : 'Unverified')
      return `<td${cls ? ` class="${cls}"` : ''}>${escapeText(text)}</td>`
    }).join('')
    tableRows.push(`<tr><th scope="row">${isZh ? '10 秒 · 1080P 预估' : '10 s · 1080p (est.)'}</th>${cells}</tr>`)
  }

  // 把本模型涉及到的登记榜单（含 unlisted 提示榜，最多 3 张）放进对比表
  const evalByBench = new Map(resolvedEvaluations.filter((e) => e.benchmark).map((e) => [e.benchmark, e]))
  const benchIds = [...new Set(resolvedEvaluations.filter((e) => e.benchmark).map((e) => e.benchmark))].slice(0, 3)
  for (const benchId of benchIds) {
    const bench = getBenchmark(benchId)
    if (!bench) continue
    const rowEntries = comparedModels.map((m, idx) => {
      if (idx === 0) {
        const selfEval = evalByBench.get(benchId)
        return selfEval && selfEval.status !== 'unlisted' ? selfEval : null
      }
      return findBenchmarkRow(benchId, m.slug, { locale, worksDir })
    })
    const validRanks = rowEntries.filter(Boolean).map((r) => r.rank)
    const bestRank = validRanks.length ? Math.min(...validRanks) : null
    const cells = rowEntries.map((r, idx) => {
      const best = r && bestRank != null && r.rank === bestRank
      const cls = [idx === 0 ? 'is-cur' : '', best ? 'is-best' : ''].filter(Boolean).join(' ')
      const ownerPrefix = r?.borrowed && r?.ownerName ? `${r.ownerName} ` : ''
      const text = r
        ? (isZh ? `${ownerPrefix}第 ${r.rank} · ${formatRoundedScore(r.elo)}` : `${ownerPrefix}#${r.rank} · ${formatRoundedScore(r.elo)}`)
        : (isZh ? '还没上榜' : 'Not listed')
      return `<td${cls ? ` class="${cls}"` : ''}>${escapeText(text)}</td>`
    }).join('')
    tableRows.push(`<tr><th scope="row">${escapeText(bench.displayTitle[locale] ?? bench.shortName)}</th>${cells}</tr>`)
  }

  if (model.kind === 'video') {
    const durs = comparedModels.map((m) => primaryDurationOf(m)?.max ?? null)
    const maxDur = Math.max(...durs.filter(Number.isFinite))
    const cells = durs.map((d, idx) => {
      const best = d != null && d === maxDur
      const cls = [idx === 0 ? 'is-cur' : '', best ? 'is-best' : ''].filter(Boolean).join(' ')
      const text = formatDurationMaxText(comparedModels[idx], locale, { includeOptions: false }) ?? '—'
      return `<td${cls ? ` class="${cls}"` : ''}>${escapeText(text)}</td>`
    }).join('')
    tableRows.push(`<tr><th scope="row">${isZh ? '最长一条' : 'Longest clip'}</th>${cells}</tr>`)
  }

  const refCounts = comparedModels.map((m) => totalRefCount(m))
  if (refCounts.some((n) => n != null)) {
    const maxRef = Math.max(...refCounts.filter(Number.isFinite))
    const unit = model.kind === 'image' ? (isZh ? ' 张' : '') : (isZh ? ' 份' : '')
    const cells = refCounts.map((n, idx) => {
      const best = n != null && n === maxRef
      const cls = [idx === 0 ? 'is-cur' : '', best ? 'is-best' : ''].filter(Boolean).join(' ')
      const text = n != null ? `${n}${unit}` : '—'
      return `<td${cls ? ` class="${cls}"` : ''}>${escapeText(text)}</td>`
    }).join('')
    tableRows.push(`<tr><th scope="row">${isZh ? '最多参考' : 'Max references'}</th>${cells}</tr>`)
  }

  const resList = comparedModels.map((m) => {
    const top = resolutionsOfFn(m).at(-1) ?? (m.slug === 'magi-2' ? '1080p' : null)
    return top ? top.toUpperCase() : null
  })
  if (resList.some(Boolean)) {
    const rankNum = (val) => {
      if (!val) return 0
      const k = /^(\d+(?:\.\d+)?)K$/.exec(val)
      if (k) return Number(k[1]) * 1000
      const p = /^(\d+)P$/.exec(val)
      return p ? Number(p[1]) : 0
    }
    const maxR = Math.max(...resList.map(rankNum))
    const cells = resList.map((val, idx) => {
      const best = val && rankNum(val) === maxR && maxR > 0
      const cls = [idx === 0 ? 'is-cur' : '', best ? 'is-best' : ''].filter(Boolean).join(' ')
      return `<td${cls ? ` class="${cls}"` : ''}>${escapeText(val ?? '—')}</td>`
    }).join('')
    tableRows.push(`<tr><th scope="row">${isZh ? '最高清晰度' : 'Max resolution'}</th>${cells}</tr>`)
  }

  const comparedNames = comparedModels.map((m) => modelNameFn(m, locale))
  const headCells = comparedModels.map((m, idx) => {
    const label = comparedNames[idx]
    if (idx === 0) return `<th scope="col" class="is-cur-head">${escapeText(label)}</th>`
    const hasPage = Boolean(modelEditorial(m.slug, 'zh-CN') && modelEditorial(m.slug, 'en'))
    const inner = hasPage
      ? `<a href="${escapeAttr(localizedPath(locale, libraryPaths.model(m.slug)))}">${escapeText(label)}</a>`
      : escapeText(label)
    return `<th scope="col">${inner}</th>`
  }).join('')

  const summaryLabel = isZh
    ? `看对比表：${comparedNames.join(' · ')}`
    : `Compare table: ${comparedNames.join(' · ')}`
  const extraPriceNote = !scatterFig && hasAnyTablePrice
    ? `<p class="mp-chart-foot" data-scores-price-note>${escapeText(MODEL_SCORES_PRICE_NOTES[locale])}</p>`
    : ''

  const compareHash = model.kind === 'image' ? '#image-matrix' : '#video-matrix'
  const compareHref = `${localizedPath(locale, libraryPaths.compare)}${compareHash}`
  const compareLinkLabel = model.kind === 'image'
    ? (isZh ? '全部图片模型对比 →' : 'Compare all image models →')
    : (isZh ? '全部视频模型对比 →' : 'Compare all video models →')

  const sectionTitle = hasAnyPrice
    ? (isZh ? '分数和价钱' : 'Scores & price')
    : (isZh ? '分数' : 'Scores')
  const priceAttrs = hasAnyPrice ? ` data-model-scores-price data-checked="${PRICE_CHECKED}"` : ''

  return `<section class="mp-sec" aria-labelledby="scores"${priceAttrs} data-board="model.scores">
  <span id="evaluation" class="mp-anchor-alias" aria-hidden="true"></span>
  <div class="mp-sec-head">
    <h2 id="scores">${escapeText(sectionTitle)}</h2>
    <a class="mp-sec-more" href="${escapeAttr(compareHref)}">${escapeText(compareLinkLabel)}</a>
  </div>
  <div class="mp-charts-grid">
    ${rankFig1}
    ${secondFig}
  </div>
  <details class="mp-details-box" data-board="model.compare-details">
    <summary>${escapeText(summaryLabel)}</summary>
    <div class="mp-details-body">
      <div class="mp-table-wrap">
        <table class="mp-table mp-compare-table">
          <thead><tr><td></td>${headCells}</tr></thead>
          <tbody>${tableRows.join('')}</tbody>
        </table>
      </div>
      ${extraPriceNote}
    </div>
  </details>
</section>`
}
