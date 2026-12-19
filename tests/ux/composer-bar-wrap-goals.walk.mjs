// 生成底栏「放不下就整组折行」的目标测试（方向检查 docs/engineering/direction-checks/2026-12-17-composer-bar-wrap.md，D-1220 ★9）。
//
// 要的结果：生成底栏在任何窗口、字体、中英文下 ①模型名不被截；②各件不叠压，免得点方式格时误点花钱的「生成」。
// 判卷只读屏上看到的（DOM 几何与文字是否溢出），不读让位清单算出的样子当答案：
//   ★9-1 GPT Image 2.6 Flare × 行宽 581 / 598 × 中英 × 镜头文生图 / 图生图 / 参考卡 / 已生成态：全名可见（模型格内没有被截的字）。
//   ★9-2 底栏定宽 252 × 英文 × 目录里最宽的名字 × 四个宿主：可点的件两两不相交、都在底栏的框里；允许多行。
//   ★9-3 往目录夹具注入约 40 字符的长名（让位代码不动）× 底栏宽 325 / 342 / 394 × 中英 × 四个宿主：全名可见（可在格内折行）、0 叠压。
//   ★9-4 行宽 900 × 全目录：都只有一行、名字不截；给 --baseline <目录> 时再和那份逐格指纹（main 上跑出来的 cells-*.json）比，逐格相同。
// 另外逐格打印（行宽 581 / 598 / 650 / 900 全目录）：模型名尺子宽、屏上模型字宽、余量、行数，以及 document.fonts.check('13px "Inter Variable"')，
// 给「CI 上为什么被截、本机为什么不截」留数（字体回退）。
//
// 用法：node tests/ux/composer-bar-wrap-goals.walk.mjs [--out <目录>] [--baseline <目录>]   （PARTS=matrix,e1a,hosts 只跑部分，缺省全跑）
//   证据：<out>/cells-<lang>.json（逐格事实与指纹）、<out>/report.json（每条判据与红格）。
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { stationTimeout } from './_station-budget.mjs'
import { openDesignLabScreen } from './uiDriverLab.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'

