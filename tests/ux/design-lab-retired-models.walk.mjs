// 设计实验室 · 「旧模型下架」拍板稿走查。零额度：纯本地渲染，不碰任何生成 API。
//
// 流程住 `design-lab/walkScreen.mjs`；这里声明取景参数，外加这一屏独有的承诺：
//   · 改后的模型格必须写**原名**（下架表 label）并带「已下线」小标——截图里一眼像对了、其实还是「自动 · X」的那种假绿要当场红；
//   · 改后的失败卡主按钮必须是「换成 〈后继〉」，没后继那一格必须仍是「换个模型」；
//   · 设置改后那几格必须有「换成 Nano Banana 2」那一颗，今天那一格必须没有。
//
// 产出默认写进证据目录（walkEvidenceDir；NOMI_WALK_OUT 或 --out 可改）。
// 用法：node tests/ux/design-lab-retired-models.walk.mjs   （ONLY=retired-03-image-after 只跑一个）
import { walkDesignLabScreen } from './design-lab/walkScreen.mjs'
import { expect, expectAbsent, proveProbe } from './_assert.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'

const CHIP = '[data-board="retired.node-model-chip"]'
const SWITCH = '[data-board="retired.settings-switch"]'

await walkDesignLabScreen({
  screen: 'retired-models',
  title: '旧模型下架 · 模型格 / 失败卡 / 默认模型',
  outDir: walkEvidenceDir({ configured: process.env.NOMI_WALK_OUT }),
  role: 'walk-retired-models',
  cellWidth: 760,
  columns: 2,
  assertState: async (page, state, record) => {
    const id = state.id
    const en = /-en$|-en-/.test(id)
    const locale = en ? 'en' : 'zh-CN'
    if (/-(after|after-en|after-dark|after-menu|after-menu-en)$/.test(id) && !id.includes('settings') && !id.includes('fail')) {
      const chip = page.locator(CHIP).first()
      if (!(await chip.waitFor({ state: 'visible' }).then(() => true, () => false))) { record(`${id} 没有改后的模型格（retired.node-model-chip）`); return }
      const want = id.includes('sfx') ? 'Suno Sounds V5.5' : id.includes('audio') ? 'Suno V5.5' : 'Nano Banana'
      await expect(chip).toContainText(want)
      await expect(chip).toContainText(uiText(locale, 'generationCommon.parameters.retired'))
      if (id.includes('menu') || id.endsWith('dark')) await expect(page.locator('[data-board="retired.node-model-row"]').first()).toBeVisible()
      return
    }
    if (id.includes('fail')) {
      const want = id.includes('no-successor') || id.endsWith('-today')
        ? uiText(locale, 'generationCommon.observability.action.switchModel.main')
        : id.includes('sfx') ? 'Suno Sounds V6' : id.includes('audio') ? 'Suno V6' : 'Nano Banana 2'
      const button = page.getByRole('button', { name: new RegExp(want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first()
      if (!(await button.waitFor({ state: 'visible' }).then(() => true, () => false))) { record(`${id} 失败卡上找不到「${want}」那颗按钮`); return }
      // 底栏一行、不出卡（2026-12-05 第 2 轮：长主按钮把「技术详情」挤成第二行 / 挤出 80 高的音频条，旧断言只看字没看几何）。
      const geometry = await button.evaluate((primary) => {
        const row = primary.closest('[data-board="retired.fail-footer-overflow"]')
        const card = row?.closest('[role="alert"]')
        if (!row || !card) return { error: '找不到底栏或卡' }
        const box = card.getBoundingClientRect()
        const visible = [...row.querySelectorAll('button')].filter((el) => el.getClientRects().length > 0 && el.getBoundingClientRect().width > 0)
        const rects = visible.map((el) => ({ text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30), r: el.getBoundingClientRect() }))
        const p = primary.getBoundingClientRect()
        const centre = p.top + p.height / 2
        return {
          offLine: rects.filter(({ r }) => Math.abs(r.top + r.height / 2 - centre) > 2).map(({ text }) => text),
          outside: rects.filter(({ r }) => r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.top < box.top - 0.5 || r.bottom > box.bottom + 0.5).map(({ text }) => text),
          count: rects.length,
          hasDetails: visible.some((el) => el.matches('[data-overflow-trigger]') || el.closest('[data-overflow-item="technical"]')),
        }
      })
      if (geometry.error) record(`${id} ${geometry.error}`)
      else {
        if (geometry.offLine.length) record(`${id} 失败卡底栏换行了：${geometry.offLine.join(' / ')} 不和主按钮在一行`)
        if (geometry.outside.length) record(`${id} 失败卡底栏出卡了：${geometry.outside.join(' / ')}`)
        if (geometry.count < 2 || !geometry.hasDetails) record(`${id} 失败卡底栏可见 ${geometry.count} 颗：没有技术详情或「⋯」入口`)
      }
      if (id.endsWith('-more')) {
        const menu = page.getByTestId('nomi-overflow-menu')
        await expect(menu).toBeVisible()
        await expect(menu).toContainText(uiText(locale, 'generationCommon.error.technicalDetails'))
      }
      return
    }
    if (id.includes('settings')) {
      const row = page.locator('[data-default-model-kind="image"]')
      await expect(row).toBeVisible()
      const sw = page.locator(SWITCH)
      if (id.endsWith('-today')) {
        const proof = await proveProbe(row, `${id} 默认图片那一行在`)
        await expectAbsent(sw, { provenBy: proof })
      } else {
        await expect(sw).toContainText('Nano Banana 2')
      }
    }
  },
})
