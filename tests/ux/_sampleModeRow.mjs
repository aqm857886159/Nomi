// 样片模式落地后「长什么样」的断言，只有这一份：免费走查 sample-mode.walk.mjs（夜跑）和真付费走查 sample-mode-real.paid.mjs 同调。
//
// 起因（2026-12-19 真付费）：12-15 给「出高清」钮加了价签（文字变成「出高清价未知」），免费走查那份断言跟着改了，
// 付费走查自己另抄的一份没人改。付费脚本的演练只走到供应商收到第一笔创建请求，落地后的断言平时没人跑，
// 于是花了样片那一笔才红。收成一份以后：夜跑的免费走查绿，付费走查就不可能还拿着旧样子去比。
import { expect } from '@playwright/test'

import { uiText, uiTextWith } from './full-walk/invariants.mjs'

/** 样片行上的「出高清」：钮上是「出高清」+ 价签（1080p 成片按 token 结算，出完才知道用量 → 印「价未知」），读屏名带清晰度。 */
export async function expectMakeFinalButton(button, locale, { resolution = '1080p', message = 'board:SampleMode/sample.hd-button' } = {}) {
  await expect(button, message).toHaveText(`${uiText(locale, 'generationCommon.sample.makeFinal')}${uiText(locale, 'generationCommon.composer.sendCost.unknownPill')}`)
  await expect(button, `${message}：读屏名`).toHaveAttribute('aria-label', uiTextWith(locale, 'generationCommon.sample.makeFinalAria', { resolution }))
}

/** 出完高清、版本铺开时：第 2 版叫「高清版」且是主图，第 1 版样片还在。grid = `[data-version-grid="<节点 id>"]`。 */
export async function expectFinalVersionCards(grid, locale, { message = 'board:SampleMode/sample.version-hd' } = {}) {
  await expect(grid.locator('[data-version-card="2"] [data-version-card-number]'), `${message}：第 2 版叫高清版`).toHaveText(uiText(locale, 'generationCommon.sample.finalLabel'))
  await expect(grid.locator('[data-version-card="2"]'), `${message}：第 2 版是主图`).toHaveAttribute('data-primary', 'true')
  await expect(grid.locator('[data-version-card="1"]'), `${message}：第 1 版样片还在`).toHaveCount(1)
}
