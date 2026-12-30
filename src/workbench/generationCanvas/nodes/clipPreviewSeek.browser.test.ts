import { chromium } from 'playwright'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { beforeAll, expect, it } from 'vitest'
import tailwindConfig from '../../../../tailwind.config'
import { bundleProduct, openProductPage } from '../../../design/productPage.testkit'

const harness = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import ClipNodePreview from './src/workbench/generationCanvas/nodes/ClipNodePreview'
import { clipNodeTimeline } from './src/workbench/generationCanvas/nodes/clipNodeModel'
import './src/i18n'

const timeline = clipNodeTimeline({ nodeRole: 'clip', sourceNodeIds: ['still'], clips: [
  { id: 'still', type: 'image', label: 'still', url: '', durationSeconds: 1200, trimStart: 0, trimEnd: 1200 },
] }, 30)
function Case() {
  const [frame, seek] = React.useState(17999)
  return <ClipNodePreview timeline={timeline} playheadFrame={frame} playing={false}
    onPlayheadChange={seek} onPlayingChange={() => {}} onClose={() => {}} />
}
createRoot(document.getElementById('root')).render(<MantineProvider env="test"><Case /></MantineProvider>)
`

let script: Awaited<ReturnType<typeof bundleProduct>>
let styles: string
beforeAll(async () => {
  const [product, css] = await Promise.all([
    bundleProduct(harness),
    postcss([tailwindcss({ ...tailwindConfig, content: [
      'src/workbench/generationCanvas/nodes/ClipNodePreview.tsx', 'src/design/*.tsx',
    ] })]).process('@tailwind base; @tailwind utilities;', { from: undefined }),
  ])
  script = product
  styles = css.css
})

it('keeps the scrubber fixed when a single right-arrow step crosses 10 minutes', async () => {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 700, height: 720 } })
    await page.route('**/*', route => route.abort())
    await openProductPage(page, { styles: [styles], scripts: [script] })
    const panel = page.getByTestId('clip-node-preview')
    const seek = panel.getByRole('slider')
    expect(await seek.inputValue()).toBe('17999')
    expect(await panel.textContent()).toContain('9:59.97 / 20:00.00')
    const before = await seek.boundingBox()
    expect(before?.width).toBeGreaterThan(0)
    await seek.press('ArrowRight')
    await expect.poll(() => panel.textContent()).toContain('10:00.00 / 20:00.00')
    expect(await seek.inputValue()).toBe('18000')
    expect(await seek.boundingBox()).toEqual(before)
  } finally {
    await browser.close()
  }
})
