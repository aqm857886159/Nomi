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

/** 主图在节点里，铺开的网格只放另一版。两次任务可能返回相同素材，不能拿 URL 当版本身份。 */
export async function expectFinalVersionCards(node, locale, { message, sampleTaskId, finalTaskId, primary = 2 }) {
  const other = primary === 2 ? 1 : 2
  const nodeId = await node.getAttribute('data-id')
  const card = node.locator(`[data-version-grid="${nodeId}"] [data-version-card]`)
  await expect(card, message).toHaveCount(1)
  await expect(card, message).toHaveAttribute('data-version-card', String(other))
  await expect(card, message).toBeVisible()
  await expect(card, message).not.toHaveAttribute('data-primary', 'true')
  const versions = await node.evaluate(el => {
    const current = window.__nomiCanvasStore.getState().nodes.find(n => n.id === el.dataset.id)
    const sample = current.history.find(item => item.versionNo === 1)
    const final = current.history.find(item => item.versionNo === 2)
    const extras = final?.provenance?.params?.extras
    return {
      ids: [sample?.id, final?.id], tasks: [sample?.taskId, final?.taskId],
      mode: extras?.archetype?.modeId, source: extras?.draft_task_id,
      active: current.result?.id, version: current.result?.versionNo,
    }
  })
  expect(versions.ids, message).toEqual([expect.stringMatching(/\S/), expect.stringMatching(/\S/)])
  expect(versions.ids[0], message).not.toBe(versions.ids[1])
  expect(versions.tasks, message).toEqual([sampleTaskId, finalTaskId])
  expect(versions.mode, message).toBe('sample-final')
  expect(versions.source, message).toBe(sampleTaskId)
  expect(versions.version, message).toBe(primary)
  expect(versions.active, message).toBe(versions.ids[primary - 1])
  await expect(card, message).toHaveAttribute('data-version-identity', versions.ids[other - 1])
  const label = other === 2 ? uiText(locale, 'generationCommon.sample.finalLabel')
    : uiTextWith(locale, 'generationCommon.versionCards.versionShort', { n: 1 })
  await expect(card.locator('[data-version-card-number]'), message).toHaveText(label)

  // 静止时可能只有独立封面。延迟挂载期间，旧封面或上一次的 video 不算新主图。
  await expect.poll(() => node.evaluate((el, id) => {
    const current = window.__nomiCanvasStore.getState().nodes.find(n => n.id === el.dataset.id)
    const result = current?.history.find(item => item.id === id)
    if (!result?.url || current.result?.id !== id || current.result.url !== result.url || current.result.taskId !== result.taskId) return false
    const preview = el.querySelector('.generation-canvas-v2-node__preview')
    if (!preview) return false
    const media = preview.querySelectorAll('video[data-node-preview-video], img[data-node-video-poster]')
    const visible = [...media].filter(item => item.clientWidth > 0 && item.clientHeight > 0
      && item.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
    return visible.length > 0 && visible.every(item => item instanceof HTMLVideoElement
      ? item.getAttribute('src') === result.url && item.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
      : item.getAttribute('src') === result.thumbnailUrl && item.naturalWidth > 0)
  }, versions.active), { message: `${message}：主预览显示第 ${primary} 版` }).toBe(true)
  return versions.ids
}
