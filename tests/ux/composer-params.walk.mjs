// 参数面板 / 底栏「高级设置」/ 名字旁说明走查（2026-11-14 拍板图 ComposerParams 第二排，清单
// docs/design/boards/2026-11-14-composer-params/ComposerParams.board.json）。
//
// 一格 = 实验室里现役 `BaseGenerationNode` + `NodeGenerationComposer`（states/05-composer-params.tsx），
// 对每个拍板元素量一条用户看得见的事实，断言名 `board:ComposerParams/<元素 id>` 与清单一一对应。
// 每格中文明色 + 英文暗色各截一张，截图保存在 walkEvidenceDir 返回的目录。
//
// 后面三段：
//   ② 最小窗口 700×720：方式菜单（Seedance 2.5 六行带说明）整个露出或在菜单里滚、不出窗口；Eleven v3 参数面板不出窗口。
//   ③ 分镜行 / 参考卡：底栏和画布是同一只组件（同一个底栏、同一颗生成钮）。
//   ④ 全目录矩阵：全部档案 × 方式 × 中英文，参数取最长值，数「三个值都在 / 只剩时长 / 模型名省略 / 出问题」。
//
// 用法：node tests/ux/composer-params.walk.mjs   （EVIDENCE=0 只跑断言不截图；MATRIX=0 跳过矩阵）
import { stationTimeout } from './_station-budget.mjs'
import { expect, expectAbsent, proveProbe } from './_assert.mjs'
import { matchesExplicitAspect, NODE_COMPOSER_WIDTH, readSummaryFit } from './_composerWidth.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import { startWalkLabServer } from './design-lab/walkScreen.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'

const ROLE = 'walk-composer-params'
const SCREEN = 'node-composer-bar'
const EVIDENCE_DIR = walkEvidenceDir()
const WITH_EVIDENCE = process.env.EVIDENCE !== '0'
const WITH_MATRIX = process.env.MATRIX !== '0'
const RUNS = [{ lang: 'zh', locale: 'zh-CN', scheme: 'light' }, { lang: 'en', locale: 'en', scheme: 'dark' }]

