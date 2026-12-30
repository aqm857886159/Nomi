// 实验室打包产物进不了安装包（2026-11-14）：目录不在 package.json build.files 收的任何顶层位置里，
// 也在 .gitignore 和 eslint 的忽略里。谁把 LAB_BUNDLE_DIR 挪进 dist/ 之类会打包的位置，这里先红。
import fs from 'node:fs'
import path from 'node:path'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'
import { FIRST_FILM_FILE_NAMES } from '../../../electron/shared/firstFilm'
import { FIRST_FILM_DIR, FIRST_FILM_URL_TEMPLATE, LAB_BUNDLE_DIR, bundleDirIsPackaged, labFirstFilmAssets, packagedRoots, rewriteFirstFilmModule } from './labBundle.mjs'
import { REPO_ROOT } from './labStates.mjs'

const buildFiles = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')).build.files

describe('实验室打包产物的位置', () => {
  it('不在安装包会收的位置里', () => {
    expect(packagedRoots(buildFiles)).toContain('dist')
    expect(bundleDirIsPackaged(LAB_BUNDLE_DIR, buildFiles)).toBe(false)
  })

  it('判据本身会红：挪进 dist/ 或 resources/ 就判成会进安装包', () => {
    expect(bundleDirIsPackaged(path.join(REPO_ROOT, 'dist', 'design-lab'), buildFiles)).toBe(true)
    expect(bundleDirIsPackaged(path.join(REPO_ROOT, 'resources', 'lab'), buildFiles)).toBe(true)
  })

  it('目录被 git 忽略，打出来的东西不会被误提交', () => {
    const top = path.relative(REPO_ROOT, LAB_BUNDLE_DIR).split(path.sep)[0]
    const ignore = fs.readFileSync(path.join(REPO_ROOT, '.gitignore'), 'utf8').split('\n').map((line) => line.trim())
    expect(ignore).toContain(`${top}/`)
  })

  it('目录被 eslint 忽略：lint:ci 在门岗链里排在截图比对之后，不会去扫压缩过的产物', async () => {
    const eslint = new ESLint({ cwd: REPO_ROOT })
    expect(await eslint.isPathIgnored(path.join(LAB_BUNDLE_DIR, 'assets', 'design-lab.js'))).toBe(true)
    expect(await eslint.isPathIgnored(path.join(REPO_ROOT, 'tests', 'ux', 'design-lab', 'labBundle.mjs'))).toBe(false)
  })

  it('画面对照那一趟真的对着这个目录托管（打包和托管用同一份配置）', () => {
    const config = fs.readFileSync(path.join(REPO_ROOT, 'tests/ux/design-lab/playwright.config.mjs'), 'utf8')
    expect(config).toMatch(/vite build --config tests\/ux\/design-lab\/vite\.lab\.config\.mjs/)
    expect(config).toMatch(/vite preview --config tests\/ux\/design-lab\/vite\.lab\.config\.mjs/)
    expect(config).toMatch(/reuseExistingServer: false/)
    expect(config).not.toMatch(/npx vite --host/)
  })
})

describe('样张里软件自带的图', () => {
  const firstFilmPath = path.join(REPO_ROOT, 'electron/shared/firstFilm.ts')
  const run = (id) => labFirstFilmAssets(FIRST_FILM_FILE_NAMES).transform(fs.readFileSync(firstFilmPath, 'utf8'), id)

  it('firstFilm.ts 真身被改写：每个随包文件都有真文件引用，原地址只留作兜底', () => {
    const out = run(firstFilmPath).code
    for (const name of FIRST_FILM_FILE_NAMES) expect(fs.existsSync(path.join(FIRST_FILM_DIR, name)), `${name} 在 resources/first-film/ 里`).toBe(true)
    for (const name of FIRST_FILM_FILE_NAMES) expect(out, name).toContain(`../../resources/first-film/${name}?url`)
    expect(out).toContain(`(__LAB_FIRST_FILM[file] ?? ${FIRST_FILM_URL_TEMPLATE})`)
  })

  it('别的模块不碰', () => {
    expect(labFirstFilmAssets([]).transform('x', path.join(REPO_ROOT, 'src/main.tsx'))).toBeNull()
  })

  it('firstFilm.ts 改了拼地址的写法，打包当场报错而不是悄悄放过', () => {
    expect(() => rewriteFirstFilmModule('export const firstFilmRuntimeUrl = (file) => file', [])).toThrow(/找不到/)
  })

  it('产品打包配置一个字不带它（样张代码不进安装包）', () => {
    expect(fs.readFileSync(path.join(REPO_ROOT, 'vite.config.ts'), 'utf8')).not.toMatch(/labFirstFilmAssets|design-lab/)
    expect(fs.readFileSync(path.join(REPO_ROOT, 'tests/ux/design-lab/vite.lab.config.mjs'), 'utf8')).toMatch(/labFirstFilmAssets\(fs\.readdirSync\(FIRST_FILM_DIR\)\)/)
  })

  it('样张里不再手写这几张图的路径', () => {
    expect(fs.readFileSync(path.join(REPO_ROOT, 'src/devlab/designLab/videoNodeNext/videoNodeNextFixtures.ts'), 'utf8')).not.toMatch(/resources\/first-film/)
  })
})
