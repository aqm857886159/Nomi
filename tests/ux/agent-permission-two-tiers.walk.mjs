#!/usr/bin/env node
// 真实用户任务：**「我想让 Agent 一口气生成，不想一次次点确认；想谨慎的时候再切回去。」**
//
// 权限只有两档——请求批准（默认）/ 直接生成。2026-12-26 起点一下就切：没有第二张卡，也没有黄条；默认档那颗钮只放一只手，
// 切到「直接生成」才把字写出来、一直看得见。这条走查在真 Electron 里点这条路径，zh 亮 + en 暗各截一套：
//   ① 打开菜单：只有两行、每行右边一句，默认「请求批准」；没有「编辑系统提示词」（搬到设置里了）；
//   ② 点「直接生成」：当场切过去，菜单收掉，那颗钮写着「直接生成」，没有出任何卡；
//   ③ 再点回「请求批准」：也不问，字收回去。
// 不灌 store、不直调桥：全部是真点击。不发生任何生成、不碰网络（远端是 loopback 夹具，本走查一个字节都不发）。
import { clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { uiText } from './full-walk/invariants.mjs'
import {
  APPROVAL_CARD, CANVAS_PANEL, COMPOSER, COMPOSER_PERMISSION, PERMISSION_POPOVER,
  createRuntimeWalk, openCanvas, permissionTier,
} from './agent-runtime-walk-support.mjs'

const walk = await createRuntimeWalk('permission-two-tiers')
let failure
try {
  const { win } = await walk.start({ first: true })
  await walk.newProject()
  await openCanvas(win)
  const panel = win.locator(CANVAS_PANEL)

  /** 一套：给定语言 + 明暗，点完整条路径并截图。 */
  async function runSet({ locale, scheme, tag }) {
    await win.evaluate(({ locale, scheme }) => {
      localStorage.setItem('nomi:locale:v1', locale)
      localStorage.setItem('nomi-color-scheme', scheme)
    }, { locale, scheme })
    await win.reload({ waitUntil: 'domcontentloaded' })
    // 重载后仍停在同一个项目的生成页（路由在地址里）；换成英文后「生成工作区」的中文入口不在了，所以只在第一套点进去。
    await expect(panel.locator(COMPOSER), `${tag} 重载后面板还在`).toBeVisible({ timeout: stationTimeout({ operations: 2 }) })
    const label = (key) => uiText(locale, `agentPanelV4.${key}`)

    const card = panel.locator(APPROVAL_CARD)
    const trigger = panel.locator(COMPOSER_PERMISSION)
    // ① 菜单：两行，各一句
    await expect(panel.locator(COMPOSER)).toHaveAttribute('data-approval-mode', 'request')
    await expect(trigger, `${tag} 默认档只放图标，不写字`).toHaveText('')
    await clickOrFail(trigger, `${tag} 打开权限菜单`)
    const popover = panel.locator(PERMISSION_POPOVER)
    await expect(popover).toBeVisible()
    await expect(popover.locator('[data-tier]'), `${tag} 授权只有两档`).toHaveCount(2)
    for (const tier of ['request', 'direct']) {
      await expect(popover.locator(`[data-tier="${tier}"]`), `${tag} ${tier} 标题`).toContainText(label(`permission.${tier}`))
      await expect(popover.locator(`[data-v4-permission-why="${tier}"]`), `${tag} ${tier} 那一句`).not.toHaveText('')
    }
    await expect(popover.locator('[data-tier="request"][data-active="true"]'), `${tag} 默认是请求批准 · board:CheapFirst/permission.menu`).toBeVisible()
    const menuUp = await proveProbe(popover, `${tag} 菜单开着`)
    await walk.snap(`${tag}-01-menu-two-rows`)

    // ② 点一下就切：没有第二张卡，菜单收掉，那颗钮写上字
    await clickOrFail(panel.locator(permissionTier('direct')), `${tag} 点直接生成`)
    await expect(panel.locator(COMPOSER), `${tag} 点一下就切`).toHaveAttribute('data-approval-mode', 'direct')
    await expect(trigger, `${tag} 切完那颗钮写着字 · board:CheapFirst/permission.trigger`).toHaveText(label('permission.direct'))
    await expectAbsent(popover, { provenBy: menuUp, message: `${tag} 菜单收掉` })
    await expectAbsent(card, { provenBy: await proveProbe(panel.locator(COMPOSER), `${tag} 面板在`), message: `${tag} 切档不出第二张卡` })
    await walk.snap(`${tag}-02-direct-on`)

    // ③ 切回来也不问，字收回去
    await clickOrFail(trigger, `${tag} 再打开权限菜单`)
    await clickOrFail(panel.locator(permissionTier('request')), `${tag} 选请求批准`)
    await expect(panel.locator(COMPOSER), `${tag} 切回请求批准不问`).toHaveAttribute('data-approval-mode', 'request')
    await expect(trigger, `${tag} 字收回去`).toHaveText('')
  }

  await runSet({ locale: 'zh-CN', scheme: 'light', tag: 'zh-light' })
  await runSet({ locale: 'en', scheme: 'dark', tag: 'en-dark' })
  expect(walk.fixture.images, '这条走查不提交任何生成').toHaveLength(0)
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await walk.finish(failure)
}
