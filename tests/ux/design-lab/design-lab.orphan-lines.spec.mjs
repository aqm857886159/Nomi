// 设计实验室 · 短末行（孤字）检查：每一格在中文 / 英文 × 默认宽 / 最窄窗口四种取景下，
// 任何一段文字的最后一行都不许只剩 1–2 个真字（量具与判据见 scripts/lib/orphanLineProbe.mjs）。
//
// 「基线待拍板」的屏也照量：孤字与像素基线无关，没拍板的图更不该带着丑换行。
// 修法归换行的唯一主人（tailwind.config.ts workbenchBasePlugin 里 body 的 text-wrap），不在这里放行、也不逐处手调。
// 实在排不好的写进 `orphanLineAllowlist.json`（带理由，只减不增，条目指不到当前的违例就红）。
// 为什么与视觉基线分开跑：本机「与 merge-base 比」那一道只认像素错误，混进非像素断言会让它整道失效（localRelative.mjs）。
import fs from 'node:fs'
import { expect, test } from '@playwright/test'
import { probeOrphanLines } from '../../../scripts/lib/orphanLineProbe.mjs'
import { midWordHits } from '../../../scripts/lib/phraseBreakJudge.mjs'
import { LAB_SCREEN_IDS, pendingApprovalScreens, readLabStates } from './labStates.mjs'
import { isListedOnly, loadOrphanAllowlist, orphanKey } from './orphanLineAllowlist.mjs'

// 与视觉基线同一套 GPU 后端：导演台等 WebGL 格用软件着色会卡住页面、等不到就绪（design-lab.visual.spec.mjs 同款）。
if (process.platform === 'darwin') test.use({ launchOptions: { args: ['--use-angle=metal'] } })
const minimum = JSON.parse(fs.readFileSync(new URL('../../../electron/shared/mainWindowSize.json', import.meta.url), 'utf8'))
const DIRECTOR_SCREENS = new Set(['director-3dbox', 'director-refine'])
const requestedScreen = process.env.NOMI_DESIGN_LAB_SCREEN
const censusOut = process.env.NOMI_ORPHAN_CENSUS_OUT
// 基线待拍板的屏没人逐格验过，个别格连就绪旗都升不起来（例：host-config 的「点了以后再说」）：
// 那种格记为「没量到」而不是红——红留给已拍板的屏，那里升不起旗就是真坏。
const pending = pendingApprovalScreens()
const allowlist = loadOrphanAllowlist()
// 普查「修前」用：把整页 text-wrap-style 压回普通换行（只动换行方式，不碰 white-space 的 nowrap/截断），复现没有换行规则时的样子（门岗正常跑不设它）。
const neutralize = process.env.NOMI_ORPHAN_NEUTRALIZE === '1'

for (const screen of LAB_SCREEN_IDS) {
  if (requestedScreen && screen !== requestedScreen) continue
  test.describe(`orphan lines · ${screen}`, () => {
    for (const state of readLabStates(screen)) {
      test(`状态 ${state.id} · ${state.name}`, async ({ page }) => {
        const defaultSize = DIRECTOR_SCREENS.has(screen) ? { width: 1280, height: 933 } : page.viewportSize()
        await page.setViewportSize(defaultSize)
        const found = []
        for (const locale of ['zh-CN', 'en']) {
          await page.addInitScript((value) => localStorage.setItem('nomi:locale:v1', value), locale)
          await page.goto(`/design-lab.html?screen=${screen}&frame=1&state=${state.id}`)
          const ready = await expect.poll(() => page.evaluate(() => window.__designLabReady === true)).toBe(true).then(() => true, (error) => {
            if (!pending[screen]) throw error
            return false
          })
          test.skip(!ready, `${screen} 屏基线待拍板，这一格就绪旗没升起来：没量到`)
          if (neutralize) await page.addStyleTag({ content: '*, *::before, *::after { text-wrap-style: auto !important; }' })
          for (const [size, label] of [[defaultSize, 'default'], [{ width: minimum.minWidth, height: minimum.minHeight }, 'min']]) {
            await page.setViewportSize(size)
            await page.waitForTimeout(60)
            for (const hit of await page.evaluate(probeOrphanLines)) found.push({ screen, state: state.id, locale, size: label, ...hit })
            // 中文断行不许落在词中间（量具与词边界：scripts/lib/phraseBreakJudge.mjs）。只判接了 PhraseText 的提示类文字（[data-phrase-text]）：App 不全局遍历 DOM 插断点，没接的块不在这条的管辖内。
            if (locale === 'zh-CN') for (const hit of midWordHits((await page.evaluate(probeOrphanLines, 'breaks')).filter((block) => block.phrase))) found.push({ screen, state: state.id, locale, size: label, ...hit })
          }
          await page.setViewportSize(defaultSize)
        }
        const violations = found.filter((hit) => !isListedOnly(hit) && !allowlist.has(orphanKey(hit)))
        if (censusOut) fs.appendFileSync(censusOut, violations.map((hit) => JSON.stringify(hit)).join('\n') + (violations.length ? '\n' : ''))
        expect(
          violations.map((hit) => `${hit.locale}/${hit.size}(${hit.width}px) <${hit.tag}.${hit.className}> ${hit.lines}行，${hit.midWord ? '换行把词拆开了' : '末行'}「${hit.lastLine}」：${hit.text}`),
          `${screen}/${state.id} 有文字的末行只剩 1–2 个真字：先看是不是有组件覆盖了根上的 text-wrap（删覆盖，别逐处手调）；排不好的才写 orphanLineAllowlist.json`,
        ).toEqual([])
      })
    }
  })
}
