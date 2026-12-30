import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import tailwindcss from 'tailwindcss'
import { tryFrameFilms } from './scripts/marketing/html-scan.mjs'
import { CALCULATOR_CATALOG, CALCULATOR_CHECKED } from './scripts/marketing/prices.mjs'
import { assertBrowserChunk, forbiddenModule } from './scripts/marketing/web-demo-bundle-policy'

function browserOnly(): Plugin {
  return {
    name: 'nomi-demo-browser-only',
    enforce: 'pre',
    resolveId(id) {
      if (forbiddenModule(id)) this.error('Desktop import in web demo: ' + id)
      // Recorded answers contain no code fences. Exclude the optional highlighter and language packs.
      if (id === '@streamdown/code') return '\0demo-no-code'
    },
    load(id) {
      if (id === '\0demo-no-code') return 'export const createCodePlugin = () => undefined'
    },
    generateBundle(_, output) {
      for (const chunk of Object.values(output)) {
        if (chunk.type === 'chunk') assertBrowserChunk([...chunk.moduleIds, ...chunk.imports, ...chunk.dynamicImports], chunk.code)
      }
    },
  }
}

export default defineConfig(async () => {
  const react = (await import('@vitejs/plugin-react')).default
  const { videos, images } = CALCULATOR_CATALOG
  const films = tryFrameFilms(__dirname)
  return {
    root: resolve(__dirname, 'src/webDemo'),
    publicDir: false,
    base: './',
    plugins: [browserOnly(), react()],
    define: { __DEMO_PRICES__: JSON.stringify({ checked: CALCULATOR_CHECKED, videos, images }) },
    css: { postcss: { plugins: [tailwindcss(resolve(__dirname, 'tailwind.config.ts'))] } },
    resolve: {
      dedupe: ['react', 'react-dom', 'scheduler', 'use-sync-external-store', 'three'],
      alias: [{ find: /^@tabler\/icons-react$/, replacement: resolve(__dirname, 'src/vendor/tablerIcons.ts') }],
    },
    build: {
      outDir: resolve(__dirname, 'dist/webDemo'),
      assetsInlineLimit: 0,
      rollupOptions: {
        output: {
          onlyExplicitManualChunks: true,
          assetFileNames({ originalFileNames }) {
            const film = films.find(({ source }) => originalFileNames.some(file => resolve(__dirname, 'src/webDemo', file) === source))
            return film?.asset ?? 'assets/[name]-[hash].[ext]'
          },
          manualChunks(id: string) {
            if (id.includes('/node_modules/three/')) return 'three'
          },
        },
      },
    },
    worker: { format: 'es', plugins: () => [browserOnly()] },
  }
})
