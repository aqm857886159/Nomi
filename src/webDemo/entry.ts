import { canMount, connectControls, isolateFrame } from './boundary'
import type { PublicPrices } from './pricing'

declare const __DEMO_PRICES__: PublicPrices

// Dedicated same-origin iframe. The page sends { type: 'nomi-try', command: 'go', step: 'price' }
// or command 'next' / 'send'. No arbitrary bridge methods or payloads cross this boundary.
async function start() {
  const parent = window.parent
  const locale = new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'zh-CN'
  const report = (event: string, detail?: unknown) => {
    if (parent !== window) parent.postMessage({ type: 'nomi-try', event, detail }, location.origin)
  }
  const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)
  if (!canMount(parent.innerWidth, mobile)) return report('poster')
  isolateFrame(window)
  const { mountWebDemo } = await import('./mount')
  // Loading the workbench initializes i18n with the browser language. Keep the frame in the requested locale.
  document.documentElement.lang = locale
  const tour = await mountWebDemo(locale, __DEMO_PRICES__, report)
  connectControls(window, tour)
  report('ready')
}

void start().catch(() => {
  if (window.parent !== window) window.parent.postMessage({ type: 'nomi-try', event: 'failed' }, location.origin)
})
