// 随包那条片子的两下：点开到光标在字里；一次换进三张手机照片到画面换好。
// 每一次都从头来：先把上一次那份项目删掉，量到的是新建一份、把素材放进项目、打开，不是再开一次旧的。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { cleanupTestTemp, makeTempDir } from '../../../scripts/_test-temp.mjs'
import { leaveProjectIfOpen, openFirstFilm } from '../../ux/_shell.mjs'
import { FIRST_FILM_SEED_KEY } from '../../../electron/shared/firstFilm.ts'
import { armResponse, takeResponse } from './responseTimer.mjs'

export const FIRST_FILM_SCENARIOS = Object.freeze(['first-film-open', 'first-film-swap-photos'])

let photos = null
/** 三张 1200 万像素的照片，和手机拍出来的一样大（4032x3024）。造照片不算进读数。 */
function phonePhotos() {
  if (photos) return photos
  const root = makeTempDir('nomi-perf-photos-')
  process.once('exit', () => cleanupTestTemp(root))
  const ffmpeg = createRequire(import.meta.url)('ffmpeg-static')
  photos = [0, 120, 240].map((hue, index) => {
    const file = path.join(root, `IMG_${1001 + index}.jpg`)
    execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=4032x3024', '-vf', `hue=h=${hue},noise=alls=12:allf=t`, '-frames:v', '1', '-q:v', '3', file])
    return file
  })
  const bytes = photos.map((file) => fs.statSync(file).size)
  if (bytes.some((size) => size < 1_000_000)) throw new Error(`照片太小，不像手机拍的：${bytes}`)
  return photos
}

async function freshFilm(page) {
  await leaveProjectIfOpen(page, '量之前回项目库')
  await page.evaluate(async (seedKey) => {
    const { projects } = window.nomiDesktop
    for (const project of await projects.list()) if (project.seedKey === seedKey) await projects.delete(project.id, 'unbind')
  }, FIRST_FILM_SEED_KEY)
}

export async function firstFilm(page, scenario, ctx) {
  await freshFilm(page)
  const swapping = scenario === 'first-film-swap-photos'
  if (!swapping) {
    await armResponse(page, { trigger: 'click', predicate: 'firstFilmWriting' })
    await ctx.startWindow(page)
    await openFirstFilm(page)
    const { ms } = await takeResponse(page)
    const raw = await ctx.stopWindow(page)
    return { raw, responseMs: ms, path: 'library → bundled film: new project, media copied in, caret in the last line' }
  }
  const files = phonePhotos()
  await openFirstFilm(page)
  const line = page.locator('[data-preview-text="editing"]')
  await line.waitFor()
  await line.fill('天冷了 进来喝杯热的')
  await page.keyboard.press('Enter')
  await page.locator('[data-film-hint="photos"]').waitFor()
  await armResponse(page, { trigger: 'change', predicate: 'firstFilmPhotosIn', arg: files.length })
  await ctx.startWindow(page)
  await page.locator('[data-film-hint] input[type="file"]').setInputFiles(files)
  const { ms } = await takeResponse(page)
  const raw = await ctx.stopWindow(page)
  return { raw, responseMs: ms, path: 'choose 3 phone photos (4032x3024 JPEG) → 3 clips replaced, photo painted' }
}
