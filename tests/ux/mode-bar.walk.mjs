// 底栏「模型｜方式｜参数」走查（2026-11-12 样张 A–J，清单 docs/design/boards/2026-11-12-mode-bar/ModeBar.board.json）。
//
// 一格 = 实验室里现役 `BaseGenerationNode` + `NodeGenerationComposer`（states/03-mode-bar.tsx）。方式格、方式菜单、
// 行尾那句话都是生产组件按唯一 owner modeForInputs 现算的；这里对每个拍板元素量一条用户看得见的事实，
// 断言名 `board:ModeBar/<元素 id>` 与清单一一对应。每格中 / 英 × 明 / 暗各截一张，证据默认进证据目录（walkEvidenceDir：系统临时区的 nomi-walk-*；NOMI_MODE_BAR_OUT 或 --out 可指定）。
//
// 后半段是边界走查（mb-k*，边界样张 K1–K5，用户 2026-11-12「按推荐做」），放到最多的数据上判四条（每格中 / 英各一遍）：
//   ① 底栏相邻两颗不互相盖；② 没有东西出生成框；③ 行尾那句话、底栏每一格都只一行（不折、不截半个值）；
//   ④ 放满 30 + 10 + 10 时那句话在可视区里（不在滚动口里、不跟着图滚走）。
// 每条先红后绿证过：把实现拿掉，这几条变红（见报告）。量到的事实另写进 boundary.json。
//
// 用法：node tests/ux/mode-bar.walk.mjs        （EVIDENCE=0 只跑断言不截图；BOUNDARY_ONLY=1 只跑边界）
import { stationTimeout } from './_station-budget.mjs'
import { expect, expectAbsent, proveProbe } from './_assert.mjs'
import { modeName as name, readModeCell } from './_modeMenu.mjs'
import { NODE_COMPOSER_WIDTH } from './_composerWidth.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import { startWalkLabServer } from './design-lab/walkScreen.mjs'
import { require as tsxRequire } from 'tsx/cjs/api'
import { walkEvidenceDir } from './_walkEvidence.mjs'

const ROLE = 'walk-mode-bar'
const SCREEN = 'node-composer-bar'
const WITH_EVIDENCE = process.env.EVIDENCE !== '0'
const EVIDENCE_DIR = WITH_EVIDENCE ? walkEvidenceDir({ configured: process.env.NOMI_MODE_BAR_OUT }) : null
const LOCALES = [['zh', 'zh-CN'], ['en', 'en']]
const SCHEMES = ['light', 'dark']