const out = walkEvidenceDir()
const { baseline } = parseArgs({ args: process.argv.slice(2), options: { baseline: { type: 'string' } }, strict: false, allowPositionals: true }).values
const YIELD_OWNER = '/src/workbench/generationCanvas/nodes/composerBarYield.ts'
const INJECTED = 'Seedance 2.0 Pro (RunningHub Relay Channel)'
const FLARE = 'gpt-image-2.6-flare'
const LONGEST = { video: 'grok-imagine-video-1.5-official', image: 'grok-imagine-image-2.0-official' }
const PARTS = new Set((process.env.PARTS || 'matrix,e1a,hosts').split(','))
const surface = {}, results = [], errors = []
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` · ${detail}`}`) }
const settle = (p) => p.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))))

const hookRulers = (p) => p.context().addInitScript(() => {
  window.__rulerRoots = []
  const attach = Element.prototype.attachShadow
  Element.prototype.attachShadow = function (options) { const root = attach.call(this, options); window.__rulerRoots.push(root); return root }
})

/** 一只底栏的屏上事实：可点的件（叶子）几何、被截的字、行数、尺子与余量、逐格指纹。scope = 这只底栏所在的宿主根。 */
const readFooter = (p, scopeSelector, index = 0) => p.evaluate(async ({ scopeSelector, owner, index }) => {
  const scope = document.querySelector(scopeSelector)
  const footer = scope?.querySelectorAll('[data-node-composer-footer]')[index]
  if (!footer) return null
  // 下面的「点得到」要按视口坐标打点：先把这只底栏滚到视口中间。
  footer.scrollIntoView({ block: 'center', inline: 'nearest' })
  const box = footer.parentElement.getBoundingClientRect()
  const fb = footer.getBoundingClientRect()
  // 读屏专用的 1px 元素（sr-only）不是可点的件。
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width >= 4 && r.height >= 4 && getComputedStyle(el).visibility !== 'hidden' }
  const clickable = [...footer.querySelectorAll('button, [role="button"], [role="combobox"], a[href], input, textarea, select')].filter(visible)
  const leaves = clickable.filter((el) => !clickable.some((other) => other !== el && el.contains(other)))
  const rects = leaves.map((el) => ({ el, r: el.getBoundingClientRect(), text: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 48) }))
  const overlaps = []
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const a = rects[i].r, b = rects[j].r
    const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
    if (w > 0.5 && h > 0.5) overlaps.push(`${rects[i].text} × ${rects[j].text}`)
  }
  // 点得到：每件正中那一点真落在它自己身上（没被别的件、浮层或裁切盖住），误点「生成」的那一类也算叠压。
  for (const { el, r, text } of rects) {
    const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)
    if (!hit || !el.contains(hit)) overlaps.push(`点不到 ${text}（落在 ${hit ? (hit.getAttribute('aria-label') || hit.tagName) : '视口外'}）`)
  }
  const outside = rects.filter(({ r }) => r.left < box.left - 0.5 || r.right > box.right + 0.5).map(({ text }) => text)
  // 生成钮永远在最后一行最右（同 DecisionBar）：折不折行都一样。
  const sendLeaf = rects.filter(({ el }) => el.closest('[data-yield-action]')).at(-1)
  if (sendLeaf && (sendLeaf.r.right < fb.right - 1 || rects.some(({ r }) => r.top > sendLeaf.r.bottom - 1))) outside.push(`生成钮不在最后一行最右：${sendLeaf.text}`)
  const summary = footer.querySelector('[data-parameter-summary]')
  // 被截的字：带字的元素（摘要按值整段收，不算）横向放不下，或在裁切的盒子里竖向放不下。
  const clipped = [...footer.querySelectorAll('*')].filter((el) => {
    if (summary?.contains(el) || el.closest('[aria-hidden="true"]') || !visible(el)) return false
    if (![...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim())) return false
    const style = getComputedStyle(el)
    return el.scrollWidth > el.clientWidth + 0.5 || (style.overflowY !== 'visible' && el.scrollHeight > el.clientHeight + 0.5)
  }).map((el) => el.textContent.trim())
  const lines = new Set()
  for (const { r } of rects) { const mid = (r.top + r.bottom) / 2; if (![...lines].some((y) => Math.abs(y - mid) < 6)) lines.add(mid) }
  const selects = footer.querySelectorAll('[data-bar-segment="model-params"] button[aria-haspopup="listbox"]')
  const modelButton = selects[0] ?? null
  const modelText = modelButton ? [...modelButton.querySelectorAll('span')].find((s) => [...s.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim())) : null
  const roots = (window.__rulerRoots ?? []).filter((root) => root.host.isConnected && scope.contains(root.host))
  // 量层结构（2026-12-20 从删掉的 composer-bar-yield-calibration 接过来）：每只底栏一个 aria-hidden 闭根，里面只有纯文字 span，
  // 不进无障碍树、外面的 DOM 查询读不到。
  const rulerOk = roots.length === 1 && roots[0].mode === 'closed' && roots[0].host.shadowRoot === null && roots[0].host.getAttribute('aria-hidden') === 'true'
    && [...roots[0].childNodes].every((el) => el.nodeType === Node.ELEMENT_NODE && el.tagName === 'SPAN' && [...el.childNodes].every((n) => n.nodeType === Node.TEXT_NODE) && ![...el.attributes].some((a) => a.name === 'role' || a.name.startsWith('data-')))
  let rulerModel = null
  if (roots.length === 1 && roots[0].children.length >= 4) {
    const { composerRulerSlots } = await import(owner)
    const words = [...roots[0].children].map((el) => ({ text: el.textContent, width: el.getBoundingClientRect().width }))
    rulerModel = composerRulerSlots(words).model.width
  }
  const slot = footer.querySelector('[data-parameter-summary-slot]')
  const modelVisible = modelText ? modelText.clientWidth : null
  const slack = slot && summary && rulerModel !== null && modelVisible !== null
    ? (slot.getBoundingClientRect().width - summary.getBoundingClientRect().width) - Math.max(0, rulerModel - modelVisible) : null
  return {
    footerWidth: Math.round(fb.width), footerHeight: Math.round(fb.height),
    lines: lines.size, overlaps, outside, clipped,
    // 底栏自己挑的「折没折」（量具）；浏览器真折了它却说没折 = 量具比浏览器乐观，后半组没按折行的样子靠右。
    pickWrapped: footer.hasAttribute('data-node-composer-footer-wrapped'),
    rulerOk,
    model: modelButton?.textContent.trim() ?? '', modelTitle: modelButton?.getAttribute('title') ?? modelText?.getAttribute('title') ?? '',
    footerText: footer.textContent,
    rulerModel: rulerModel === null ? null : Math.round(rulerModel * 10) / 10, modelVisible, slack: slack === null ? null : Math.round(slack * 10) / 10,
    fontFamily: modelText ? getComputedStyle(modelText).fontFamily : '',
    // 逐格指纹：每个可点叶子相对底栏的位置、宽高和字，加底栏高。
    print: [Math.round(fb.height), ...rects.map(({ r, text }) => [Math.round(r.left - fb.left), Math.round(r.top - fb.top), Math.round(r.width), Math.round(r.height), text])],
  }
}, { scopeSelector, owner: YIELD_OWNER, index })

try {
  // ── 甲：分镜行 / 参考卡全目录（真窗行宽；实验室 sbl-yield-matrix 和真窗同宽，见 composer-params.walk.mjs ③c 的校准）──
  for (const lang of PARTS.has('matrix') ? ['zh-CN', 'en'] : []) {
    await openDesignLabScreen(surface, { screen: 'storyboard-reuse', state: 'sbl-yield-matrix', viewport: { width: 1400, height: 900 } })
    const p = surface.lab.page
    p.on('pageerror', (e) => errors.push(String(e)))
    await hookRulers(p)
    await p.goto(surface.lab.url + (lang === 'en' ? '&lang=en' : ''), { timeout: 180_000 })
    await p.waitForFunction(() => window.__designLabReady === true && Boolean(window.__sblYield), null, { timeout: stationTimeout({ operations: 4 }) })
    await p.evaluate(() => document.fonts.ready)
    const fonts = await p.evaluate(() => ({ interVariable: document.fonts.check('13px "Inter Variable"'), loaded: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family) }))
    console.log(`FONTS ${lang} ${JSON.stringify(fonts)}`)
    const cells = []
    for (const width of [581, 598, 650, 900]) {
      const combos = await p.evaluate((w) => window.__sblYield.combos(w), width)
      for (const combo of combos) {
        const id = `${combo.host}:${combo.archetypeId}/${combo.modeId}@${combo.width}${combo.generated ? '+done' : ''}`
        await p.evaluate((c) => window.__sblYield.set(c), combo)
        const ready = await p.waitForFunction((want) => { const h = document.querySelector('[data-sbl-yield]'); return h?.getAttribute('data-sbl-yield') === want && Boolean(h.querySelector('[data-node-composer-footer]')) }, id, { timeout: stationTimeout({ operations: 1 }) }).then(() => true).catch(() => false)
        if (!ready) { cells.push({ id, width, combo, missing: true }); continue }
        await settle(p)
        const facts = await readFooter(p, '[data-sbl-yield]')
        const kept = { ...facts }
        delete kept.footerText
        cells.push({ id, width, combo, ...kept })
        if (width !== 900) console.log(`CELL ${lang} ${id} ruler=${facts.rulerModel} visible=${facts.modelVisible} slack=${facts.slack} lines=${facts.lines} clipped=${facts.clipped.length}`)
      }
    }
    fs.writeFileSync(path.join(out, `cells-${lang}.json`), JSON.stringify({ fonts, cells }, null, 1))
    const missing = cells.filter((c) => c.missing).map((c) => c.id)
    check(`甲 · 全目录 ${lang}：每格都画出了底栏 · ${cells.length} 格`, cells.length > 0 && !missing.length, JSON.stringify(missing.slice(0, 5)))
    const live = cells.filter((c) => !c.missing)
    const rulerBad = live.filter((c) => !c.rulerOk).map((c) => c.id)
    check(`量层 · 全目录 ${lang}：每只底栏一个 aria-hidden 闭根、里面只有纯文字 span · ${live.length} 格`, live.length > 0 && !rulerBad.length, JSON.stringify(rulerBad.slice(0, 5)))
    // ★9-1
    const flare = live.filter((c) => c.combo.archetypeId === FLARE && (c.width === 581 || c.width === 598))
    const flareBad = flare.filter((c) => c.clipped.length).map((c) => `${c.id}「${c.clipped.join('｜')}」`)
    const flareHosts = new Set(flare.map((c) => `${c.combo.host}/${c.combo.modeId}${c.combo.generated ? '+done' : ''}`))
    check(`★9-1 · GPT Image 2.6 Flare × 行宽 581 / 598 × ${lang}：镜头文生图 / 图生图 / 参考卡 / 已生成态全名可见 · ${flare.length} 格`, flare.length >= 8 && flareHosts.size >= 4 && !flareBad.length, JSON.stringify({ hosts: [...flareHosts], bad: flareBad.slice(0, 6) }))
    // 全目录也判：任何格名字不截、不叠压、不出框（★9 目标本身，不只 Flare）。
    for (const width of [581, 598, 650]) {
      const at = live.filter((c) => c.width === width)
      const bad = at.filter((c) => c.clipped.length || c.overlaps.length || c.outside.length || (c.lines > 1 && !c.pickWrapped)).map((c) => `${c.id}${c.clipped.length ? `「截:${c.clipped.join('｜')}」` : ''}${c.overlaps.length ? `「叠:${c.overlaps[0]}」` : ''}${c.outside.length ? `「出框:${c.outside[0]}」` : ''}${c.lines > 1 && !c.pickWrapped ? '「浏览器自己折的」' : ''}`)
      const wrapped = at.filter((c) => c.lines > 1).length
      console.log(`TALLY ${lang} @${width}: 格 ${at.length} · 名字被截 ${at.filter((c) => c.clipped.length).length} · 两行 ${wrapped}（${at.length ? Math.round((wrapped / at.length) * 100) : 0}%）`)
      check(`★9 目标 · 全目录 行宽 ${width} × ${lang}：名字不截、可点件不叠、不出底栏框、生成钮在最后一行最右、折行都由底栏自己挑 · ${at.length} 格`, at.length > 0 && !bad.length, `${bad.length} 格：${JSON.stringify(bad.slice(0, 4))}`)
    }
    // ★9-4
    const wide = live.filter((c) => c.width === 900)
    const wideBad = wide.filter((c) => c.lines !== 1 || c.clipped.length || c.overlaps.length).map((c) => `${c.id}（${c.lines} 行${c.clipped.length ? '，有截字' : ''}）`)
    check(`★9-4 · 行宽 900 × 全目录 × ${lang}：都只有一行、名字不截 · ${wide.length} 格`, wide.length > 0 && !wideBad.length, JSON.stringify(wideBad.slice(0, 5)))
    if (baseline) {
      const base = JSON.parse(fs.readFileSync(path.join(baseline, `cells-${lang}.json`), 'utf8')).cells.filter((c) => c.width === 900 && !c.missing)
      const byId = new Map(base.map((c) => [c.id, JSON.stringify(c.print)]))
      const differ = wide.filter((c) => byId.get(c.id) !== JSON.stringify(c.print)).map((c) => c.id)
      check(`★9-4 · 行宽 900 × 全目录 × ${lang}：和基线（${baseline}）逐格相同 · ${wide.length} 格`, base.length === wide.length && !differ.length, `基线 ${base.length} 格、本次 ${wide.length} 格；不同 ${differ.length} 格：${JSON.stringify(differ.slice(0, 5))}`)
    }
  }

  // ★9-2 旧形状：分镜行最窄一档（E1a 320，wrap 分支）英文，每一行的底栏。第二段删掉这一档后，此格随样张一起删。
  if (PARTS.has('e1a')) {
    await openDesignLabScreen(surface, { screen: 'storyboard-reuse', state: 'sbl-e1a-320', viewport: { width: 1400, height: 900 } })
    const p = surface.lab.page
    await p.goto(surface.lab.url + '&lang=en', { timeout: 180_000 })
    await p.waitForFunction(() => window.__designLabReady === true, null, { timeout: stationTimeout({ operations: 2 }) })
    await settle(p)
    const count = await p.evaluate(() => document.querySelectorAll('[data-design-lab-shot] [data-node-composer-footer]').length)
    const bad = []
    for (let index = 0; index < count; index++) {
      const facts = await readFooter(p, '[data-design-lab-shot]', index)
      if (facts.overlaps.length || facts.outside.length) bad.push({ index, overlaps: facts.overlaps, outside: facts.outside })
    }
    check(`★9-2 · 分镜行最窄一档 E1a 320 × en：每行底栏可点件两两不相交、都在底栏框里 · ${count} 行`, count > 0 && !bad.length, JSON.stringify(bad.slice(0, 3)))
  }

  // ── 乙：四个生产宿主定宽（实验室 yieldHistory：同一组件真挂在画布 / 列表 / 分镜行 / 参考卡里，底栏宽直接给定）──
  if (PARTS.has('hosts')) {
    await openDesignLabScreen(surface, { screen: 'node-composer-bar', state: 'cp-matrix', viewport: { width: 1900, height: 1100 } })
    const p = surface.lab.page
    p.on('pageerror', (e) => errors.push(String(e)))
    await p.goto(surface.lab.url + '&yield-history=1', { timeout: 180_000 })
    await p.waitForFunction(() => window.__yieldHistory, null, { timeout: stationTimeout({ operations: 2 }) })
    const mount = async ({ host, lang, model, mode, label, width }) => {
      await p.evaluate(async ({ host, lang, model, mode, label, width }) => {
        const resource = performance.getEntriesByType('resource').map((r) => r.name).find((u) => /\/deps\/i18next\.js(\?|$)/.test(u))
        await (await import(resource)).default.changeLanguage(lang)
        window.__yieldHistory.set({ host, width, model, mode, duration: 5, resolution: host === 'anchor' ? '2K' : '720p', busy: false, label })
        window.__yieldHistory.remount()
      }, { host, lang, model, mode, label, width })
      await settle(p)
      await settle(p)
      return readFooter(p, '[data-yield-history]')
    }
    const HOSTS = ['canvas', 'list', 'shot', 'anchor']
    // ★9-2
    for (const host of HOSTS) {
      const kind = host === 'anchor' ? 'image' : 'video'
      const facts = await mount({ host, lang: 'en', model: LONGEST[kind], mode: kind === 'image' ? 't2i' : 't2v', width: 252 })
      check(`★9-2 · 底栏宽 252 × en × 最宽名（${LONGEST[kind]}）× ${host}：可点件两两不相交、都在底栏框里（允许多行）`, facts && !facts.overlaps.length && !facts.outside.length, JSON.stringify(facts && { overlaps: facts.overlaps, outside: facts.outside, lines: facts.lines, width: facts.footerWidth }))
    }
    // ★9-3
    for (const host of HOSTS) for (const lang of ['zh-CN', 'en']) for (const width of [325, 342, 394]) {
      const facts = await mount({ host, lang, model: host === 'anchor' ? 'seedream-5-5' : 'seedance-2.5-apimart', mode: host === 'anchor' ? 't2i' : 't2v', label: INJECTED, width })
      const shown = Boolean(facts) && facts.footerText.includes(INJECTED) && !facts.clipped.length
      check(`★9-3 · 注入长名 × 底栏宽 ${width} × ${lang} × ${host}：全名可见（可格内折行）、0 叠压`, shown && !facts.overlaps.length && !facts.outside.length, JSON.stringify(facts && { clipped: facts.clipped, overlaps: facts.overlaps, outside: facts.outside, lines: facts.lines, width: facts.footerWidth }))
    }
  }
} catch (error) {
  errors.push(String(error?.stack || error))
} finally {
  await surface.lab?.close()
}

fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ results, errors }, null, 1))
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} 条过；页面错误 ${errors.length}；证据 ${out}`)
if (errors.length) console.log(errors.slice(0, 3).join('\n'))
process.exit(failed.length || errors.length || !results.length ? 1 : 0)