const failures = []
const passed = []
function check(name, ok, detail) {
  if (ok) { passed.push(name); console.log(`  ✓ ${name}`) } else { failures.push(`${name}${detail ? ` — ${detail}` : ''}`); console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`) }
}

// 各格独立加载同一份实验室产物，矩阵与 B3 共用打包和端口归属检查。
const { vite, base: BASE } = await startWalkLabServer(ROLE, { bundle: true, timeoutMs: 90_000 })
const browser = await chromium.launch({ headless: true })
const pageErrors = []

async function open(state, { lang = 'zh', scheme = 'light', screen = SCREEN, viewport = { width: 1440, height: 1000 } } = {}) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2 })
  const page = await context.newPage()
  page.on('pageerror', (error) => pageErrors.push(`${state}: ${String(error).slice(0, 200)}`))
  const extra = `${lang === 'en' ? '&lang=en' : ''}${scheme === 'dark' ? '&scheme=dark' : ''}`
  await page.goto(`${BASE}/design-lab.html?screen=${screen}&frame=1&state=${state}${extra}`, { timeout: stationTimeout({ operations: 12 }) })
  await page.waitForFunction(() => window.__designLabReady === true, null, { timeout: stationTimeout({ operations: 6 }) })
  return { page, context }
}

const CARD = '.generation-canvas-v2-node__composer-card'
const FOOTER = `${CARD} [data-node-composer-footer]`
const PANEL = '[data-agent-parameter-panel]'

async function shot(page, file, { full = false } = {}) {
  if (!WITH_EVIDENCE) return
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true })
  if (full) { await page.screenshot({ path: path.join(EVIDENCE_DIR, `${file}.png`), animations: 'disabled' }); return }
  // 拍的范围 = 样张框 ∪ 参数面板 ∪ 打开着的下拉 ∪ 说明浮层（都可能伸出样张框）。
  const clip = await page.evaluate(() => {
    const boxes = [document.querySelector('[data-design-lab-shot]'), document.querySelector('[data-agent-parameter-panel]'), ...document.querySelectorAll('[data-nomi-select-dropdown]')]
      .filter(Boolean).map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0)
    const left = Math.max(0, Math.min(...boxes.map((r) => r.left))); const top = Math.max(0, Math.min(...boxes.map((r) => r.top)))
    const right = Math.min(window.innerWidth, Math.max(...boxes.map((r) => r.right))); const bottom = Math.min(window.innerHeight, Math.max(...boxes.map((r) => r.bottom)))
    return { x: left, y: top, width: right - left, height: bottom - top }
  })
  await page.screenshot({ path: path.join(EVIDENCE_DIR, `${file}.png`), clip, animations: 'disabled' })
}

/** 底栏、参数面板、高级设置的可见事实（一次读完）。 */
const readFacts = (page) => page.evaluate(([cardSel, footerSel, panelSel]) => {
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: Math.round(r.width), h: Math.round(r.height) } }
  const card = document.querySelector(cardSel)
  const footer = document.querySelector(footerSel)
  const panel = document.querySelector(panelSel)
  const scroller = panel?.firstElementChild ?? null
  const advanced = document.querySelector('[data-advanced-settings]')
  const toggle = document.querySelector('[data-advanced-settings-toggle]')
  const summary = footer?.querySelector('[data-parameter-summary]')
  const modelButton = footer?.querySelector('[data-bar-segment="model-params"] button')
  const voice = footer?.querySelector('[data-voice-picker] button')
  const voiceRect = box(voice)
  const modelRect = box(modelButton)
  const panelRows = scroller ? [...scroller.children].filter((el) => !el.hasAttribute('data-agent-generation-mode') && !el.hasAttribute('data-parameter-panel-footer')) : []
  return {
    card: box(card),
    cardWidth: card ? Math.round(card.getBoundingClientRect().width) : null,
    prompt: document.querySelectorAll(`${cardSel} [data-prompt-box]`).length,
    refEntries: document.querySelectorAll(`${cardSel} [data-reference-entry], ${cardSel} [data-reference-add-entry], ${cardSel} [data-asset-add-tile]`).length,
    model: modelButton?.textContent?.trim() ?? null,
    voice: voice ? { key: voice.closest('[data-voice-picker]').getAttribute('data-voice-picker'), nearModel: Boolean(voiceRect && modelRect)
      && voiceRect.left >= modelRect.right && voiceRect.left - modelRect.right <= 8 && Math.abs(voiceRect.top - modelRect.top) <= 1 } : null,
    footer: box(footer),
    footerOverflow: footer ? footer.scrollWidth > footer.clientWidth + 1 : null,
    tools: [...(footer?.querySelectorAll('[data-bar-segment="prompt-tools"] button:not([data-advanced-settings-toggle])') ?? [])]
      .map(button => button.getAttribute('data-prompt-tool')),
    send: footer?.querySelectorAll('[data-bar-segment="generate"]').length ?? 0,
    summary: summary ? { text: summary.textContent.trim(), title: summary.getAttribute('title') ?? '' } : null,
    toggle: toggle ? { label: toggle.getAttribute('aria-label') ?? '', changed: toggle.getAttribute('data-advanced-settings-changed') === 'true', inFooter: Boolean(toggle.closest('[data-node-composer-footer]')) } : null,
    advanced: advanced ? { ...box(advanced), rows: [...advanced.querySelectorAll('[data-advanced-setting]')].map((el) => el.getAttribute('data-advanced-setting')), marks: [...advanced.querySelectorAll('[data-parameter-help]')].map((el) => el.getAttribute('aria-label') ?? '') } : null,
    panel: panel ? { ...box(panel), rows: panelRows.length, keys: [...panel.querySelectorAll('[data-agent-parameter-control]')].map((el) => el.getAttribute('data-agent-parameter-control')), scrolls: scroller ? scroller.scrollHeight > scroller.clientHeight + 1 : null, switches: [...panel.querySelectorAll('[role="switch"]')].map(el => el.getAttribute('aria-label')), overflow: [...panel.querySelectorAll('[role="radio"], [data-parameter-range-header]')].some(el => el.scrollWidth > el.clientWidth + 1), text: panel.textContent ?? '' } : null,
    capped: [...document.querySelectorAll('[data-option-group-capped]')].map((el) => ({ h: Math.round(el.clientHeight), sh: el.scrollHeight, row: Math.round(el.querySelector('button, [role="radio"]')?.getBoundingClientRect().height ?? 0) })),
    viewport: { w: window.innerWidth, h: window.innerHeight },
  }
}, [CARD, FOOTER, PANEL])

const SAMPLES = ['cp-t-panel-flat', 'cp-t2-advanced-open', 'cp-t3-advanced-changed', 'cp-t8-both-open', 'cp-u-image-model', 'cp-u2-max-main', 'cp-u3-single-advanced', 'cp-l-options-56', 'cp-q-longest-label', 'cp-solo-panel']
const ADVANCED_KEYS = new Set(['seed', 'watermark', 'output_format', 'nsfw_check', 'return_last_frame'])
const report = { samples: [], narrow: [], storyboard: [], matrix: null }

try {
  // ── ① 拍板格 ──
  for (const { lang, locale, scheme } of RUNS) {
    const tag = `${lang}-${scheme}`
    const t = (key, values) => uiTextWith(locale, key, values)
    const values = `720p · ${t('generationCommon.composerBarV1.seconds', { value: 5 })}`
    for (const state of SAMPLES) {
      const { page, context } = await open(state, { lang, scheme })
      const f = await readFacts(page)
      report.samples.push({ state, lang, scheme, summary: f.summary, panelRows: f.panel?.rows ?? null, panelKeys: f.panel?.keys, advanced: f.advanced?.rows ?? null, toggle: f.toggle, capped: f.capped })
      if (state === 'cp-t-panel-flat') {
        check(`board:ComposerParams/composer.shell · 生成框宽 ${NODE_COMPOSER_WIDTH} · ${tag}`, f.cardWidth === NODE_COMPOSER_WIDTH, String(f.cardWidth))
        check(`board:ComposerParams/composer.prompt · ${tag}`, f.prompt === 1)
        check(`board:ComposerParams/composer.refs · 只有「+」一颗 · ${tag}`, f.refEntries === 1, String(f.refEntries))
        check(`board:ComposerParams/bar.model · ${tag}`, /Seedance 2\.5/.test(f.model ?? ''), String(f.model))
        const modeText = (await page.evaluate((label) => document.querySelector(`[data-node-composer-footer] button[aria-label="${label}"]`)?.textContent?.trim() ?? null, t('generationCommon.modeMenu.heading')))
        check(`board:ComposerParams/bar.mode · 没放输入写文生视频 · ${tag}`, modeText === t('generationCommon.modeMenu.name.text'), String(modeText))
        const full = `${t('generationCommon.parameters.auto')} · ${values}`
        check(`board:ComposerParams/bar.params · 只省自动画幅，悬停仍有三项 · ${tag}`, f.summary?.text === values && f.summary.title === full, JSON.stringify(f.summary))
        check(`board:ComposerParams/bar.tools · 提示词三颗（效果 翻译 优化） · ${tag}`, f.tools.join() === 'effects,translate,optimize', JSON.stringify(f.tools))
        check(`board:ComposerParams/bar.send · ${tag}`, f.send === 1, String(f.send))
        check(`board:ComposerParams/bar.advanced · 底栏里、读屏名「高级设置」、没改动时不带点 · ${tag}`, Boolean(f.toggle) && f.toggle.inFooter && f.toggle.label === t('generationCommon.parameters.advanced') && !f.toggle.changed, JSON.stringify(f.toggle))
        check(`board:ComposerParams/params.panel · 全摊开（4 项、不滚、没有五类）· ${tag}`, Boolean(f.panel) && f.panel.rows === 4 && f.panel.scrolls === false && !(f.panel.keys ?? []).some((key) => ADVANCED_KEYS.has(key)), JSON.stringify(f.panel && { rows: f.panel.rows, keys: f.panel.keys, scrolls: f.panel.scrolls }))
        check(`边界 · 底栏不溢出 · ${state} ${tag}`, f.footerOverflow === false)
      }
      if (state === 'cp-t2-advanced-open') {
        const want = ['return_last_frame', 'seed', 'watermark', 'output_format', 'nsfw_check']
        check(`board:ComposerParams/advanced.section · 五项都在、在底栏下面 · ${tag}`, Boolean(f.advanced) && want.every((key) => f.advanced.rows.includes(key)) && f.advanced.rows.length === 5 && f.advanced.top >= f.footer.bottom - 1, JSON.stringify({ rows: f.advanced?.rows, top: f.advanced?.top, footerBottom: f.footer?.bottom }))
        const names = [t('generationCommon.parameters.help.markLabel', { name: '' })]
        check(`board:ComposerParams/help.mark · 三个 ⓘ、读屏名「…是什么」 · ${tag}`, (f.advanced?.marks ?? []).length === 3 && f.advanced.marks.every((label) => label.includes(names[0].trim()) || label.endsWith(lang === 'zh' ? '是什么' : 'what is it')), JSON.stringify(f.advanced?.marks))
        // 悬停第一个 ⓘ：说明出在名字下面（不是弹窗），话是那条说明。
        const mark = page.locator('[data-parameter-help]').first()
        await mark.hover()
        // Radix 在说明里另放一份给读屏的隐藏副本（role=tooltip），读字时去掉它，只读看得见的那份。
        const help = await page.waitForFunction(() => {
          const el = document.querySelector('[data-parameter-help-text]')
          if (!el || el.getBoundingClientRect().height <= 0) return null
          const copy = el.cloneNode(true)
          copy.querySelectorAll('[role="tooltip"]').forEach((hidden) => hidden.remove())
          return copy.textContent?.trim() ?? null
        }, null, { timeout: 4000 }).then((h) => h.jsonValue()).catch(() => null)
        const texts = ['seed', 'returnLastFrame', 'moderation'].map((key) => t(`generationCommon.parameters.help.${key}`))
        check(`board:ComposerParams/help.text · 悬停出说明 · ${tag}`, texts.includes(help ?? ''), String(help))
        await shot(page, `cp-t4-help-open-${lang}-${scheme}`)
        // 移开鼠标、等说明收起，再拍 T2 本格（不然 T2 的图里会带着 T4 的说明）。
        // 分几步移：Radix 离开按钮后要再收到一次「在说明框外」的移动才收起，一步跳过去只有一次移动事件（真鼠标是连续的）。
        await page.mouse.move(5, 5, { steps: 8 })
        await page.waitForFunction(() => !document.querySelector('[data-parameter-help-text]'), null, { timeout: stationTimeout({ operations: 1 }) }).then(() => true).catch(() => false)
          .then((closed) => check(`board:ComposerParams/help.text · 鼠标移开说明收起 · ${tag}`, closed))
      }
      if (state === 'cp-t3-advanced-changed') check(`board:ComposerParams/bar.advanced · 里面填过种子 → 图标带点 · ${tag}`, f.toggle?.changed === true, JSON.stringify(f.toggle))
      if (state === 'cp-t8-both-open') check(`边界 · T8 面板和高级设置同时开、都在视口里 · ${tag}`, Boolean(f.panel && f.advanced) && f.panel.bottom <= f.viewport.h && f.advanced.bottom <= f.viewport.h, JSON.stringify({ panel: f.panel && [f.panel.top, f.panel.bottom], advanced: f.advanced && [f.advanced.top, f.advanced.bottom] }))
      if (state === 'cp-u-image-model') check(`边界 · U 图片模型面板 3 项、高级 3 项 · ${tag}`, f.panel?.rows === 3 && f.advanced?.rows.length === 3, JSON.stringify({ panel: f.panel?.keys, advanced: f.advanced?.rows }))
      if (state === 'cp-u2-max-main') {
        const expectedKeys = ['language_code', 'stability', 'similarity_boost', 'style', 'speed']
        const speakerBoost = lang === 'en' ? 'Boost voice similarity' : '增强音色相似度'
        check(`board:ComposerParams/params.panel · U2 音色在型号旁、六项参数全摊开不滚 · ${tag}`, f.panel?.rows === 6
          && f.panel.scrolls === false && !f.panel.overflow && !f.toggle
          && [...f.panel.keys].sort().join() === expectedKeys.sort().join()
          && f.panel.switches.join() === speakerBoost && f.voice?.key === 'voice_id' && f.voice.nearModel,
          JSON.stringify({ panel: f.panel, voice: f.voice, toggle: f.toggle }))
      }
      if (state === 'cp-u3-single-advanced') check(`board:ComposerParams/advanced.section · U3 只有 1 项也进 · ${tag}`, f.advanced?.rows.length === 1, JSON.stringify(f.advanced?.rows))
      if (state === 'cp-l-options-56') {
        const capped = f.capped[0]
        check(`board:ComposerParams/params.option-group.capped · 56 个比例最多露 3 行、格内滚 · ${tag}`, Boolean(capped) && capped.sh > capped.h + 1 && capped.row > 0 && capped.h <= capped.row * 3 + 40, JSON.stringify(f.capped))
      }
      if (state === 'cp-q-longest-label') check(`边界 · Q 最长参数名不出面板 · ${tag}`, Boolean(f.panel) && f.panel.right <= f.viewport.w, JSON.stringify(f.panel && { w: f.panel.w }))
      if (state === 'cp-solo-panel') {
        const soloPanel = f.panel
        check(`board:ComposerParams/params.panel · 单项按内容定宽，完整摊开 · ${tag}`, Boolean(soloPanel)
          && soloPanel.rows === 1 && soloPanel.keys.join() === 'resolution' && soloPanel.w > 68 && soloPanel.w < 320 && !soloPanel.overflow
          && soloPanel.left >= 8 && soloPanel.right <= f.viewport.w - 8, JSON.stringify(soloPanel))
      }
      await shot(page, `${state}-${lang}-${scheme}`)
      if (state === 'cp-solo-panel') {
        const radios = page.locator(PANEL).getByRole('radio')
        const target = radios.nth(await radios.first().getAttribute('aria-checked') === 'true' ? 1 : 0)
        await target.click()
        await expect(target).toBeChecked()
        const changedPanel = (await readFacts(page)).panel
        check(`board:ComposerParams/params.panel · 单项可改且面板保持位置 · ${tag}`, Boolean(changedPanel)
          && changedPanel.left === f.panel?.left && changedPanel.top === f.panel?.top && changedPanel.w === f.panel?.w)
        await shot(page, `${state}-selected-${tag}`)
      }
      if (state === 'cp-t-panel-flat') {
        const aspect = page.locator(PANEL).getByRole('radio', { name: '16:9', exact: true })
        await aspect.click()
        await expect(aspect).toBeChecked()
        const button = page.locator(`${FOOTER} [data-parameter-summary]`)
        await expect(button).toHaveAttribute('title', `16:9 · ${values}`)
        const explicit = await button.evaluate(readSummaryFit)
        check(`board:ComposerParams/bar.params · 明确画幅放得下就显示、悬停始终有全文 · ${tag}`,
          matchesExplicitAspect(explicit, '16:9', values) && (await readFacts(page)).footerOverflow === false, JSON.stringify(explicit))
        await shot(page, `cp-t-explicit-${tag}`)
      }
      await context.close()
    }
  }

  // ── ② 最小窗口 700×720 ──
  for (const { lang, scheme } of RUNS) {
    const tag = `700x720 ${lang}-${scheme}`
    const { page, context } = await open('mb-a-no-input-menu', { lang, scheme, viewport: { width: 700, height: 720 } })
    const menu = await page.evaluate(() => {
      const dropdown = [...document.querySelectorAll('[data-nomi-select-dropdown]')].find((el) => el.getBoundingClientRect().width > 0)
      if (!dropdown) return null
      const list = dropdown.querySelector('[data-nomi-select-whole]') ?? dropdown.querySelector('.overflow-auto')
      const rows = [...dropdown.querySelectorAll('[role="option"]')]
      const r = dropdown.getBoundingClientRect()
      const lr = list?.getBoundingClientRect()
      const last = rows.at(-1)?.getBoundingClientRect()
      return { rows: rows.length, whole: Boolean(dropdown.querySelector('[data-nomi-select-whole]')), top: r.top, bottom: r.bottom, scrolls: list ? list.scrollHeight > list.clientHeight + 1 : null, lastFullyVisible: Boolean(last && lr) && last.bottom <= lr.bottom + 0.5 && last.top >= lr.top - 0.5, vh: window.innerHeight }
    })
    report.narrow.push({ what: 'mode-menu', lang, menu })
    check(`边界 · 700×720 方式菜单不出窗口；放得下就整个露出（最后一行整行看得见），放不下在菜单里滚 · ${tag}`, Boolean(menu) && menu.whole && menu.top >= 0 && menu.bottom <= menu.vh + 0.5 && (menu.lastFullyVisible || menu.scrolls), JSON.stringify(menu))
    await shot(page, `narrow-700x720-mode-menu-${lang}-${scheme}`, { full: true })
    await context.close()
    const second = await open('cp-u2-max-main', { lang, scheme, viewport: { width: 700, height: 720 } })
    const f = await readFacts(second.page)
    report.narrow.push({ what: 'panel-7', lang, panel: f.panel && { top: f.panel.top, bottom: f.panel.bottom, scrolls: f.panel.scrolls } })
    check(`边界 · 700×720 Eleven v3 参数面板不出窗口（放不下在面板里滚）· ${tag}`, Boolean(f.panel) && f.panel.top >= 0 && f.panel.bottom <= f.viewport.h + 0.5, JSON.stringify(f.panel && { top: f.panel.top, bottom: f.panel.bottom, scrolls: f.panel.scrolls }))
    await shot(second.page, `narrow-700x720-panel-7-${lang}-${scheme}`, { full: true })
    // 最坏位置：生成框停在最小窗正中间（上下都放不下七项），面板必须限高、在面板里滚，最后一项滚得到。
    // 上面那格面板朝下放得下，限高不限高看不出来；这一格才量得到「放不下就限高」。
    await second.page.keyboard.press('Escape')
    await second.page.waitForFunction((sel) => !document.querySelector(sel), PANEL, { timeout: stationTimeout({ operations: 1 }) })
    const pill = second.page.locator(`${FOOTER} [data-parameter-summary]`).first()
    const shift = await pill.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const delta = Math.round(window.innerHeight / 2 - (r.top + r.bottom) / 2)
      // 用 margin 推，不用 transform：transform 会让 fixed 定位的面板跟着偏，量的就不是窗口了。
      const root = document.getElementById('design-lab-root')
      root.style.marginTop = `${(parseFloat(getComputedStyle(root).marginTop) || 0) + delta}px`
      return delta
    })
    await pill.click()
    await second.page.waitForFunction((sel) => Boolean(document.querySelector(sel)), PANEL, { timeout: stationTimeout({ operations: 1 }) })
    await second.page.waitForTimeout(200)
    const mid = await second.page.evaluate(([sel, footerSel]) => {
      const pillBox = document.querySelector(`${footerSel} [data-parameter-summary]`)?.getBoundingClientRect()
      const panel = document.querySelector(sel)
      const scroller = panel?.firstElementChild
      const r = panel.getBoundingClientRect()
      if (scroller) scroller.scrollTop = scroller.scrollHeight
      const last = [...(scroller?.querySelectorAll('[data-agent-parameter-control]') ?? [])].at(-1)?.getBoundingClientRect()
      const sr = scroller?.getBoundingClientRect()
      return { anchorTop: Math.round(pillBox?.top ?? -1), top: Math.round(r.top), bottom: Math.round(r.bottom), vh: window.innerHeight, scrolls: scroller ? scroller.scrollHeight > scroller.clientHeight + 1 : null, lastReachable: Boolean(last && sr) && last.bottom <= sr.bottom + 0.5 }
    }, [PANEL, FOOTER])
    report.narrow.push({ what: 'panel-7-mid', lang, shift, mid })
    check(`边界 · 700×720 生成框在窗口正中、Eleven v3 参数上下都放不下：面板不出窗口、限高在面板里滚、最后一项滚得到 · ${tag}`, mid.top >= 0 && mid.bottom <= mid.vh + 0.5 && mid.scrolls === true && mid.lastReachable, JSON.stringify({ shift, ...mid }))
    await second.context.close()
  }

  // ── ②b 高级设置展开后滚进可视区（#1525 验收条件 1、4）：分镜行 1280×800 ──
  // 先把可滚容器滚到「高级设置」图标刚好露在可视区下沿上面（展开段整段落在可视区外），再点开：展开段下沿必须回到可视区里。
  // 最小窗列表详情在真窗里量（composer-b3-real 的 host-list-detail-min-window-advanced）：实验室那一格没种模型目录，生成框只画骨架。
  for (const { lang, scheme } of RUNS) {
    for (const [screen, state, viewport] of [['storyboard', 'sb-row-01-draft-inherited-aspect', { width: 1280, height: 800 }]]) {
      const tag = `${state} ${viewport.width}x${viewport.height} ${lang}-${scheme}`
      const { page, context } = await open(state, { lang, scheme, screen, viewport })
      const toggle = page.locator('[data-advanced-settings-toggle]').first()
      let facts = null
      try {
        await proveProbe(toggle, `${state} 里有「高级设置」图标`)
        // 实验室格比真窗矮、没东西可滚：把图标最近的可滚容器（没有就用实验室根）下沿对齐窗口下沿、上下各垫一屏，
        // 和真窗分镜页「自己的可滚容器里滚」同一种滚法。
        await toggle.evaluate((el) => {
          let node = el.parentElement
          while (node && node !== document.body && !/(auto|scroll)/.test(getComputedStyle(node).overflowY)) node = node.parentElement
          if (!node || node === document.body) { node = document.getElementById('design-lab-root'); node.style.overflowY = 'auto' }
          node.style.maxHeight = `${Math.max(200, window.innerHeight - Math.max(0, node.getBoundingClientRect().top))}px`
          // 垫块用子元素，不用 padding：border-box 的高度压不过 padding，容器会被撑高、下沿跑到窗口外。
          for (const where of ['afterbegin', 'beforeend']) node.insertAdjacentHTML(where, '<div data-walk-spacer style="height:100vh"></div>')
        })
        const parked = await toggle.evaluate((el) => {
          let node = el.parentElement
          while (node && !(/(auto|scroll)/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1)) node = node.parentElement
          if (!node) return null
          const r = el.getBoundingClientRect(); const c = node.getBoundingClientRect()
          // 图标整个露在下沿上面 4px（点它时浏览器不用先滚），展开段整段落在下沿外。
          node.scrollTop += r.bottom - c.bottom + 4
          return { scrollerTop: node.scrollTop, toggleBottom: Math.round(el.getBoundingClientRect().bottom), viewBottom: Math.round(c.bottom) }
        })
        await page.waitForTimeout(100)
        await toggle.click()
        await page.waitForFunction(() => Boolean(document.querySelector('[data-advanced-settings]')), null, { timeout: stationTimeout({ operations: 1 }) })
        await page.waitForTimeout(600)
        facts = await page.evaluate(() => {
          const section = document.querySelector('[data-advanced-settings]')
          let node = section?.parentElement
          while (node && !(/(auto|scroll)/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1)) node = node.parentElement
          const s = section.getBoundingClientRect(); const c = node ? node.getBoundingClientRect() : { top: 0, bottom: window.innerHeight }
          return { sectionBottom: Math.round(s.bottom), sectionTop: Math.round(s.top), visibleTop: Math.round(Math.max(0, c.top)), visibleBottom: Math.round(Math.min(window.innerHeight, c.bottom)), hasScroller: Boolean(node) }
        })
        facts.parked = parked
      } catch (error) { facts = { error: String(error).split('\n')[0] } }
      report.narrow.push({ what: 'advanced-reveal', state, lang, facts })
      console.log(`  · 高级设置滚入 ${tag}：${JSON.stringify(facts)}`)
      check(`board:ComposerParams/advanced.section · 展开后下沿在可视区里（${tag}）`, Boolean(facts && !facts.error) && Boolean(facts.parked) && facts.parked.toggleBottom > facts.parked.viewBottom - 40 && facts.hasScroller && facts.sectionBottom <= facts.visibleBottom + 1 && facts.sectionTop >= facts.visibleTop - 1, JSON.stringify(facts))
      await shot(page, `advanced-reveal-${state}-${viewport.width}x${viewport.height}-${lang}-${scheme}`, { full: true })
      await context.close()
    }
  }

  // ── ③ 分镜行 / 参考卡：同一只底栏 ──
  for (const { lang, scheme } of RUNS) {
    // 参考卡出过图后，生成走图下的「重新生成」，底栏里本来就没有生成钮（02 两张都已出图）；
    // 参考卡复用屏 sbr-05 里有一张还没生成的卡，用它验「参考卡的生成钮也在同一种底栏里」。
    // 画布列表详情嵌的是画布节点那只生成框本体（GenerationListDetail → LazyNodeGenerationComposer host="inline"）；
    // 实验室那一格没种模型目录，生成框只画骨架，这里量不到，记在 PR 的未验证里。
    for (const [screen, state] of [['storyboard', 'sb-row-01-draft-inherited-aspect'], ['storyboard', 'sb-zone-02-anchors-expanded'], ['storyboard-reuse', 'sbr-05-anchors-wide']]) {
      const expectSend = state !== 'sb-zone-02-anchors-expanded'
      const { page, context } = await open(state, { lang, scheme, screen })
      const facts = await page.evaluate(() => ({
        footers: document.querySelectorAll('[data-node-composer-footer]').length,
        sends: document.querySelectorAll('[data-node-composer-footer] [data-bar-segment="generate"]').length,
        stray: document.querySelectorAll('[data-bar-segment="generate"]:not([data-node-composer-footer] *)').length,
      }))
      report.storyboard.push({ state, lang, ...facts })
      // 「没有」先证探针活着：共用底栏在这一屏找得到，再说底栏外没有第二颗生成钮（02 再加：底栏里也没有）。
      let sameBar = true
      try {
        const footerProof = await proveProbe(page.locator('[data-node-composer-footer]'), `${state} 里画出了共用底栏`)
        const sendInFooter = page.locator('[data-node-composer-footer] [data-bar-segment="generate"]')
        if (expectSend) await proveProbe(sendInFooter, `${state} 的生成钮在共用底栏里`)
        else await expectAbsent(sendInFooter, { provenBy: footerProof, message: '参考卡都出过图：底栏里没有生成钮（走图下的「重新生成」）' })
        await expectAbsent(page.locator('[data-bar-segment="generate"]:not([data-node-composer-footer] *)'), { provenBy: footerProof, message: '底栏外没有第二颗生成钮' })
      } catch (error) {
        sameBar = false
        facts.error = String(error).split('\n')[0]
      }
      check(`board:ComposerParams/storyboard.row · ${state} 底栏是画布同一只（生成钮都在同一种底栏里）· ${lang}-${scheme}`, sameBar, JSON.stringify(facts))
      // 没存方式的镜头：方式格写这一镜实际会用的方式，不露 NomiSelect 的占位「选择」。
      const modeLabel = uiText(lang === 'en' ? 'en' : 'zh-CN', 'generationCommon.modeMenu.heading')
      const modeTexts = await page.evaluate((label) => [...document.querySelectorAll(`[data-node-composer-footer] button[aria-label="${label}"]`)].map((el) => el.textContent?.trim() ?? ''), modeLabel)
      const placeholder = [uiText('zh-CN', 'common.select'), uiText('en', 'common.select')]
      check(`board:ComposerParams/storyboard.row · ${state} 方式格不露占位字 · ${lang}-${scheme}`, modeTexts.every((text) => text && !placeholder.includes(text)), JSON.stringify(modeTexts))
      await shot(page, `${state}-${lang}-${scheme}`, { full: true })
      await context.close()
    }
  }

  // ── ③b 边界：真实最窄的分镜行（窗口 700，行宽 598）× 名字最长的视频模型 × 最长方式名 ──
  // 谁留下按重要性清单（模型名 > 方式名 > 摘要的值 > 钮上的字，放不下的跳过）：这一格一定有东西在收或整组折了行；
  // 底栏不溢出，摘要不截半个值，不出第三行，生成钮在最后一行最右。
  for (const { lang, scheme } of RUNS) {
    const state = `sbl-yield-narrowest-longest-${lang}`
    const { page, context } = await open(state, { lang, scheme, screen: 'storyboard-reuse' })
    const facts = await page.evaluate(() => {
      const footer = document.querySelector('[data-node-composer-footer]')
      if (!footer) return null
      const summary = footer.querySelector('[data-parameter-summary]')
      const shown = (summary?.getAttribute('data-parameter-summary') ?? '').split(' · ').filter(Boolean)
      const full = (summary?.getAttribute('title') ?? '').split(' · ').filter(Boolean)
      const selects = footer.querySelectorAll('[data-bar-segment="model-params"] button[aria-haspopup="listbox"]')
      const modelText = selects[0]?.querySelector('[data-nomi-select-text]')
      // 屏上在收的件（从屏上读）：钮只剩 ↑、摘要少了值、方式格只剩图标。
      const yielded = [
        footer.querySelector('[data-icon-only]') && 'send',
        shown.length < full.length && 'summary',
        selects[1] && !selects[1].querySelector('[data-nomi-select-text]') && 'mode',
      ].filter(Boolean)
      // 行数：底栏可点的件按竖直中线分组（同 composer-bar-wrap-goals.walk.mjs）；生成钮在最后一行最右。
      const cells = [...footer.querySelectorAll('button, [role="button"]')].map((el) => el.getBoundingClientRect()).filter((r) => r.width >= 4 && r.height >= 4)
      const mids = []
      for (const r of cells) { const mid = (r.top + r.bottom) / 2; if (!mids.some((y) => Math.abs(y - mid) < 6)) mids.push(mid) }
      const fr = footer.getBoundingClientRect()
      const send = footer.querySelector('[data-bar-segment="generate"]')?.getBoundingClientRect()
      return {
        yielded,
        wrapped: footer.hasAttribute('data-node-composer-footer-wrapped'),
        rows: mids.length,
        sendLastRight: Boolean(send) && send.right >= fr.right - 1 && !cells.some((r) => r.top > send.bottom - 1),
        overflow: footer.scrollWidth > footer.clientWidth + 1,
        modelClipped: Boolean(modelText) && modelText.scrollWidth > modelText.clientWidth + 0.5,
        midCut: shown.some((value) => !full.includes(value)),
        width: Math.round(fr.width),
      }
    })
    report.storyboard.push({ state, lang, ...facts })
    check(`边界 · ${state}：底栏在收或整组折行、不溢出、摘要不截半个值、一行放不下才折且只折两行、生成钮在最后一行最右`, Boolean(facts) && (facts.yielded.length > 0 || facts.wrapped) && !facts.overflow && !facts.midCut && facts.rows === (facts.wrapped ? 2 : 1) && facts.sendLastRight, JSON.stringify(facts))
    await shot(page, `${state}-${scheme}`)
    await context.close()
  }

  // ── ③c 分镜行 / 参考卡全目录：真实最窄的行宽下（整片画幅 16:9，窗口 700：行宽 598 → 底栏 342；窗口 1060–1100 停靠 Agent：行宽 650 → 底栏 394）──
  // 宽度传的是真窗的行宽 / 参考区宽，取景框边框和实验室外边距由量具自己补，参考卡底栏和真窗一样宽。
  // 每个档案一行的目录 × 每种方式；判：底栏不溢出，一行放不下才整组折、只折两行，
  // 摘要格不缩（不出「Param…」、不截半个值）；常见模型的名字要完整；方式格：档案有两种以上方式就有（分镜的方式是方案写明的，图片镜和参考卡也要切得回去）。
  if (WITH_MATRIX) {
    // 真窗实测的四个常见模型（窗口 700 下名字一格不省略，协调裁决甲的前提）。
    const FOUR = /^(seedance-2\.5-apimart|kling-v4-flash|veo3\.1-fast-official|gpt-image-2\.5-flare)\//
    const COMMON = /^(seedance-2\.5-apimart|seedance-2-apimart|kling-v4|kling-v4-flash|veo-3\.1|veo3\.1-fast-official|veo3\.1-quality-official|gpt-image-2|gpt-image-2\.5-flare|gpt-image-2\.6-flare|nano-banana|nano-banana-2|gemini-nano-banana-2\.1)\//
    for (const { lang, scheme, locale } of RUNS) {
      const modeLabel = uiTextWith(locale, 'generationCommon.modeMenu.heading')
      const { page, context } = await open('sbl-yield-matrix', { lang, scheme, screen: 'storyboard-reuse' })
      await page.waitForFunction(() => Boolean(window.__sblYield), null, { timeout: stationTimeout({ operations: 2 }) })
      const tally = { cells: 0, overflow: [], rows: [], summarySqueezed: [], commonClipped: [], modeRule: [], modelClipped: 0, wrapped: 0, footerWidths: {}, fourAt598: [], sendLost: [], modeGlyphWide: [], generatedCommon: 0 }
      const sendLabel = uiTextWith(locale, 'storyboardEditor.frame.generate')
      // 598 / 650 全目录；716（窗口 1280 + Agent 面板的行宽，默认窗口）与 900（≥ 740 的宽行）只摆常见模型。
      for (const [width, onlyCommon] of [[598, false], [650, false], [716, true], [900, true]]) {
        const combos = (await page.evaluate((w) => window.__sblYield.combos(w), width)).filter((c) => !onlyCommon || COMMON.test(`${c.archetypeId}/`))
        for (const combo of combos) {
          const id = `${combo.host}:${combo.archetypeId}/${combo.modeId}@${combo.width}${combo.generated ? '+done' : ''}`
          await page.evaluate((c) => window.__sblYield.set(c), combo)
          const ready = await page.waitForFunction((want) => { const h = document.querySelector('[data-sbl-yield]'); return h?.getAttribute('data-sbl-yield') === want && Boolean(h.querySelector('[data-node-composer-footer]')) }, id, { timeout: stationTimeout({ operations: 1 }) }).then(() => true).catch(() => false)
          if (!ready) { tally.overflow.push(`${id}（没画出底栏）`); continue }
          await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
          const f = await page.evaluate(({ label, sendText }) => {
            const footer = document.querySelector('[data-sbl-yield] [data-node-composer-footer]')
            const summary = footer.querySelector('[data-parameter-summary]')
            const squeezed = (el) => Boolean(el) && [el, ...el.querySelectorAll('span')].some((node) => node.scrollWidth > node.clientWidth + 1)
            const model = footer.querySelector('[data-bar-segment="model-params"] button, button[title]')
            const shown = (summary?.getAttribute('data-parameter-summary') ?? '').split(' · ').filter(Boolean)
            const full = (summary?.getAttribute('title') ?? '').split(' · ').filter(Boolean)
            // 行数：底栏可点的件按竖直中线分组（同 composer-bar-wrap-goals.walk.mjs）。
            const mids = []
            for (const r of [...footer.querySelectorAll('button, [role="button"]')].map((el) => el.getBoundingClientRect()).filter((r) => r.width >= 4 && r.height >= 4)) {
              const mid = (r.top + r.bottom) / 2
              if (!mids.some((y) => Math.abs(y - mid) < 6)) mids.push(mid)
            }
            return {
              overflow: footer.scrollWidth > footer.clientWidth + 1,
              wrapped: footer.hasAttribute('data-node-composer-footer-wrapped'),
              rows: mids.length,
              summarySqueezed: squeezed(summary) || shown.some((value) => !full.includes(value)),
              modelClipped: [...footer.querySelectorAll('*')].some((el) => getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth && !summary?.contains(el)),
              hasMode: footer.querySelectorAll(`button[aria-label="${label}"]`).length > 0,
              model: model?.textContent?.trim() ?? '',
              footerWidth: Math.round(footer.getBoundingClientRect().width),
              sendShown: (footer.querySelector('[data-bar-segment="generate"]')?.textContent ?? '').includes(sendText),
              modeButton: (() => { const b = footer.querySelector(`button[aria-label="${label}"]`); return b ? { glyphs: b.querySelectorAll('svg').length, text: (b.textContent ?? '').trim() } : null })(),
            }
          }, { label: modeLabel, sendText: sendLabel })
          tally.cells += 1
          const key = id.split(':')[1]
          if (combo.generated && COMMON.test(key)) tally.generatedCommon += 1
          // 默认窗口（行宽 716）与宽行（≥ 740）的图片镜：发送钮的字是主按钮的标签、最后才让；方式格展开态只有字（唯一的 svg 是下拉小箭头），与 main 逐格同宽。
          if (width >= 716 && !combo.generated && combo.kind === 'image' && combo.host === 'shot' && COMMON.test(key)) {
            if (!f.sendShown) tally.sendLost.push(id)
            if (f.modeButton && (f.modeButton.glyphs > 1)) tally.modeGlyphWide.push(`${id}（svg ${f.modeButton.glyphs}，字「${f.modeButton.text}」）`)
          }
          tally.footerWidths[`${combo.host}@${width}`] = f.footerWidth
          if (width === 598 && FOUR.test(key)) tally.fourAt598.push({ id, clipped: f.modelClipped })
          if (f.overflow) tally.overflow.push(id)
          if (f.wrapped) tally.wrapped += 1
          if (f.rows !== (f.wrapped ? 2 : 1)) tally.rows.push(`${id}（${f.rows} 行，折行=${f.wrapped}）`)
          if (f.summarySqueezed) tally.summarySqueezed.push(id)
          if (f.modelClipped) {
            tally.modelClipped += 1
            if (COMMON.test(key)) tally.commonClipped.push(id)
          }
          // 方式格：视频镜、图片镜、参考卡一样，档案有两种以上方式就有（存成改图的图片镜要切得回文生图）。
          const archetypeModes = await page.evaluate((c) => window.__sblYield.modeCount(c.archetypeId), combo)
          const wantMode = archetypeModes >= 2
          if (f.hasMode !== wantMode) tally.modeRule.push(`${id}（有方式格=${f.hasMode}）`)
        }
      }
      report.storyboard.push({ what: 'sbl-yield-matrix', lang, ...tally, overflow: tally.overflow.length, rows: tally.rows.length })
      console.log(`  分镜全目录 ${lang}：${JSON.stringify({ cells: tally.cells, modelClipped: tally.modelClipped, overflow: tally.overflow.length, wrapped: tally.wrapped, rows: tally.rows.length, summarySqueezed: tally.summarySqueezed.length, commonClipped: tally.commonClipped.length, modeRule: tally.modeRule.length })}`)
      check(`边界 · 分镜行 / 参考卡全目录 ${lang}：最窄真实行宽下底栏不溢出，一行放不下才整组折、只折两行 · ${tally.cells} 格（折行 ${tally.wrapped} 格）`, tally.cells > 0 && !tally.overflow.length && !tally.rows.length, JSON.stringify([...tally.overflow, ...tally.rows].slice(0, 5)))
      check(`边界 · 分镜行 / 参考卡全目录 ${lang}：摘要格不缩、不截半个值`, tally.cells > 0 && !tally.summarySqueezed.length, JSON.stringify(tally.summarySqueezed.slice(0, 5)))
      check(`board:ComposerParams/bar.model · 分镜行 / 参考卡全目录 ${lang}：常见模型（Seedance / 可灵 / Veo / GPT Image / Nano Banana）名字完整`, tally.cells > 0 && !tally.commonClipped.length, JSON.stringify(tally.commonClipped.slice(0, 5)))
      check(`board:ComposerParams/bar.send · 行宽 716（窗口 1280 + Agent 面板）/ 900：常见图片模型发送钮仍写「生成」· ${lang}`, tally.cells > 0 && !tally.sendLost.length, JSON.stringify(tally.sendLost.slice(0, 5)))
      check(`board:ComposerParams/bar.mode · 行宽 716 / 900：图片方式格展开态只有字没有图标、收起态只有图标（展开态与 main 逐格同宽）· ${lang}`, tally.cells > 0 && !tally.modeGlyphWide.length, JSON.stringify(tally.modeGlyphWide.slice(0, 5)))
      check(`board:ComposerParams/bar.model · 已生成态（「已生成」小标）下常见模型名在 598 / 650 / 716 完整（已含在上面「常见模型名字完整」里）· ${lang}`, tally.generatedCommon >= 12, `已生成态常见模型格 ${tally.generatedCommon}`)
      // 量具和真窗对得上：行宽 598 → 分镜行和参考卡底栏都是 342，行宽 650 → 394（真窗实测，差 ±2 内算对上）。
      const fw = tally.footerWidths
      const calibrated = [['shot@598', 342], ['anchor@598', 342], ['shot@650', 394], ['anchor@650', 394], ['shot@716', 460]].every(([k, want]) => Math.abs((fw[k] ?? 0) - want) <= 2)
      check(`边界 · 分镜行 / 参考卡全目录 ${lang}：实验室底栏宽和真窗一致（598 → 342，650 → 394）`, calibrated, JSON.stringify(fw))
      check(`board:ComposerParams/bar.model · 窗口 700（行宽 598）下四个常见模型（Seedance 2.5 / 可灵 4.0 Flash / Veo 3.1 Fast 官方 / GPT Image 2.5）名字不省略· ${lang}`, tally.fourAt598.length >= 4 && tally.fourAt598.every((c) => !c.clipped), JSON.stringify(tally.fourAt598.filter((c) => c.clipped).slice(0, 5)))
      check(`board:ComposerParams/storyboard.row · 分镜行 / 参考卡全目录 ${lang}：两种以上方式就有方式格（视频镜、图片镜、参考卡一样）`, tally.cells > 0 && !tally.modeRule.length, JSON.stringify(tally.modeRule.slice(0, 5)))
      await context.close()
    }
  }

  // ── ④ 全目录矩阵 ──
  if (WITH_MATRIX) {
    const matrix = { zh: null, en: null }
    for (const { lang, locale } of RUNS) {
      const t = (key, values) => uiTextWith(locale, key, values)
      const modelLabel = t('generationCommon.parameters.model')
      const { page, context } = await open('cp-matrix', { lang, scheme: 'light' })
      const combos = await page.evaluate(() => window.__cpMatrix.combos)
      const tally = { combos: combos.length, threeOrMore: 0, two: 0, durationOnly: 0, oneOther: 0, noParams: 0, modelEllipsis: 0, midCut: [], problems: [], noFooter: [] }
      for (const combo of combos) {
        const id = `${combo.archetypeId}/${combo.modeId}`
        await page.evaluate((c) => window.__cpMatrix.set(c), combo)
        const ready = await page.waitForFunction((want) => {
          const host = document.querySelector('[data-cp-matrix]')
          if (host?.getAttribute('data-cp-matrix') !== want) return false
          return Boolean(host.querySelector('[data-node-composer-footer] [data-bar-segment="generate"]'))
        }, id, { timeout: stationTimeout({ operations: 1 }) }).then(() => true).catch(() => false)
        if (!ready) { tally.noFooter.push(id); continue }
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        const f = await page.evaluate(([footerSel]) => {
          const footer = document.querySelector(footerSel)
          const card = footer?.closest('.generation-canvas-v2-node__composer-card')?.getBoundingClientRect()
          const cells = [...footer.querySelectorAll('button')].filter((b) => !b.closest('[aria-hidden="true"]') && b.getBoundingClientRect().width > 0).map((b) => {
            const r = b.getBoundingClientRect()
            const spans = [...b.querySelectorAll('span')].filter((sp) => sp.getBoundingClientRect().width > 0)
            return { label: b.getAttribute('aria-label') || b.textContent?.trim() || '', left: r.left, right: r.right, top: r.top, bottom: r.bottom, h: Math.round(r.height), title: b.getAttribute('title') ?? '', clipped: b.scrollWidth > b.clientWidth + 1 || spans.some((sp) => sp.scrollWidth > sp.clientWidth + 1) }
          })
          const summary = footer.querySelector('[data-parameter-summary]')
          return { cells, card: card && { left: card.left, right: card.right }, overflow: footer.scrollWidth > footer.clientWidth + 1, summary: summary ? { text: summary.getAttribute('data-parameter-summary') ?? '', title: summary.getAttribute('title') ?? '' } : null }
        }, [FOOTER])
        const sorted = [...f.cells].sort((a, b) => a.left - b.left)
        const overlaps = sorted.slice(1).filter((cell, index) => sorted[index].right - cell.left > 0.5).length
        const outside = f.cells.filter((cell) => f.card && (cell.left < f.card.left - 0.5 || cell.right > f.card.right + 0.5)).length
        const tall = f.cells.filter((cell) => cell.h > 32).length
        const model = f.cells.find((cell) => cell.label === modelLabel || cell.title)
        const modelClipped = f.cells.some((cell) => cell.clipped && cell.label !== '' && !(f.summary && cell.title === f.summary.title))
        const shown = (f.summary?.text ?? '').split(' · ').filter(Boolean)
        const full = (f.summary?.title ?? '').split(' · ').filter(Boolean)
        if (!f.summary) tally.noParams += 1
        else if (shown.length >= 3 || shown.length === full.length) tally.threeOrMore += 1
        else if (shown.length === 2) tally.two += 1
        else if (shown.length === 1 && /\d+\s*(s|秒)$/.test(shown[0])) tally.durationOnly += 1
        else tally.oneOther += 1
        if (modelClipped) tally.modelEllipsis += 1
        // 从半个值中间截（#1525 验收条件 2）：露出来的每个值都必须是完整值之一，摘要格自己也不许被省略号截。
        const summaryCell = f.summary && f.cells.find((cell) => cell.title === f.summary.title)
        if (shown.some((value) => /…/.test(value) || !full.includes(value)) || summaryCell?.clipped) tally.midCut.push({ id, shown: f.summary?.text, full: f.summary?.title })
        if (overlaps || outside || f.overflow || tall) tally.problems.push({ id, overlaps, outside, overflow: f.overflow, tall, summary: f.summary, model: model?.title ?? null })
      }
      matrix[lang] = tally
      console.log(`  矩阵 ${lang}：${JSON.stringify({ ...tally, midCut: tally.midCut.length, problems: tally.problems.length, noFooter: tally.noFooter.length })}`)
      check(`边界 · 全目录矩阵 ${lang}：摘要从半个值中间截 0 处 · ${combos.length} 个组合`, tally.midCut.length === 0, JSON.stringify(tally.midCut.slice(0, 5)))
      check(`边界 · 全目录矩阵 ${lang}：底栏不互相盖、不出框、不折行 · ${combos.length} 个组合`, tally.problems.length === 0, JSON.stringify(tally.problems.slice(0, 5)))
      await context.close()
    }
    report.matrix = matrix
  }
  if (WITH_EVIDENCE) { fs.mkdirSync(EVIDENCE_DIR, { recursive: true }); fs.writeFileSync(path.join(EVIDENCE_DIR, 'walk-report.json'), `${JSON.stringify(report, null, 2)}\n`) }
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
