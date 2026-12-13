import fs from 'node:fs'
import { createLogger, defineConfig, type ConfigEnv, type Logger, type Plugin, type UserConfig } from 'vite'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { basename, dirname, join, posix, relative, resolve, sep } from 'node:path'
import { CROSS_ORIGIN_ISOLATION_HEADERS } from './electron/shared/crossOriginIsolation'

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

// 包根 package.json 声明的 browser 映射，在包里「只写 type 的小 package.json」管着的子目录里同样生效。
// Vite 给包内相对导入套 browser 映射时只读离导入方最近的 package.json（7.3.5：vite:resolve 的
// tryResolveBrowserMapping → findNearestPackageData；8.4.2 实测同样）。budoux 0.10.5 的 ESM 在 module/ 下，
// 那里另有一个 {"type":"module"}，包根写好的 "./module/dom.js" → "./module/dom-browser.js" 就被跳过，
// 生产包顺带打进只给 node 用的 linkedom 链（约 350KB）。开发服务器的 esbuild 预打包认「最近一个带 browser 字段的
// package.json」，所以开发一直对、生产一直错。这里让生产与开发同一种认法：最近的 package.json 既无 name 也无 browser
// 时，用包根（往上第一个有 name 的）那份映射。只接字符串映射（换文件）；映射成 false 的交还 Vite。
// 复盘：docs/engineering/direction-checks/2026-12-14-renderer-bundle-node-only-deps.md。
// 删除时机：budoux 把映射写进 module/package.json，或 Vite 改成按包根认 browser 映射（升级后先删这段，看渲染包门岗）。
function nomiPackageRootBrowserField(): Plugin {
  const packageJsonIn = new Map<string, { name?: unknown; browser?: unknown } | null>()
  const readPackageJson = (dir: string) => {
    if (!packageJsonIn.has(dir)) {
      const file = join(dir, 'package.json')
      packageJsonIn.set(dir, fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null)
    }
    return packageJsonIn.get(dir) ?? null
  }
  // 从 dir 往上找第一个满足 pick 的 package.json；不越过 node_modules 这一层。
  const findUp = (dir: string, pick: (pkg: { name?: unknown; browser?: unknown }) => boolean) => {
    for (let current = dir; basename(current) !== 'node_modules' && dirname(current) !== current; current = dirname(current)) {
      const pkg = readPackageJson(current)
      if (pkg && pick(pkg)) return { dir: current, pkg }
    }
    return null
  }
  return {
    name: 'nomi-package-root-browser-field',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer || !source.startsWith('.') || !/[\\/]node_modules[\\/]/.test(importer)) return null
      const nearest = findUp(dirname(importer), () => true)
      if (!nearest || nearest.pkg.name !== undefined || nearest.pkg.browser !== undefined) return null
      const root = findUp(dirname(nearest.dir), (pkg) => typeof pkg.name === 'string')
      const browser = root?.pkg.browser
      if (!root || !browser || typeof browser !== 'object') return null
      const wanted = posix.normalize(relative(root.dir, resolve(dirname(importer), source)).split(sep).join('/'))
      const mapped = Object.entries(browser as Record<string, unknown>).find(([key]) => {
        const declared = posix.normalize(key)
        return declared === wanted || declared === `${wanted}.js` || `${declared}.js` === wanted
      })?.[1]
      if (typeof mapped !== 'string') return null
      return this.resolve(join(root.dir, mapped), importer, { ...options, skipSelf: true })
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
  /^JourneyTourController-/,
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
  /^demoProject-/,
  /^generationRunController-/,
  /^journeyTourStore-/,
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

  return {
    base: './',
    cacheDir: resolve(__dirname, '.tmp/vite'),
    customLogger: createNomiLogger(),
    plugins: [nomiStaticAssetPlugin(), nomiPackageRootBrowserField(), nomiDropDeadOrtWasmAsset(), react()],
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
        // 词边界 phraseBoundaries 经 electron/shared 进渲染进程。留在预打包里：渲染依赖棘轮（scripts/viteOptimizeDeps.test.mjs）要求每个
        // 渲染依赖要么预打包、要么在只减不增的「dev 下直接可用」清单里，默认答案是预打包；esbuild 预打包本来就按包根 browser 映射
        // 换成 dom-browser.js。生产构建那一半由上面的 nomiPackageRootBrowserField 补上。
        'budoux',
        // 以下三个经 electron/shared 进渲染进程（boundedCache / releaseNotesDigest / modelVisibleJsonSchema）；闭包扫描补上后按默认做法一并预打包。
        'lru-cache',
        'parse5',
        'zod-to-json-schema',
        '@radix-ui/react-context-menu',
        '@radix-ui/react-hover-card',
        '@radix-ui/react-switch',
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
        'framer-motion',
        'i18next',
        'react-i18next',
        // 外壳 Agent 小球 / 浮窗（ShellAgentHost）：react-rnd 的 ESM 入口再 import 纯 CJS 的 react-draggable，
        // noDiscovery 下漏掉它们，dev 服务器里整个工作台起不来（卡在加载标，CI 画布验收 / 走查全红）。
        'react-rnd',
        'react-reverse-portal',
        'streamdown',
        '@photo-sphere-viewer/core',
        'tailwind-merge',
        'swr',
        'tabbable',
        'three',
        'use-stick-to-bottom',
        // assetLocalization is reachable from the renderer through catalogTaskActions.
        // @xmldom/xmldom is CommonJS, so Vite must prebundle it before the browser
        // requests the module; otherwise the raw CJS file has no DOMParser export.
        '@xmldom/xmldom',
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
      // 只写 .map 文件、产物里不留引用（打包时 package.json 的 build.files 排除 **/*.map，不进安装包）。
      // 用途：scripts/check-renderer-bundle-packages.mjs 按 sourcemap 数渲染包里每个 npm 包的字节，对照提交的清单。
      sourcemap: 'hidden',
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
      plugins: () => [nomiDropDeadOrtWasmAsset()],
    },
  }
})
