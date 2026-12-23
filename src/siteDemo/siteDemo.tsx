// 官网活演示的入口：真实的 Nomi 生成页 + 应用自带的示例项目，按脚本自动演示，访客一碰就交给他。
// 舞台与播放器在 kit/，每条演示只是 demos/ 里的一份脚本；?demo=<id> 挑哪一条，?lang= / ?scheme= 定语言与明暗。
import './kit/memoryStorage'
import React from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/fraunces/wght.css'
import '@mantine/notifications/styles.css'
import '../styles/index.css'
import { NomiAppProviders } from '../NomiAppProviders'
import { NomiColorSchemeProvider } from '../theme/NomiColorSchemeProvider'
import { persistColorScheme, primeNomiColorScheme } from '../theme/colorScheme'
import { TooltipProvider } from '../design'
import { DemoPlayer } from './kit/player'
import { DEFAULT_DEMO, DEMOS } from './demos'
import i18n from '../i18n'
import { shouldReduceMotion } from '../design/motion'

const params = new URL(window.location.href).searchParams
const locale = params.get('lang') === 'en' ? 'en' : 'zh-CN'
const schemeParam = params.get('scheme')
const scheme = schemeParam === 'dark' || schemeParam === 'light' ? schemeParam : (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
const script = DEMOS[params.get('demo') ?? DEFAULT_DEMO]
if (!script) throw new Error(`site demo: unknown demo "${params.get('demo')}" (known: ${Object.keys(DEMOS).join(', ')})`)
// 嵌在首页宣传片位时，页面把「看完整宣传片」的文案传进来（见 DemoPlayer 的 filmLabel）。
const filmLabel = params.get('filmLabel') ?? undefined
persistColorScheme(scheme)
primeNomiColorScheme()
await i18n.changeLanguage(locale)

createRoot(document.getElementById('site-demo-root')!).render(
  <NomiColorSchemeProvider>
    <NomiAppProviders>
      {/* 应用外壳给生成页提供的 TooltipProvider：舞台里的生产组件（顶栏切换钮等）要它。 */}
      <TooltipProvider>
        <DemoPlayer script={script} filmLabel={filmLabel} autoplay={!shouldReduceMotion()} />
      </TooltipProvider>
    </NomiAppProviders>
  </NomiColorSchemeProvider>,
)
