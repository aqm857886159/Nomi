import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { bundleProduct, openProductPage } from './productPage.testkit'

// 守卫：纸人闲着的时候一帧都不画。用户 2026-12-27：「小人别再有一直转的计时器」。
// 以前它每 20 秒眨一次眼、做事时耳朵一直扇，角上那颗整天开着就整天在重画。
// 这里在真浏览器里装假时钟走 41 秒：它自己一个属性都不改、一个动画都不挂。
it('纸人不自己动：走过 41 秒没有计时器、没有动画、DOM 一个字不变；换姿势才变一次', async () => {
  const script = await bundleProduct(`
    import React from 'react'; import { createRoot } from 'react-dom/client';
    import { flushSync } from 'react-dom';
    import { NomiAgentFigure } from './src/design/identity';
    const root = createRoot(document.getElementById('root'));
    window.pose = (pose) => flushSync(() => root.render(<NomiAgentFigure place="corner" pose={pose} />));
    window.pose('idle');
  `)
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 400, height: 300 } })
    await page.clock.install()
    await openProductPage(page, { scripts: [script] })
    await page.waitForSelector('[data-nomi-agent-face="idle"]', { state: 'attached', timeout: 5000 })
    await page.evaluate(() => {
      const target = window as unknown as { changes: number }
      target.changes = 0
      new MutationObserver((records) => { target.changes += records.length })
        .observe(document.getElementById('root')!, { subtree: true, attributes: true, childList: true, characterData: true })
    })
    const read = (): Promise<{ changes: number; animations: number }> => page.evaluate(() => ({
      changes: (window as unknown as { changes: number }).changes,
      animations: document.querySelector('[data-nomi-agent-face]')!.getAnimations({ subtree: true }).length,
    }))
    for (const pose of ['idle', 'unread', 'running', 'needs-confirm', 'done', 'failed']) {
      await page.evaluate((next) => (window as unknown as { pose: (pose: string) => void }).pose(next), pose)
      const settled = (await read()).changes
      await page.clock.runFor(41_000)
      expect(await read(), `${pose}：纸人自己动了`).toEqual({ changes: settled, animations: 0 })
    }
    expect((await read()).changes, '换了五次姿势 DOM 一次都没变，说明上面什么也没量到').toBeGreaterThan(0)
  } finally { await browser.close() }
}, 60_000)
