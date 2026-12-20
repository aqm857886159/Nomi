#!/usr/bin/env node
// 节点状态卡（可找回 / 报错）的说明文字：要么整段看得到，要么一眼看得出「下面还有」。
// 旧案：画布图片节点 200 宽，「可找回」卡只露出「……点下面的…」半句，被按钮压住，滚动区看不出能滚。
// 判据（什么都不做会红）：量真窗口里说明所在滚动区——scrollHeight <= clientHeight（整段可见），
// 否则该滚动区必须带「还有更多」提示（底部渐隐，data-scroll-more=true 且 computed maskImage 含渐变）。
// 免费：状态由 store 直接写入（只测排版，不走真实生成）；每个样本中英各拍一张到 NOMI_STATUS_CARD_SHOTS。
// 用法: pnpm run build && node tests/ux/node-status-card-description.walk.mjs
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launchNomiApp, closeNomiApp } from './_launchApp.mjs'
import { newProjectEntry, canvasFitView } from './_shell.mjs'
import { openCanvas } from './agent-runtime-walk-support.mjs'
import { waitForVisualQuiescence } from './_assert.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { require as tsxRequire } from 'tsx/cjs/api'

const { buildWorld } = tsxRequire('../world/index.ts', import.meta.url)

const shotsDir = path.resolve(walkEvidenceDir({ configured: process.env.NOMI_STATUS_CARD_SHOTS }))
fs.mkdirSync(shotsDir, { recursive: true })
const tag = process.env.NOMI_STATUS_CARD_TAG || 'run'
const UNAVAILABLE = 'NOMI_ERR::retrieval-unavailable:: Nomi cannot ask the provider about this accepted task right now'
// 宽度：分镜落到画布的图片节点 200；节点允许的最小宽 240（nodeSizing MIN_NODE_WIDTH）；320 常用档。
// 240×135 = 16:9 图片节点在最窄宽度下的高度，最矮的一档。
const SIZES = [{ w: 240, h: 135 }, { w: 200, h: 200 }, { w: 240, h: 240 }, { w: 320, h: 320 }]
const KINDS = [
  { id: 'timeout', status: 'recoverable', error: undefined },
  { id: 'unavailable', status: 'recoverable', error: UNAVAILABLE },
  { id: 'error', status: 'error', error: 'Provider rejected the request: prompt violates content policy' },
]

const problems = []
const rows = []
for (const locale of ['zh-CN', 'en']) {
  const { app, win } = await launchNomiApp({
    name: 'node-status-card-description', world: buildWorld({ projects: [] }),
    settleMs: 0, viewportSize: { width: 1280, height: 860 },
    initialLocalStorage: { 'nomi:locale:v1': locale, 'nomi-color-scheme': 'light', 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen', __nomiE2E: '1' },
  })
  try {
    await newProjectEntry(win).click()
    await win.locator('.tiptap[contenteditable="true"]').first().waitFor()
    await openCanvas(win)
    await win.waitForFunction(() => Boolean(window.__nomiCanvasStore))
    for (const size of SIZES) for (const kind of KINDS) {
      const id = await win.evaluate(({ size, kind }) => {
        const store = window.__nomiCanvasStore.getState()
        store.nodes.forEach(node => store.deleteNode(node.id))
        const node = window.__nomiCanvasStore.getState().addNode({ kind: 'image', title: 'sample', prompt: 'a cat', position: { x: 0, y: 0 } })
        window.__nomiCanvasStore.getState().updateNode(node.id, { size: { width: size.w, height: size.h }, status: kind.status, error: kind.error })
        window.__nomiCanvasStore.getState().selectNode(node.id)
        return node.id
      }, { size, kind })
      await canvasFitView(win)
      const card = win.locator(`[data-node-id="${id}"] [role="status"], [data-node-id="${id}"] [role="alert"]`).first()
      await card.waitFor()
      await waitForVisualQuiescence(win)
      const m = await card.evaluate(el => {
        const region = [...el.querySelectorAll('.nowheel')].find(node => getComputedStyle(node).overflowY === 'auto')
        const p = region?.querySelector('p')
        if (!region || !p) return null
        const style = getComputedStyle(region)
        return { width: Math.round(el.getBoundingClientRect().width), clientHeight: region.clientHeight, scrollHeight: region.scrollHeight, primary: [...el.querySelectorAll('button')].filter(b => b.getClientRects().length).every(b => { const r = b.getBoundingClientRect(), c = el.getBoundingClientRect(); return r.bottom <= c.bottom && r.right <= c.right + 1 && r.left >= c.left - 1 }) && el.querySelectorAll('button').length > 0, hint: region.dataset.scrollMore === 'true' && /gradient/.test(style.maskImage), text: p.textContent }
      })
      const label = `${locale} ${size.w}x${size.h} ${kind.id}`
      assert.ok(m, `${label}: 找不到说明滚动区`)
      const fullyVisible = m.scrollHeight <= m.clientHeight + 1
      // 「有提示」不够：说明区只剩 0~1 行时渐隐等于整段看不见，至少露整整一行（19px）才算提示有用。
      const ok = fullyVisible || (m.hint && m.clientHeight >= 19)
      rows.push({ label, ...m, fullyVisible, ok })
      console.log(`${ok ? '✓' : '✗'} ${label}  卡宽 ${m.width}  可视 ${m.clientHeight}/${m.scrollHeight}  整段可见=${fullyVisible}  提示=${m.hint}`)
      if (!m.primary) problems.push(`${label}: 有按钮跑出卡外或卡里没有按钮`)
      if (!ok) problems.push(`${label}: 说明 ${m.scrollHeight}px 只露 ${m.clientHeight}px（整段不可见，且没有可用的「还有更多」提示）`)
      await card.screenshot({ path: path.join(shotsDir, `${tag}-${locale}-${size.w}x${size.h}-${kind.id}.png`) })
      if (kind.status === 'recoverable') {
        // 「再发一次」会重新花钱：行里放不下被收进「⋯」时，菜单里必须还有同一个字样的那一项（点它走原来的确认流程，本走查不点）。
        const regenerate = uiText(locale, 'generationCommon.observability.action.releaseRegenerate.main')
        if (!(await card.getByRole('button', { name: regenerate, exact: true }).count())) {
          await card.getByRole('button', { name: uiText(locale, 'generationCommon.error.moreActions') }).click()
          const item = win.getByRole('menuitem', { name: regenerate, exact: true })
          if (!(await item.count())) problems.push(`${locale} ${size.w}x${size.h} ${kind.id}: 「${regenerate}」既不在行里也不在「⋯」菜单里`)
          else await win.screenshot({ path: path.join(shotsDir, `${tag}-${locale}-${size.w}x${size.h}-${kind.id}-menu.png`) })
          await win.keyboard.press('Escape')
        }
      }
    }
  } finally {
    await closeNomiApp(app)
  }
}
fs.writeFileSync(path.join(shotsDir, `${tag}-rows.json`), JSON.stringify(rows, null, 2))
if (problems.length) { console.error(`\n${problems.length} 处说明被切且无提示：\n${problems.join('\n')}`); process.exit(1) }
console.log('\n全部样本：整段可见，或带「还有更多」提示')
