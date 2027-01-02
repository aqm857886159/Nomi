import fs from 'node:fs'
import { marked } from 'marked'
import { digestReleaseNotesHtml } from './electron/shared/releaseNotesDigest'
import { releaseShowcaseSchema, showcaseAssets } from './electron/shared/releaseShowcase'
import { withReleaseShowcase } from './electron/shared/updateReminder'
import { createLogger, defineConfig, type ConfigEnv, type Logger, type Plugin, type UserConfig } from 'vite'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { CROSS_ORIGIN_ISOLATION_HEADERS } from './electron/shared/crossOriginIsolation'
import { imglyWorkerViews } from './scripts/imglyWorkerViews'

const NOMI_TAILWIND_CSS_PATH = '/tailwind.generated.css'
const NOMI_TAILWIND_CSS_FILE = resolve(__dirname, 'public', 'tailwind.generated.css')

function nomiStaticAssetPlugin(): Plugin {
  return {
    name: 'nomi-static-assets',
    configureServer(server) {
      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const url = req.url?.split('?')[0] ?? ''
        if (url === NOMI_TAILWIND_CSS_PATH) {
          fs.readFile(NOMI_TAILWIND_CSS_FILE, (error, css) => {
            if (error) {
              next()
              return
            }
            res.statusCode = 200
            res.setHeader('content-type', 'text/css; charset=utf-8')
            res.setHeader('cache-control', 'no-cache')
            res.end(css)
          })
          return
        }
        next()
      })
    },
  }
}

// onnxruntime-web 自带一句 `new URL("ort-wasm-simd-threaded.jsep.wasm", import.meta.url)`
// 作为「调用方没设 wasmPaths 时」的兜底路径。Vite 认得这个模式，会把那份 22.8MiB 的 .wasm
// 当静态资产 emit 进 dist/ 并打进安装包。
//
// 但这条兜底在 Nomi 里永远走不到。onnxruntime-web 有**两个受控入口**，两个都在
// InferenceSession.create 之前显式设 ort.env.wasm.wasmPaths：
//   ① 抠图：@imgly/background-removal 在 createOnnxSession 里无条件指向自己的 CDN
//      （node_modules/@imgly/background-removal/dist/index.mjs:1017-1021）；
//   ② 深度视频节点的推理 worker：指向 nomi-local://runtime/ort/（主进程按白名单伺服
//      随包 node_modules 里那一份，见 electron/protocol/localRuntimeAssets.ts）——
//      打包态渲染层是 file://，对 file: 的 fetch 一律跨源拒绝，所以它也不能用这条兜底。
// 两处兜底都以 `!wasmPaths` 为前提，故对两个入口都是死代码——我们为一份运行时永不读取的
// 文件付了 22.8MiB 包体。
//
// 这里把该表达式换成同类型的字符串常量：Vite 不再认出资产引用、不再 emit .wasm，
// 而万一将来有人绕开 @imgly 直接用 ort 且不设 wasmPaths，取到的是这个显式路径而不是
// 一个静默的坏 URL——失败会说人话，不会退化成「模型莫名加载不出来」。
// 守卫：src/lib/removeBackgroundBundle.test.ts 逐个入口断言「create 之前设了 wasmPaths」；
// 任何一个入口不再自设，那条测试先红，提醒把这个插件撤掉。新增第三个 ort 入口时
// 必须同时在那份测试里登记，否则这个插件会从「删死代码」变成「删活代码」。
const ORT_DEAD_WASM_FALLBACK = 'new URL("ort-wasm-simd-threaded.jsep.wasm",import.meta.url).href'

function nomiDropDeadOrtWasmAsset(): Plugin {
  return {
    name: 'nomi-drop-dead-ort-wasm-asset',
    apply: 'build',
    enforce: 'pre',
    transform(code: string, id: string) {
      if (!id.includes('onnxruntime-web')) return null
      if (!code.includes(ORT_DEAD_WASM_FALLBACK)) return null
      return {
        code: code.split(ORT_DEAD_WASM_FALLBACK).join('"ort-wasm-simd-threaded.jsep.wasm"'),
        map: null,
      }
    },
  }
}

function isKnownDevDependencyWarning(message: string): boolean {
  return (
    message.includes('The above dynamic import cannot be analyzed by Vite') && message.includes('react-router-dom.js')
  )
}