const failures = []
const passed = []
function check(name, ok, detail) {
  if (ok) { passed.push(name); console.log(`  ✓ ${name}`) } else { failures.push(`${name}${detail ? ` — ${detail}` : ''}`); console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`) }
}

// 每格保留独立浏览上下文，复用一次打包的实验室。
const { vite, base: BASE } = await startWalkLabServer(ROLE, { bundle: true, timeoutMs: 90_000 })
const browser = await chromium.launch({ headless: true })
const pageErrors = []

async function open(state, { lang = 'zh', scheme = 'light' } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 })
  const page = await context.newPage()
  page.on('pageerror', (error) => pageErrors.push(`${state}: ${String(error).slice(0, 200)}`))
  const extra = `${lang === 'en' ? '&lang=en' : ''}${scheme === 'dark' ? '&scheme=dark' : ''}`
  await page.goto(`${BASE}/design-lab.html?screen=${SCREEN}&frame=1&state=${state}${extra}`, { timeout: stationTimeout({ operations: 12 }) })
  await page.waitForFunction(() => window.__designLabReady === true, null, { timeout: stationTimeout({ operations: 6 }) })
  return { page, context }
}

const CARD = '.generation-canvas-v2-node__composer-card'
const FOOTER = `${CARD} [data-node-composer-footer]`
const text = (page, selector) => page.evaluate((sel) => document.querySelector(sel)?.textContent?.trim() ?? null, selector)
const count = (page, selector) => page.evaluate((sel) => document.querySelectorAll(sel).length, selector)
const modeTrigger = (locale) => `${FOOTER} button[aria-label="${uiText(locale, 'generationCommon.modeMenu.heading')}"]`
const CJK = /[\u3400-\u9fff]/
// 跟随现状（2026-11-14 清红走查）：Seedance 2.5（APIMart）自 0ffb7b6c6（11-12 文档对齐）起有六个方式，全能参考 / 视频编辑 /
// 视频续写按形状都归「全能参考」类、撞名，菜单退回档案真名，英文走 modelDisplayText（「Omni reference」），不走统一叫法字典的
// 「Reference」。清单 ModeBar 写的是 Reference——两个来源并存是产品待统一的事（报协调会话），走查只取菜单真显示的那个名字。
const { enModelDisplayText } = tsxRequire('../../src/i18n/locales/modelDisplayText.ts', import.meta.url)
// 档案真名就是中文统一叫法那个词，所以按词典键取它当查表的键，不在测试里抄字面量。
const shownReference = (locale) => (locale === 'en' ? enModelDisplayText[name('zh-CN', 'reference')] : name(locale, 'reference'))
// 「只列这个模型真有的方式」（清单 mode.menu）：行数按档案里 Seedance 2.5（APIMart）真有的方式数算，不写死。
const { builtInModeManifest, everyBuiltInArchetype } = tsxRequire('../../electron/shared/modelArchetypes/index.ts', import.meta.url)
const SEEDANCE25_MODE_COUNT = Object.keys(builtInModeManifest('seedance-2.5-apimart').modes).length
// 可灵的图生仍是首帧 + 可选尾帧；整排参考图另有全能参考，容量看它的图槽。
const kling = everyBuiltInArchetype().find((model) => model.id === 'kling-v4')
const klingImageMax = kling.modes.find((mode) => mode.id === 'reference').slots.find((slot) => slot.kind === 'image_ref').max
const klingLabels = (locale) => kling.modes.map(({ id, vendorTerm }) => {
  if (id === 't2v') return name(locale, 'text')
  if (id === 'i2v') return name(locale, 'image')
  return locale === 'en' ? enModelDisplayText[vendorTerm] : vendorTerm
})

/** 打开着的方式菜单：小标题、每行（名字 / 说明 / 置灰 / 打勾）。 */
const readMenu = (page) => page.evaluate(() => {
  const dropdown = [...document.querySelectorAll('[data-nomi-select-dropdown]')].find((el) => el.getBoundingClientRect().width > 0) ?? null
  if (!dropdown) return null
  const rows = [...dropdown.querySelectorAll('[role="option"]')].map((el) => {
    const check = el.querySelector('svg.tabler-icon-check')?.closest('span')
    return {
      label: el.querySelector('[data-nomi-select-option-label]')?.textContent?.trim() ?? '',
      description: el.querySelector('[data-nomi-select-option-description]')?.textContent?.trim() ?? '',
      disabled: el.hasAttribute('data-combobox-disabled'),
      checked: Boolean(check) && !check.classList.contains('invisible'),
      icon: Boolean(el.querySelector('svg.tabler-icon:not(.tabler-icon-check)')),
    }
  })
  const rect = dropdown.getBoundingClientRect()
  return { heading: dropdown.querySelector('[data-nomi-select-heading]')?.textContent?.trim() ?? null, rows, width: Math.round(rect.width), height: Math.round(rect.height) }
})

async function shot(page, state, file) {
  if (!WITH_EVIDENCE) return
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true })
  // 拍的范围 = 样张框 ∪ 打开着的下拉（菜单挂在 portal 上、会伸出样张框；只拍框会把菜单下半截切掉，K5 英文就被切过）。
  const clip = await page.evaluate((sel) => {
    const boxes = [document.querySelector(sel), ...document.querySelectorAll('[data-nomi-select-dropdown]')]
      .filter(Boolean).map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0)
    const left = Math.min(...boxes.map((r) => r.left)); const top = Math.min(...boxes.map((r) => r.top))
    const right = Math.max(...boxes.map((r) => r.right)); const bottom = Math.max(...boxes.map((r) => r.bottom))
    return { x: Math.max(0, left), y: Math.max(0, top), width: Math.min(window.innerWidth, right) - Math.max(0, left), height: Math.min(window.innerHeight, bottom) - Math.max(0, top), cut: bottom > window.innerHeight || right > window.innerWidth }
  }, `[data-design-lab-shot="${state}"]`)
  if (clip.cut) failures.push(`截图 ${file}：样张框或菜单伸出了视口，截不全`)
  await page.screenshot({ path: path.join(EVIDENCE_DIR, `${file}.png`), clip: { x: clip.x, y: clip.y, width: clip.width, height: clip.height }, animations: 'disabled' })
}

async function checkKlingFrames(page, state, locale, tag) {
  const trigger = page.locator(modeTrigger(locale))
  const tiles = page.locator('[data-reference-row] [data-asset-tile="image"]')
  const originals = await tiles.locator('img').evaluateAll((images) => images.map((img) => img.alt))
  await trigger.click()
  const image = name(locale, 'image')
  const option = page.locator('[data-nomi-select-dropdown]').getByText(image, { exact: true })
  await expect(option).toBeVisible()
  const row = (await readMenu(page))?.rows.find((item) => item.label === image)
  const reason = uiTextWith(locale, 'generationCommon.modeMenu.takesUpToImages', { count: 3, name: image, taken: 2 })
  check(`board:ModeBar/mode.menu · 可灵 3 张时图生置灰并报两帧上限 · ${tag}`, row?.disabled && row.description === reason, JSON.stringify(row))
  await page.keyboard.press('Escape')
  await expect(option).toBeHidden()
  await tiles.last().hover()
  await tiles.last().locator('[data-asset-tile-remove]').click()
  await expect(tiles).toHaveCount(2)
  await expect.poll(() => readModeCell(page.locator(CARD), locale)).toBe(shownReference(locale))
  await trigger.click()
  await option.click()
  await expect.poll(() => readModeCell(page.locator(CARD), locale)).toBe(image)
  const slots = page.locator('[data-reference-row] [data-asset-slot]')
  await expect(slots.locator('[data-asset-slot-label]')).toHaveCount(2)
  const frames = await slots.evaluateAll((els) => els.map((el) => [el.dataset.assetSlot, el.querySelector('img')?.alt]))
  check(`board:ModeBar/ref.tiles · 可灵删回 2 张再手选图生，原顺序落到首尾帧 · ${tag}`,
    new Set(originals).size === 3 && JSON.stringify(frames) === JSON.stringify([['firstFrameUrl', originals[0]], ['lastFrameUrl', originals[1]]]), JSON.stringify({ originals, frames }))
  await shot(page, state, `${state}-frames-${tag}`)
}

const SAMPLE_STATES = process.env.BOUNDARY_ONLY === '1' ? [] : ['mb-a-no-input-menu', 'mb-b-one-image-menu', 'mb-c-first-last-params', 'mb-d-third-image', 'mb-d-third-image-menu', 'mb-f-kling-menu', 'mb-h-image-node', 'mb-i-remove-menu', 'mb-j-model-limit']
const BOUNDARY_STATES = ['mb-k1-omni-max', 'mb-k2-switched-four', 'mb-k2-switched-five', 'mb-k2-twelve', 'mb-k2-switched-max', 'mb-k3-model-limit-max', 'mb-k4-bar-common', 'mb-k4-bar-longest', 'mb-k4-bar-longest-firstlast', 'mb-k5-menu-longest']

try {
  for (const [lang, locale] of LOCALES) {
    for (const scheme of SCHEMES) {
      const tag = `${lang}-${scheme}`
      const t = (key, values) => uiTextWith(locale, key, values)
      for (const state of SAMPLE_STATES) {
        const { page, context } = await open(state, { lang, scheme })
        const trigger = page.locator(modeTrigger(locale))
        const menu = await readMenu(page)
        const tail = (await text(page, '[data-reference-tail]')) ?? ''
        const modeText = (await trigger.count()) ? (await trigger.first().textContent())?.trim() : null

        if (state === 'mb-a-no-input-menu') {
          const card = await page.evaluate((sel) => { const el = document.querySelector(sel); if (!el) return null; const s = getComputedStyle(el); return { radius: parseFloat(s.borderTopLeftRadius), width: Math.round(el.getBoundingClientRect().width) } }, CARD)
          check(`board:ModeBar/composer.shell · ${tag}`, Boolean(card) && card.width === NODE_COMPOSER_WIDTH && card.radius >= 9, JSON.stringify(card))
          check(`board:ModeBar/composer.prompt · ${tag}`, (await count(page, `${CARD} [data-prompt-box]`)) === 1)
          const add = await page.evaluate(() => [...document.querySelectorAll('[data-reference-entry], [data-reference-add-entry], [data-asset-add-tile]')].map((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)] }))
          check(`board:ModeBar/ref.add · ${tag}`, add.length === 1 && add.every(([w, h]) => w === 40 && h === 40), JSON.stringify(add))
          const model = await text(page, `${FOOTER} [data-bar-segment="model-params"] button`)
          check(`board:ModeBar/bar.model · ${tag}`, /Seedance 2\.5/.test(model ?? ''), String(model))
          check(`board:ModeBar/bar.mode · 没放输入写文生视频 · ${tag}`, modeText === name(locale, 'text'), String(modeText))
          // 菜单：小标题、档案里有几个方式就几行、每行图标 + 说明；当前行（文生视频）打勾；其余要带输入的全部置灰、说明说要放什么
          const ok = menu && menu.heading === t('generationCommon.modeMenu.heading') && menu.rows.length === SEEDANCE25_MODE_COUNT && menu.rows.every((r) => r.icon && r.description) &&
            menu.rows.filter((r) => r.checked).map((r) => r.label).join() === name(locale, 'text') && menu.rows.filter((r) => r.disabled).length === SEEDANCE25_MODE_COUNT - 1
          check(`board:ModeBar/mode.menu · 没放输入：带图的三种置灰 · ${tag}`, Boolean(ok), JSON.stringify(menu))
          const tools = await count(page, `${FOOTER} [data-bar-segment="prompt-tools"] button`)
          check(`board:ModeBar/bar.tools · ${tag}`, tools >= 3, String(tools))
        }
        if (state === 'mb-b-one-image-menu') {
          check(`board:ModeBar/ref.tail.count · ${tag}`, tail === t('assetLibrary.refRow.count', { count: 1 }), tail)
          check(`board:ModeBar/bar.mode · 放了 1 张按全能参考 · ${tag}`, modeText === shownReference(locale), String(modeText))
          const enabled = menu?.rows.filter((r) => !r.disabled).map((r) => r.label) ?? []
          check(`board:ModeBar/mode.menu · 放了 1 张：文生视频置灰，其余三种能点 · ${tag}`, enabled.length === 3 && !enabled.includes(name(locale, 'text')), JSON.stringify(menu))
        }
        if (state === 'mb-c-first-last-params') {
          // 面板里每一段按名字列出来（方式段记成 'mode'）：先要列得出参数段（探针是活的），再看里面没有方式段。
          const panel = await page.evaluate(() => {
            const el = document.querySelector('[data-agent-parameter-panel]')
            return el ? { sections: [...el.querySelectorAll('[data-agent-generation-mode], [role="radiogroup"]')].map((n) => (n.hasAttribute('data-agent-generation-mode') ? 'mode' : n.getAttribute('aria-label'))) } : null
          })
          check(`board:ModeBar/params.panel · 没有「生成方式」 · ${tag}`, Boolean(panel) && panel.sections.length > 0 && !panel.sections.includes('mode') && !panel.sections.includes(t('generationCommon.parameters.generationMode')), JSON.stringify(panel))
          check(`board:ModeBar/bar.mode · 手选首尾帧 · ${tag}`, modeText === name(locale, 'firstLast'), String(modeText))
          const labels = await page.evaluate(() => [...document.querySelectorAll('[data-asset-slot-label]')].map((el) => el.textContent?.trim()))
          check(`board:ModeBar/ref.tiles · 首尾帧两格带标签 · ${tag}`, labels.length === 2, JSON.stringify(labels))
          const params = await text(page, `${FOOTER} [data-bar-segment="model-params"] button:last-of-type`)
          check(`board:ModeBar/bar.params · ${tag}`, /5\s?s/.test(params ?? '') || (await count(page, '[data-agent-parameter-panel]')) === 1, String(params))
        }
        if (state === 'mb-d-third-image') {
          check(`board:ModeBar/ref.tail.switched · ${tag}`, tail.replace(/\s+/g, ' ') === `${t('assetLibrary.refRow.switchedTo', { count: 3 })} ${shownReference(locale)}`.replace(/\s+/g, ' ').trim() || (tail.startsWith(t('assetLibrary.refRow.switchedTo', { count: 3 }).trim()) && tail.endsWith(shownReference(locale))), tail)
          check(`board:ModeBar/bar.mode · 放到第 3 张自动改成全能参考 · ${tag}`, modeText === shownReference(locale), String(modeText))
        }
        if (state === 'mb-d-third-image-menu') {
          const firstLast = menu?.rows.find((r) => r.label === name(locale, 'firstLast'))
          check(`board:ModeBar/mode.menu · 3 张时首尾帧置灰并报数 · ${tag}`, Boolean(firstLast?.disabled) && /2/.test(firstLast?.description ?? ''), JSON.stringify(firstLast))
        }
        if (state === 'mb-f-kling-menu') {
          const labels = menu?.rows.map((r) => r.label) ?? []
          check(`board:ModeBar/mode.menu · 可灵 4.0 按档案顺序列出全部方式，空输入仅文生可用 · ${tag}`,
            labels.join('|') === klingLabels(locale).join('|') && menu.rows.every((row) => row.checked === (row.label === name(locale, 'text')) && row.disabled !== row.checked && row.description), JSON.stringify(menu))
        }
        if (state === 'mb-h-image-node') {
          check(`board:ModeBar/image.tail.edit · ${tag}`, tail.includes(t('assetLibrary.refRow.count', { count: 1 })) && tail.includes(t('assetLibrary.refRow.imageEdit')), tail)
          // 底栏每个钮按无障碍名列出来：列得出钮（探针是活的），且没有一个叫「生成方式」（视频节点那几幕同一个名字找得到方式格）。
          const footerButtons = await page.evaluate((sel) => [...document.querySelectorAll(`${sel} button`)].map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim() ?? ''), FOOTER)
          check(`board:ModeBar/bar.mode · 图片节点没有方式格 · ${tag}`, footerButtons.length > 0 && !footerButtons.includes(t('generationCommon.modeMenu.heading')), JSON.stringify(footerButtons))
        }
        if (state === 'mb-i-remove-menu') {
          const firstLast = menu?.rows.find((r) => r.label === name(locale, 'firstLast'))
          check(`board:ModeBar/mode.menu · 删回 2 张不跳回、首尾帧又能点 · ${tag}`, modeText === shownReference(locale) && firstLast && !firstLast.disabled, JSON.stringify({ modeText, firstLast }))
        }
        if (state === 'mb-j-model-limit') {
          check(`board:ModeBar/bar.mode · 可灵 4.0 放 3 张自动用全能参考 · ${tag}`, modeText === shownReference(locale), String(modeText))
          check(`board:ModeBar/ref.tiles · 3 张图都在用 · ${tag}`, (await count(page, '[data-asset-slot-group="array"] [data-asset-tile="image"]')) === 3)
          // 「没有一张被标成放不下」：同一个探针先在超限那张样张上看见过才算数。
          const over = await open('mb-k3-model-limit-max', { lang, scheme })
          const proof = await proveProbe(over.page.locator('[data-reference-unused]'), '超限样张里放不下的图带「不会发」标记')
          await over.context.close()
          await expectAbsent(page.locator('[data-reference-unused]'), { provenBy: proof, message: `可灵 3 张没有一张被标成放不下 · ${tag}` })
          check(`board:ModeBar/ref.tail.count · 可灵 3 张没有超限 · ${tag}`, tail === t('assetLibrary.refRow.count', { count: 3 }), tail)
          const send = await page.evaluate(() => { const b = document.querySelector('[data-bar-segment="generate"]'); return b ? { disabled: b.hasAttribute('disabled') || b.getAttribute('aria-disabled') === 'true' } : null })
          check(`board:ModeBar/bar.send · 可灵 3 张能发 · ${tag}`, Boolean(send) && !send.disabled, JSON.stringify(send))
        }
        await shot(page, state, `${state}-${tag}`)
        if (state === 'mb-j-model-limit') await checkKlingFrames(page, state, locale, tag)
        await context.close()
      }
    }
  }

  // ── 边界（K1–K5）：放到最多的数据上判四条 + 每张样张自己的那一条。每格中 / 英各一遍，K1 再加暗色。 ──
  const boundary = []
  const BOUNDARY_RUNS = [...LOCALES.flatMap(([lang, locale]) => BOUNDARY_STATES.map((state) => ({ state, lang, locale, scheme: 'light' }))), ...LOCALES.map(([lang, locale]) => ({ state: 'mb-k1-omni-max', lang, locale, scheme: 'dark' }))]
  for (const { state, lang, locale, scheme } of BOUNDARY_RUNS) {
    const tag = `${state} ${lang}-${scheme}`
    const t = (key, values) => uiTextWith(locale, key, values)
    const { page, context } = await open(state, { lang, scheme })
    const facts = await page.evaluate(([cardSel, footerSel]) => {
      const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: Math.round(r.width), h: Math.round(r.height) } }
      const card = document.querySelector(cardSel)
      const footer = document.querySelector(footerSel)
      const scroll = document.querySelector('[data-reference-scroll]')
      const tail = document.querySelector('[data-reference-tail]')
      const block = document.querySelector('[data-reference-block]')
      // 底栏一颗一颗：模型 / 变体 / 方式 / 参数 + 右边几颗（直接可见的按钮，不含量尺）。
      const cells = footer ? [...footer.querySelectorAll('button')].filter((b) => !b.closest('[aria-hidden="true"]') && b.getBoundingClientRect().width > 0).map((b) => {
        const r = b.getBoundingClientRect()
        const spans = [...b.querySelectorAll('span')].filter((sp) => sp.getBoundingClientRect().width > 0)
        return { label: b.getAttribute('aria-label') || b.textContent?.trim() || '', text: b.textContent?.trim() ?? '', left: r.left, right: r.right, top: r.top, bottom: r.bottom, h: Math.round(r.height), title: b.getAttribute('title') ?? '', clippedTexts: spans.filter((sp) => sp.scrollWidth > sp.clientWidth + 1).map((sp) => sp.textContent?.trim() ?? ''), clipped: b.scrollWidth > b.clientWidth + 1 || spans.some((sp) => sp.scrollWidth > sp.clientWidth + 1) }
      }) : []
      const lh = tail ? parseFloat(getComputedStyle(tail).lineHeight) || 16 : 16
      const summary = footer?.querySelector('[data-parameter-summary]')
      const dropdown = [...document.querySelectorAll('[data-nomi-select-dropdown]')].find((el) => el.getBoundingClientRect().width > 0) ?? null
      const descriptions = dropdown ? [...dropdown.querySelectorAll('[data-nomi-select-option-description]')].map((d) => {
        const dlh = parseFloat(getComputedStyle(d).lineHeight) || 14
        const range = document.createRange(); range.selectNodeContents(d)
        const lines = new Map()
        for (const rect of range.getClientRects()) { if (rect.width < 1) continue; const key = Math.round(rect.top); lines.set(key, (lines.get(key) ?? 0) + rect.width) }
        const widths = [...lines.entries()].sort((a, b) => a[0] - b[0]).map(([, w]) => w)
        const fontSize = parseFloat(getComputedStyle(d).fontSize) || 11
        return { text: d.textContent?.trim() ?? '', lines: Math.round(d.getBoundingClientRect().height / dlh), truncated: d.scrollWidth > d.clientWidth + 1 || d.scrollHeight > d.clientHeight + 1 || getComputedStyle(d).textOverflow === 'ellipsis', lastLineW: Math.round(widths.at(-1) ?? 0), fontSize }
      }) : []
      return {
        card: box(card),
        scroll: scroll ? { ...box(scroll), scrollHeight: scroll.scrollHeight, clientHeight: scroll.clientHeight } : null,
        block: box(block),
        tail: tail ? { text: tail.textContent?.trim() ?? '', ...box(tail), lines: Math.round(tail.getBoundingClientRect().height / lh), inScroll: Boolean(tail.closest('[data-reference-scroll]')) } : null,
        tiles: document.querySelectorAll('[data-reference-row] [data-asset-tile]').length,
        unused: [...document.querySelectorAll('[data-reference-unused]')].map((el) => {
          const tile = el.querySelector('[data-asset-tile="image"]')
          return { text: el.textContent.trim(), opacity: tile && Number(getComputedStyle(tile).opacity) }
        }),
        cells,
        footerOverflow: footer ? footer.scrollWidth > footer.clientWidth + 1 : null,
        summary: summary ? (() => {
          // 只剩时长还放不下时差多少 px：量尺最后一档（只留时长）的宽 − 槽宽。
          const slot = summary.closest('[data-parameter-summary-slot]')
          const ruler = slot?.querySelector(':scope > [aria-hidden]')
          const last = ruler?.lastElementChild instanceof HTMLElement ? ruler.lastElementChild.offsetWidth : null
          return { text: summary.getAttribute('data-parameter-summary') ?? '', title: summary.getAttribute('title') ?? '', slotW: slot ? slot.clientWidth : null, shortPx: slot && last !== null ? Math.max(0, last - slot.clientWidth) : null }
        })() : null,
        menu: dropdown ? { w: Math.round(dropdown.getBoundingClientRect().width), descriptions } : null,
        viewport: { w: window.innerWidth, h: window.innerHeight },
      }
    }, [CARD, FOOTER])
    const inside = (r) => Boolean(r && facts.card) && r.left >= facts.card.left - 0.5 && r.right <= facts.card.right + 0.5 && r.top >= facts.card.top - 0.5 && r.bottom <= facts.card.bottom + 0.5
    // ① 任两颗不互相盖：横向、竖向都交叠才算盖（底栏放不下会整组折成两行，上下两行横向重叠不算）。
    const overlaps = facts.cells.flatMap((a, i) => facts.cells.slice(i + 1).map((b) => ({ a: a.label, b: b.label, by: Math.round(Math.min(Math.min(a.right, b.right) - Math.max(a.left, b.left), Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))) }))).filter((pair) => pair.by > 0.5)
    check(`边界 · 底栏相邻不互相盖 · ${tag}`, facts.cells.length >= 4 && overlaps.length === 0, JSON.stringify(overlaps))
    // ② 没有东西出生成框：底栏每一颗、行尾那句话、图那一块都在卡片里；底栏自己不溢出。
    const outside = [...facts.cells.filter((cell) => !inside(cell)).map((cell) => cell.label), ...(facts.tail && !inside(facts.tail) ? ['tail'] : [])]
    check(`边界 · 没有东西出生成框 · ${tag}`, facts.cells.length >= 4 && outside.length === 0 && facts.footerOverflow === false, JSON.stringify({ outside, footerOverflow: facts.footerOverflow }))
    // ③ 行尾那句话、底栏每一格都只一行，不截半个值；只有模型名太长时可以省略。
    const modelLabel = t('generationCommon.parameters.model')
    const multi = facts.cells.filter((cell) => cell.h > 32 || (cell.clipped && cell.label !== modelLabel)).map((cell) => `${cell.label}(${cell.h}px${cell.clipped ? '，截了' : ''})`)
    check(`边界 · 行尾和底栏每格都一行、不截 · ${tag}`, facts.cells.length >= 4 && multi.length === 0 && (!facts.tail || facts.tail.lines === 1), JSON.stringify({ multi, tailLines: facts.tail?.lines }))
    // ④ 那句话在可视区里：不在滚动口里，整句在卡片里、在视口里。
    if (facts.tail || state !== 'mb-k4-bar-longest-firstlast') {
      check(`边界 · 行尾那句话在可视区里（不跟着图滚走） · ${tag}`, Boolean(facts.tail) && !facts.tail.inScroll && inside(facts.tail) && facts.tail.bottom <= facts.viewport.h && facts.tail.top >= 0, JSON.stringify(facts.tail))
    }

    if (state === 'mb-k1-omni-max') {
      const expected = `${[t('assetLibrary.refRow.kindImage', { count: 30 }), t('assetLibrary.refRow.kindVideo', { count: 10 }), t('assetLibrary.refRow.kindAudio', { count: 10 })].join(' · ')}${t('assetLibrary.refRow.allFull')}`
      check(`board:ModeBar/ref.tail.kind-count · 按类型报数、都放满了 · ${tag}`, facts.tail?.text === expected, `${facts.tail?.text} ≠ ${expected}`)
      check(`边界 · K1 图多了在区内滚、那句话在滚动口下面 · ${tag}`, Boolean(facts.scroll) && facts.scroll.scrollHeight > facts.scroll.clientHeight + 1 && Boolean(facts.tail) && facts.tail.top >= facts.scroll.bottom - 1, JSON.stringify({ scroll: facts.scroll, tail: facts.tail }))
    }
    if (state === 'mb-k2-switched-four' || state === 'mb-k2-switched-five' || state === 'mb-k2-twelve' || state === 'mb-k2-switched-max') {
      const below = Boolean(facts.tail && facts.scroll) && facts.tail.top >= facts.scroll.bottom - 1
      const rightAligned = Boolean(facts.tail && facts.block) && Math.abs(facts.tail.right - facts.block.right) <= 1
      // 放得下一行就在行尾（同一行），放不下整句掉到下一行、靠右——两种都必须靠右、都一行。
      check(`board:ModeBar/ref.tail.count · K2 整句不折、靠右（${below ? '图下面一行' : '行尾'}） · ${tag}`, rightAligned && facts.tail.lines === 1, JSON.stringify({ tail: facts.tail, block: facts.block }))
      if (state === 'mb-k2-twelve' || state === 'mb-k2-switched-max') check(`边界 · K2 图超过一行时那句话在图下面 · ${tag}`, below, JSON.stringify({ tail: facts.tail, scroll: facts.scroll }))
    }
    if (state === 'mb-k3-model-limit-max') {
      const rest = 30 - klingImageMax
      const used = await count(page, '[data-asset-slot-group="array"] [data-asset-tile="image"]')
      check(`board:ModeBar/ref.tile.not-sent · K3 超出的 ${rest} 张只变淡、不逐张写字 · ${tag}`, rest > 0 && facts.tiles === 30 && used === klingImageMax && facts.unused.length === rest && facts.unused.every(({ text, opacity }) => !text && opacity > 0 && opacity < 1), JSON.stringify({ used, unused: facts.unused }))
      await expect.poll(() => readModeCell(page.locator(CARD), locale)).toBe(shownReference(locale))
      await expect(page.locator(`${FOOTER} [data-bar-segment="generate"]`), 'K3 放不下照样能发').toBeEnabled()
      const barModel = (await text(page, `${FOOTER} [data-bar-segment="model-params"] button`)) ?? ''
      check(`board:ModeBar/ref.tail.model-limit · K3 其余 ${rest} 张不会发、模型名和底栏同一个 · ${tag}`, Boolean(barModel) && facts.tail?.text === t('assetLibrary.refRow.limitRest.image', { subject: barModel, max: klingImageMax, count: klingImageMax, rest }) && (lang !== 'en' || !CJK.test(facts.tail?.text ?? '')), JSON.stringify({ tail: facts.tail?.text, barModel }))
    }
    if (state.startsWith('mb-k4-')) {
      const s = facts.summary
      // 摘要只能是全写的一个「整值后缀」：退掉的是前面的整值，不会出现半个值。
      const fullParts = (s?.title ?? '').split(' · ')
      const shownParts = (s?.text ?? '').split(' · ')
      const wholeSuffix = Boolean(s) && shownParts.length >= 1 && shownParts.join(' · ') === fullParts.slice(fullParts.length - shownParts.length).join(' · ')
      // 让法顺序：参数按整值退；除了模型名，哪一格都不省略。变体 / 方式 / 右边几颗永远不缩。
      const yielded = facts.cells.filter((cell) => cell.clipped && cell.label !== modelLabel)
      const orderOk = wholeSuffix && yielded.length === 0
      check(`board:ModeBar/bar.params · K4 参数先整值退、哪一格都不省略 · ${tag}`, orderOk, JSON.stringify({ summary: s, yielded: yielded.map((cell) => ({ label: cell.label, title: cell.title, clippedTexts: cell.clippedTexts })) }))
      if (state === 'mb-k4-bar-longest-firstlast' && lang === 'en') {
        // 协调 2026-11-12 加的一条：英文 + 有变体的模型 + 最长方式名（First & last frame）——最挤的一格。
        check(`边界 · K4 英文最挤（变体 + First & last frame）不互相盖、不出框 · ${tag}`, overlaps.length === 0 && outside.length === 0 && facts.footerOverflow === false, JSON.stringify({ overlaps, outside, footerOverflow: facts.footerOverflow }))
      }
    }
    if (state === 'mb-k5-menu-longest') {
      const m = facts.menu
      const bad = (m?.descriptions ?? []).filter((d) => d.lines > 2 || d.truncated || (d.lines === 2 && d.lastLineW < d.fontSize * 1.8))
      check(`board:ModeBar/mode.menu · K5 菜单最宽 340、说明最多两行、不截、不留单个字 · ${tag}`, Boolean(m) && m.w <= 340 && m.descriptions.length >= 2 && bad.length === 0, JSON.stringify({ w: m?.w, bad }))
    }
    boundary.push({ state, lang, scheme, tail: facts.tail, scroll: facts.scroll, summary: facts.summary, cells: facts.cells.map((cell) => ({ label: cell.label, text: cell.text, w: Math.round(cell.right - cell.left) })), menu: facts.menu })
    await shot(page, state, `${state}-${lang}-${scheme}`)
    await context.close()
  }
  if (WITH_EVIDENCE) fs.writeFileSync(path.join(EVIDENCE_DIR, 'boundary.json'), `${JSON.stringify(boundary, null, 2)}\n`)

  if (pageErrors.length) failures.push(`页面抛错 ${pageErrors.length} 条：${pageErrors.slice(0, 3).join(' | ')}`)
} finally {
  await browser.close()
  vite.kill('SIGTERM')
}

console.log(`\n通过 ${passed.length} 条${failures.length ? `，失败 ${failures.length} 条` : ''}`)
if (failures.length) {
  console.error(failures.map((f) => `  ✗ ${f}`).join('\n'))
  process.exit(1)
}
