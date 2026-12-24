// 真窗口走查：第一次打开的人跟着新手引导走到「排进时间轴」那一步，时间轴上真有示例片的 8 镜，按顺序排好。
// 以前自动排那一步每次都没成、只在日志里留一行：讲着「节奏你说了算」，底下是空的。
// 零模型额度：隔离临时资料，示例片的图随包自带。
// 用法：pnpm run build && node tests/ux/journey-tour-timeline.walk.mjs [--out <截图目录>]
//   环境：NOMI_WALK_LOCALE=zh-CN|en  NOMI_WALK_SCHEME=light|dark
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { clickOrFail, expect, expectVisible } from './_assert.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import { startJourneyTour } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { LOCALE, SCHEME, snapTo } from './_timelineProject.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'

const SHOTS = 8
const text = (key) => uiText(LOCALE, key)
const number = (value) => String(value).padStart(2, '0')
// 打字、拆分镜、落画布三段都是演给人看的，自己会往下走。
const timeout = stationTimeout({ operations: 4 })

const { app, win } = await launchNomiApp({
  name: 'journey-tour-timeline', tempRoot: makeTempDir('nomi-journey-tour-timeline-'), settleMs: 1200, args: ['--disable-gpu'], viewportSize: { width: 1280, height: 800 },
  mainRequire: [path.join(path.dirname(fileURLToPath(import.meta.url)), '_quietWalk.cjs')],
  initialLocalStorage: { 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi-color-scheme': SCHEME, 'nomi:locale:v1': LOCALE },
})
try {
  await startJourneyTour(win)
  const callout = (beat) => win.getByRole('dialog', { name: text(`onboardingProviders.journey.beats.${beat}.title`), exact: true })
  for (const beat of ['character', 'staging', 'trajectory', 'generate']) {
    await expect(callout(beat), `引导走到「${beat}」`).toBeVisible({ timeout })
    await clickOrFail(callout(beat).getByRole('button', { name: text('onboardingProviders.journey.next') }), `「${beat}」点下一步`)
  }
  await expect(callout('captions'), '引导走到「排进时间轴」').toBeVisible({ timeout })

  const panel = win.locator('[data-shortcut-surface="timeline"]:visible').first()
  await expectVisible(panel, '预览页的时间轴')
  const clips = panel.locator('[data-testid="timeline-clip"]')
  await expect(clips, `时间轴上有 ${SHOTS} 镜`).toHaveCount(SHOTS, { timeout })
  const look = () => clips.evaluateAll((elements) => elements
    .map((element) => ({ left: element.getBoundingClientRect().left, said: element.getAttribute('aria-label') ?? '', wrong: element.getAttribute('data-clip-state'), drawn: [...element.querySelectorAll('img')].some((image) => image.naturalWidth > 0) }))
    .sort((one, other) => one.left - other.left))
  await expect.poll(async () => (await look()).filter(({ wrong, drawn }) => wrong || !drawn), { message: '每一镜都看得见画面，没有一镜说「素材找不到」「还没有」', timeout }).toEqual([])
  const seen = await look()
  await snapTo(win, 'tour-timeline')
  const shotName = (value) => uiTextWith(LOCALE, 'generationList.shot', { index: number(value) })
  expect(seen.map(({ said }, index) => said.includes(shotName(index + 1)) ? '' : `第 ${index + 1} 段说的是「${said}」`).filter(Boolean), '8 镜按镜号从左到右排，没有定妆图混进来').toEqual([])

  const ring = await win.locator('[data-onboarding-spotlight-ring]').boundingBox()
  const target = await win.locator('[data-tour-target="captions"]:visible').boundingBox()
  expect(ring.x <= target.x && ring.y <= target.y && ring.x + ring.width >= target.x + target.width && ring.y + ring.height >= target.y + target.height, '圈住的是加字幕那颗').toBe(true)
  console.log(`✅ ${LOCALE} ${SCHEME}：引导讲到排进时间轴，${SHOTS} 镜都在、按顺序`)
} finally {
  await app.close()
}