function createNomiLogger(): Logger {
  const logger = createLogger()
  const warn = logger.warn.bind(logger)
  logger.warn = (message, options) => {
    if (typeof message === 'string' && isKnownDevDependencyWarning(message)) return
    warn(message, options)
  }
  return logger
}

function createManualChunks(id: string): string | undefined {
  const normalizedId = id.replace(/\\/g, '/')

  if (
    normalizedId.includes('vite/preload-helper') ||
    normalizedId.includes('commonjsHelpers') ||
    normalizedId.includes('/node_modules/@babel/runtime/helpers/') ||
    normalizedId.includes('/node_modules/@babel/helpers/') ||
    normalizedId.includes('/node_modules/tslib/')
  ) {
    return 'runtime-vendor'
  }
  if (
    normalizedId.includes('/node_modules/react/') ||
    normalizedId.includes('/node_modules/react-dom/') ||
    normalizedId.includes('/node_modules/scheduler/') ||
    normalizedId.includes('/node_modules/use-sync-external-store/')
  ) {
    return 'react-vendor'
  }
  if (normalizedId.includes('/node_modules/zustand/') || normalizedId.includes('/node_modules/immer/') || normalizedId.includes('/node_modules/zundo/')) {
    return 'state-vendor'
  }
  if (normalizedId.includes('/node_modules/clsx/') || normalizedId.includes('/node_modules/tailwind-merge/')) {
    return 'ui-vendor'
  }
  if (normalizedId.includes('/node_modules/@photo-sphere-viewer/core/')) {
    return 'panorama-vendor'
  }
  if (
    normalizedId.includes('/node_modules/prosemirror-') ||
    normalizedId.includes('/node_modules/orderedmap/') ||
    normalizedId.includes('/node_modules/w3c-keyname/')
  ) {
    return 'prosemirror-vendor'
  }
  if (normalizedId.includes('/node_modules/@tiptap/') || normalizedId.includes('/node_modules/@prosemirror')) {
    return 'tiptap-vendor'
  }
  if (
    normalizedId.includes('/node_modules/streamdown/') ||
    normalizedId.includes('/node_modules/remark-') ||
    normalizedId.includes('/node_modules/rehype-') ||
    normalizedId.includes('/node_modules/unified/') ||
    normalizedId.includes('/node_modules/mdast-') ||
    normalizedId.includes('/node_modules/hast-')
  ) {
    return 'markdown-vendor'
  }
  if (normalizedId.includes('/node_modules/three/')) return 'three-vendor'
  if (
    normalizedId.includes('/node_modules/@react-three/') ||
    normalizedId.includes('/node_modules/three-stdlib/') ||
    normalizedId.includes('/node_modules/tunnel-rat/') ||
    normalizedId.includes('/node_modules/suspend-react/')
  ) {
    return 'r3f-vendor'
  }
  if (normalizedId.includes('/src/ui/stats/')) return 'app-stats'
  if (normalizedId.includes('/src/api/')) return 'app-api'
  return undefined
}

const DEFERRED_MODULE_PRELOAD_PATTERNS: RegExp[] = [
  /^AssetLibraryPanel-/,
  /^BaseGenerationNode-/,
  /^BatchPlanOverlay-/,
  /^CameraMoveCaptureHost-/,
  /^CanvasAssistantPanel-/,
  /^Model3DViewer-/,
  /^NodeGenerationComposer-/,
  /^PanoramaViewer-/,
  /^PromptLibraryPanel-/,
  /^SkillLibraryPanel-/,
  /^SpendConfirmDialog-/,
  /^StagingCaptureHost-/,
  /^TextDocumentNode-/,
  /^WhiteboardCardBody-/,
  /^applyCanvasToolCall-/,
  /^cameraMove/,
  /^generationRunController-/,
  /^panorama-vendor-/,
  /^prosemirror-vendor-/,
  /^r3f-vendor-/,
  /^three-vendor-/,
  /^tiptap-vendor-/,
]

function shouldDeferModulePreload(dep: string): boolean {
  const fileName = dep.split('/').pop() ?? dep
  if (!fileName.endsWith('.js')) return false
  return DEFERRED_MODULE_PRELOAD_PATTERNS.some((pattern) => pattern.test(fileName))
}

