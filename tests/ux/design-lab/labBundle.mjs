// 画面对照对着**打包产物**跑（2026-11-14）：打包产物放哪、为什么不会进安装包。
//
// 以前截图对着开发服务器跑：开发服务器不打包，实验室顺着引用把几乎整个应用带进来（约 5900 个模块），
// 每开一次页面浏览器逐个取、逐个执行，开页到就绪本机约 1.3 秒、线上 3 核机更慢。打包后是少数几个文件，
// 开页到就绪约 0.3 秒（本机 165 个状态整趟从约 4 分钟降到约 1 分钟，含打包）。
//
// 产物目录在 .tmp/ 下（和 Vite 自己的预打包缓存同一处）：.gitignore 已忽略、package.json 的 build.files
// 只收 dist/ 等，进不了安装包；eslint 也忽略 .tmp/**——gates:contracts 里 lint:ci 排在 check:design-lab 之后，
// 产物放在会被 lint 的位置，压缩过的 js 会报上万条。labBundle.test.mjs 把这三条都钉住。
import path from 'node:path'
import { REPO_ROOT } from './labStates.mjs'

export const LAB_BUNDLE_DIR = path.join(REPO_ROOT, '.tmp', 'design-lab-bundle')

/**
 * 安装包会收进去的顶层位置（package.json 的 build.files 里不带 `!` 的那些模式的第一段）。
 * 只看第一段是故意的：files 里的模式都是「某个顶层目录 /**」或单个文件，第一段就是它会碰的范围。
 */
export function packagedRoots(buildFiles) {
  return buildFiles
    .filter((pattern) => !pattern.startsWith('!'))
    .map((pattern) => pattern.split('/')[0])
    .filter((segment) => segment && !segment.includes('*'))
}

/** 实验室打包目录是否落在会进安装包的位置里（相对仓库根比较）。 */
export function bundleDirIsPackaged(bundleDir, buildFiles, repoRoot = REPO_ROOT) {
  const relative = path.relative(repoRoot, bundleDir).split(path.sep)
  if (relative[0] === '..' || path.isAbsolute(relative.join('/'))) return false
  return packagedRoots(buildFiles).includes(relative[0])
}

// ── 软件自带的图（2026-12-31）──────────────────────────────────────────────────
//
// 软件里 `nomi-local://runtime/first-film/<文件>` 由主进程送图；样张页跑在普通浏览器里，这种地址永远要不到。
// 修在这一处：**只在样张这一次打包里**，把 electron/shared/firstFilm.ts 的地址函数换成打包产物里的真文件
// （Vite 的 `?url`，文件取自 resources/first-film/）。产品的 vite.config.ts、产品组件、firstFilm.ts 本身一个字不动，
// 安装包里还是 nomi-local:// 地址。以后别的样张再用到这几张图，不用各写一份路径。
// 文件清单由 vite.lab.config.mjs 现读目录，不手抄：resources/first-film/ 里多一份，样张就多送一份。

const FIRST_FILM_MODULE = /[\\/]electron[\\/]shared[\\/]firstFilm\.ts$/
/** firstFilm.ts 里拼地址的那一句：换掉它就是换掉全部随包图的出处。找不到就整趟打包报错，不悄悄放过。 */
export const FIRST_FILM_URL_TEMPLATE = '`nomi-local://runtime/${FIRST_FILM_RUNTIME_BUNDLE}/${file}`'

/**
 * 把 firstFilm.ts 的源码改成「先查打包产物里有没有这个文件，没有才退回原地址」。
 * 退回原地址是故意的：真没人送的文件会照旧发出 nomi-local:// 请求，由 labPage.mjs 的请求守卫按地址点名红。
 * @param {string} code firstFilm.ts 原文
 * @param {ReadonlyArray<{ file: string, specifier: string }>} files 文件名与（相对 firstFilm.ts 的）`?url` 引用路径
 */
export function rewriteFirstFilmModule(code, files) {
  if (!code.includes(FIRST_FILM_URL_TEMPLATE)) {
    throw new Error(`实验室打包：electron/shared/firstFilm.ts 里找不到 ${FIRST_FILM_URL_TEMPLATE}，样张换不了随包图的地址——改 tests/ux/design-lab/labBundle.mjs 跟上`)
  }
  const imports = files.map(({ specifier }, index) => `import __labFirstFilm${index} from ${JSON.stringify(`${specifier}?url`)}\n`).join('')
  const table = `const __LAB_FIRST_FILM: Readonly<Record<string, string>> = { ${files.map(({ file }, index) => `${JSON.stringify(file)}: __labFirstFilm${index}`).join(', ')} }\n`
  return `${imports}${table}${code.replace(FIRST_FILM_URL_TEMPLATE, `(__LAB_FIRST_FILM[file] ?? ${FIRST_FILM_URL_TEMPLATE})`)}`
}

/** 随包图所在目录。哪些文件在里面由 vite.lab.config.mjs 现读目录交进来，这里只管改写。 */
export const FIRST_FILM_DIR = path.join(REPO_ROOT, 'resources', 'first-film')

/** 只给 vite.lab.config.mjs 用的 Vite 插件：样张打包里 `firstFilmRuntimeUrl()` 给出真文件地址。 */
export function labFirstFilmAssets(names, dir = FIRST_FILM_DIR) {
  return {
    name: 'nomi-lab-first-film-assets',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0]
      if (!FIRST_FILM_MODULE.test(file)) return null
      const files = [...names].sort().map((name) => ({
        file: name,
        specifier: path.relative(path.dirname(file), path.join(dir, name)).split(path.sep).join('/'),
      }))
      return { code: rewriteFirstFilmModule(code, files), map: null }
    },
  }
}
