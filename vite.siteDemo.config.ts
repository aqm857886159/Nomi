// 官网活演示的构建：同一份 vite 配置（同样的插件、别名），只把入口换成 site-demo.html，相对路径输出，
// 可以挂在官网任意子路径下。样式表与应用同一份 tailwind 产物，随构建一起拷进输出目录。
import fs from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, mergeConfig, type Plugin, type PluginOption, type UserConfig } from 'vite'
import base from './vite.config'

const TAILWIND_CSS = resolve(__dirname, 'public', 'tailwind.generated.css')
const DESKTOP_ONLY_PLUGINS = new Set(['nomi-current-release-media'])

function withoutDesktopOnlyPlugins(plugins: PluginOption[] | undefined): PluginOption[] | undefined {
  if (!plugins) return plugins
  return plugins.flatMap((plugin): PluginOption[] => {
    if (Array.isArray(plugin)) {
      const filtered = withoutDesktopOnlyPlugins(plugin)
      return filtered && filtered.length > 0 ? [filtered] : []
    }
    if (plugin && typeof plugin === 'object' && 'name' in plugin && DESKTOP_ONLY_PLUGINS.has(String(plugin.name))) {
      return []
    }
    return [plugin]
  })
}

function bundleTailwindCss(): Plugin {
  return {
    name: 'site-demo-tailwind',
    apply: 'build',
    transformIndexHtml: { order: 'post', handler: (html) => html.replace('href="/tailwind.generated.css"', 'href="./tailwind.generated.css"') },
    generateBundle() {
      if (!fs.existsSync(TAILWIND_CSS)) throw new Error('site demo: public/tailwind.generated.css missing — run node scripts/build-tailwind.mjs first')
      this.emitFile({ type: 'asset', fileName: 'tailwind.generated.css', source: fs.readFileSync(TAILWIND_CSS) })
    },
  }
}

export default defineConfig(async (env) => {
  const resolved = (typeof base === 'function' ? await base(env) : base) as UserConfig
  // 官网活演示不需要桌面端「新版本亮点」媒体，过滤 nomi-current-release-media 免得混进 marketing/assets/demo/。
  const baseWithoutDesktopOnly: UserConfig = { ...resolved, plugins: withoutDesktopOnlyPlugins(resolved.plugins) }
  return mergeConfig(baseWithoutDesktopOnly, {
    base: './',
    publicDir: false,
    plugins: [bundleTailwindCss()],
    build: {
      outDir: process.env.SITE_DEMO_OUT ?? resolve(__dirname, 'marketing', 'assets', 'demo'),
      emptyOutDir: true,
      rolldownOptions: { input: { 'site-demo': resolve(__dirname, 'site-demo.html') } },
    },
  })
})
