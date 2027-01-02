import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import tailwindConfig from '../../../../tailwind.config'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bundleProduct, openProductPage, type ProductBundle } from '../../../design/productPage.testkit'

// 按下到松开之间钮里的字和图标换了（约价到了、约价撤了），这一下还得算点到。
// Chromium 对「按下时脚下的节点已经不在」的那一下不发 click：没有报错、没有提示，创作者看到的是点了「生成」什么都没发生。
// jsdom 不从按下 / 松开合成 click，量不出这个毛病，必须用真浏览器。

const HOST = `
import React from 'react'; import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom';
import { MantineProvider } from '@mantine/core';
import './src/i18n';
import { ComposerSendButton } from './src/workbench/generationCanvas/nodes/ComposerSendButton';
const price = { credits: '约 0.3 点', unit: 'credits', description: 'price' };
function Scene() {
  const [state, set] = React.useState({ priced: false, label: undefined });
  window.__set = next => flushSync(() => set(next));
  // 产品里这颗钮钉在底栏右端：钮变宽变窄时右边不动。
  return <div style={{ padding: 60, display: 'flex', justifyContent: 'flex-end', width: 300 }}><ComposerSendButton ariaLabel="go" label={state.label}
    cost={state.label ? undefined : state.priced ? price : {}}
    labelCost={state.label && state.priced ? { text: '约 0.3 点', description: 'price' } : undefined}
    onClick={() => { window.__clicks += 1 }} /></div>;
}
window.__clicks = 0;
createRoot(document.getElementById('root')).render(<MantineProvider><Scene /></MantineProvider>);
`

let browser: Awaited<ReturnType<typeof chromium.launch>>
let bundle: ProductBundle
let css: string
beforeAll(async () => {
  bundle = await bundleProduct(HOST)
  css = (await postcss([tailwindcss({ ...tailwindConfig, content: ['src/workbench/generationCanvas/nodes/ComposerSendButton.tsx'] })])
    .process('@tailwind base; @tailwind components; @tailwind utilities;', { from: undefined })).css
  browser = await chromium.launch()
}, 120_000)
afterAll(async () => { await browser?.close() })

describe('生成钮：按住的时候钮里换了东西，这一下仍然算点到', () => {
  it.each([
    ['圆钮，按下后约价到了', { priced: false }, { priced: true }, 'button svg'],
    ['带价药丸，按下后约价撤了', { priced: true }, { priced: false }, 'button svg'],
    ['带字钮，按在价上、按下后约价撤了', { priced: true, label: '生成' }, { priced: false, label: '生成' }, 'button [data-send-cost]'],
  ])('%s', async (_name, before, after, pressOn) => {
    const page = await browser.newPage()
    try {
      await openProductPage(page, { styles: [css], scripts: [bundle] })
      await page.evaluate(next => (window as unknown as { __set: (s: unknown) => void }).__set(next), before)
      const box = (await page.locator(pressOn).boundingBox())!
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      await page.evaluate(next => (window as unknown as { __set: (s: unknown) => void }).__set(next), after)
      await page.mouse.up()
      expect(await page.evaluate(() => (window as unknown as { __clicks: number }).__clicks)).toBe(1)
    } finally { await page.close() }
  }, 60_000)
})