export default defineConfig(async ({ command, mode }: ConfigEnv): Promise<UserConfig> => {
  const react = (await import('@vitejs/plugin-react')).default

  if (command === 'build' && mode !== 'production') {
    throw new Error(`[nomi] Dev build is disabled. Use \`vite build --mode production\` (current mode: ${mode}).`)
  }

  // Ship only this version. About and manual upgrades must work without GitHub or a pending download.
  const version: string = JSON.parse(fs.readFileSync(resolve(__dirname, 'package.json'), 'utf8')).version
  const notesDir = resolve(__dirname, 'docs/release-notes')
  const stem = resolve(notesDir, `v${version}`)
  const manifest = fs.existsSync(stem + '.showcase.json')
    ? releaseShowcaseSchema.parse(JSON.parse(fs.readFileSync(stem + '.showcase.json', 'utf8')))
    : undefined
  if (manifest && (manifest.version !== version || manifest.preview)) throw new Error('Replace the showcase preview before packaging')
  const markdown = !manifest && fs.existsSync(stem + '.md') ? fs.readFileSync(stem + '.md', 'utf8') : ''
  const notes = manifest ? withReleaseShowcase([], version, manifest)[0]
    : digestReleaseNotesHtml(marked.parse(markdown, { async: false }), version)
  const releaseMedia: Plugin = {
    name: 'nomi-current-release-media',
    apply: 'build',
    buildStart() {
      if (!manifest) return
      for (const file of showcaseAssets(manifest)) {
        this.emitFile({ type: 'asset', fileName: `docs/release-notes/${file}`, source: fs.readFileSync(resolve(notesDir, file)) })
      }
    },
  }
  return {
    define: { __NOMI_RELEASE__: JSON.stringify(notes) },
    base: './',
    cacheDir: resolve(__dirname, '.tmp/vite'),
    customLogger: createNomiLogger(),
    plugins: [releaseMedia, nomiStaticAssetPlugin(), nomiDropDeadOrtWasmAsset(), react()],
    resolve: {
      dedupe: ['react', 'react-dom', 'scheduler', 'use-sync-external-store', 'three'],
      alias: [
        {
          find: /^react$/,
          replacement: resolve(__dirname, 'node_modules/react/index.js'),
        },
        {
          find: /^react\/jsx-runtime$/,
          replacement: resolve(__dirname, 'node_modules/react/jsx-runtime.js'),
        },
        {
          find: /^react\/jsx-dev-runtime$/,
          replacement: resolve(__dirname, 'node_modules/react/jsx-dev-runtime.js'),
        },
        {
          find: /^react-dom$/,
          replacement: resolve(__dirname, 'node_modules/react-dom/index.js'),
        },
        {
          find: /^react-dom\/client$/,
          replacement: resolve(__dirname, 'node_modules/react-dom/client.js'),
        },
        {
          find: /^three$/,
          replacement: resolve(__dirname, 'node_modules/three'),
        },
        {
          find: /^@tabler\/icons-react$/,
          replacement: resolve(__dirname, 'src/vendor/tablerIcons.ts'),
        },
      ],
    },
    server: {
      port: 5273,
      host: true,
      cors: true,
      // COOP/COEP 跨源隔离默认关：它会卡死 Playwright CDP 握手（R13 走查全挂的真根因）。
      // 仅 ONNX 多线程推理需要时显式开 NOMI_DEV_CROSS_ORIGIN_ISOLATION=1；头与模式和主进程同一份定义。
      headers: process.env.NOMI_DEV_CROSS_ORIGIN_ISOLATION === '1' ? { ...CROSS_ORIGIN_ISOLATION_HEADERS } : undefined,
      hmr: process.env.NOMI_DISABLE_VITE_HMR === '1' ? false : undefined,
      fs: {
        allow: [resolve(__dirname)],
      },
    },
    optimizeDeps: {
      entries: ['index.html', 'src/dev/optimizeDepsEntry.ts'],
      force: command === 'serve' && process.env.NOMI_FORCE_VITE_OPTIMIZE_DEPS === '1',
      noDiscovery: true,
      holdUntilCrawlEnd: false,
      esbuildOptions: {
        minify: true,
        sourcemap: false,
      },
      include: [
        'react',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'react-dom',
        'react-dom/client',
        'react-router-dom',
        'diff',
        '@radix-ui/react-context-menu',
        '@radix-ui/react-hover-card',
        '@floating-ui/dom',
        '@floating-ui/react',
        '@fluentui/priority-overflow',
        '@mantine/core',
        '@mantine/modals',
        '@mantine/notifications',
        '@xmldom/xmldom',
        '@react-three/drei',
        '@react-three/fiber',
        '@react-three/fiber > react-reconciler',
        '@react-three/fiber > react-reconciler/constants',
        '@tanstack/react-virtual',
        '@xyflow/react',
        '@tiptap/core',
        '@tiptap/extension-placeholder',
        '@tiptap/extension-highlight',
        '@tiptap/extension-list',
        '@tiptap/extension-table',
        '@tiptap/react',
        '@tiptap/starter-kit',
        '@tiptap/suggestion',
        // 富文本内核直接从这些 @tiptap/pm 子路径引 ProseMirror（persistentSelection.ts 用 pm/view+pm/state，
        // 内核 model 归一用 pm/model）。必须与上面的 @tiptap/starter-kit 一起进同一次 esbuild 预打包，
        // 让 prosemirror-* 在优化图里被去重成单实例；漏掉任一条都会让该子路径走未优化的独立 ESM，
        // 与预打包里的实例分裂，触发创作区 Decoration 崩溃（见 resolve.dedupe 注释）。
        '@tiptap/pm/view',
        '@tiptap/pm/state',
        '@tiptap/pm/model',
        '@xmldom/xmldom',
        'clsx',
        'fast-deep-equal',
        'framer-motion',
        'i18next',
        'react-i18next',
        // 波形一次只解一个文件用它排队；它是纯 CJS，漏掉它 dev 服务器和设计实验室整页起不来。
        'p-limit',
        // electron/shared/* 被渲染层相对路径值导入（retryPolicy.ts → p-retry、boundedCache.ts → lru-cache、
        // releaseNotesDigest.ts → parse5）；p-retry 4.x 是纯 CJS，noDiscovery 下漏掉它 dev 工作台与设计实验室整页起不来。
        'lru-cache',
        'p-retry',
        'parse5',
        // 外壳 Agent 小球 / 浮窗（ShellAgentHost）：react-rnd 的 ESM 入口再 import 纯 CJS 的 react-draggable，
        // noDiscovery 下漏掉它们，dev 服务器里整个工作台起不来（卡在加载标，CI 画布验收 / 走查全红）。
        'react-rnd',
        'react-reverse-portal',
        // 导出前存素材限并发（timelineMedia.ts）用它；3.x 是纯 CJS，不预打包 dev 下整个工作台起不来。
        'p-limit',
        'streamdown',
        '@photo-sphere-viewer/core',
        'tailwind-merge',
        'swr',
        // 子路径要单列：不列就绕过上面那份预打包，另起一份缓存。
        'swr/immutable',
        'swr/subscription',
        'tabbable',
        'three',
        'use-stick-to-bottom',
        // assetLocalization is reachable from the renderer through catalogTaskActions.
        // @xmldom/xmldom is CommonJS, so Vite must prebundle it before the browser
        // requests the module; otherwise the raw CJS file has no DOMParser export.
        '@xmldom/xmldom',
        'p-limit',
        'zod',
        'zundo',
        'zustand/vanilla',
        'zustand',
        'zustand/middleware',
        'zustand/middleware/immer',
        'zustand/traditional',
      ],
    },
    build: {
      outDir: resolve(__dirname, 'dist'),
      emptyOutDir: true,
      // macOS CI 会在写完产物后并发 gzip 统计时耗尽堆。保留原始体积和大块告警。
      reportCompressedSize: false,
      modulePreload: {
        resolveDependencies(_filename: string, deps: string[]) {
          return deps.filter((dep) => !shouldDeferModulePreload(dep))
        },
      },
      commonjsOptions: {
        include: [/node_modules/],
        transformMixedEsModules: true,
      },
      rollupOptions: {
        output: {
          manualChunks: createManualChunks,
        },
      },
    },
    worker: {
      format: 'es',
      // worker 是独立的 Rollup 构建：顶层 plugins 不会自动进来，而 onnxruntime-web 的
      // 两个入口（抠图 worker、深度视频推理 worker）都在 worker 链上，
      // 所以摘死 wasm 的插件必须挂在这里。
      plugins: () => [nomiDropDeadOrtWasmAsset(), imglyWorkerViews()],
    },
  }
})
