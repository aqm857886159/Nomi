// 设计实验室的单独打包配置：画面对照与大屏走查共用，先打包再静态托管。
//
// 沿用正式的 vite.config.ts（插件、别名、分块、样式处理全一样，截到的才是同一套代码）：
// 入口换成 design-lab.html，基线写到 LAB_BUNDLE_DIR，走查传独立临时目录。
// 正式产品的构建配置一个字不动——design-lab.html 照旧不参与正式打包（check-design-lab.mjs 守着）。
import fs from 'node:fs'
import path from 'node:path'
import base from '../../../vite.config.ts'
import { FIRST_FILM_DIR, LAB_BUNDLE_DIR, labFirstFilmAssets } from './labBundle.mjs'
import { REPO_ROOT as repoRoot } from './labStates.mjs'

export default async (env) => {
  const resolved = typeof base === 'function' ? await base(env) : base
  return {
    ...resolved,
    root: repoRoot,
    // 软件自带的图在样张里换成打包产物里的真文件（只在这份配置里，产品配置不带）。
    plugins: [...(resolved.plugins ?? []), labFirstFilmAssets(fs.readdirSync(FIRST_FILM_DIR))],
    // 每趟孤字检查都重打包、重启 preview 和浏览器。仅在这个隔离上下文中缓存本次静态包，
    // 避免 Vite 默认 no-cache 让每个新页面都重新向服务器验证全部资源。
    preview: process.env.NOMI_ORPHAN_PREVIEW === '1'
      ? { ...resolved.preview, headers: { ...resolved.preview?.headers, 'Cache-Control': 'private, max-age=1800' } }
      : resolved.preview,
    build: {
      ...resolved.build,
      outDir: LAB_BUNDLE_DIR,
      emptyOutDir: true,
      rolldownOptions: { ...resolved.build?.rolldownOptions, input: path.join(repoRoot, 'design-lab.html') },
    },
  }
}
