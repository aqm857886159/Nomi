// 生成框参考行的「+」（2026-12-26 起参考入口只有这一个，原来的 @ 钮和画布点选钮并进来了）：
//   · 能 @ 的卡（图片、能收参考的视频）：打开和打 @ 同一张列表，底下是「从画布点选」「上传参考」；
//   · 只有首尾帧格的视频、音频、3D、文字卡：还是打开素材选择器。
// 走查只说要做什么（放一个文件 / 去画布上点），开的是哪一个在这里认。
import { clickOrFail, expect, expectHidden, expectVisible } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'

const PICKER = '[data-testid="asset-picker"]'
const LIST = '[data-mention-list]'
export const PICK_BAR = '[data-canvas-pick-bar]'

/** 参考行里那颗「+」；首尾帧空格上的 + 排在它后面，取第一颗。 */
export const composerPlus = (composer) => composer.locator('[data-reference-add-entry], [data-asset-add-tile]').first()

/** 点「+」，返回它打开了哪一个：`list`（和打 @ 同一张）或 `picker`（素材选择器）。 */
export async function openPlus(composer, label = '生成框的「+」') {
  const win = composer.page()
  await clickOrFail(composerPlus(composer), label)
  await expectVisible(win.locator(`${LIST}, ${PICKER}`).first(), `${label}：点开了列表或选择器`)
  return (await win.locator(LIST).count()) ? 'list' : 'picker'
}

/** 点「+」走到选文件那一步，返回文件框（`setInputFiles` / `getAttribute('accept')`）。 */
export async function plusFileInput(composer, label = '生成框的「+」') {
  const win = composer.page()
  if (await openPlus(composer, label) === 'picker') return win.locator(`${PICKER} input[type="file"]`).first()
  const [chooser] = await Promise.all([
    win.waitForEvent('filechooser', { timeout: stationTimeout() }),
    clickOrFail(win.locator(`${LIST} [data-board="mention.actions"] button`).nth(1), `${label}：列表底下「上传参考」`),
  ])
  return chooser.element()
}

/** 点「+」放一个文件进来，等生成框里的小图 +1；选择器还开着就收掉（先收 = 用户取消，图就不接了）。 */
export async function uploadThroughPlus(composer, file, label = '生成框的「+」') {
  const win = composer.page()
  const tiles = composer.locator('[data-asset-tile]')
  const before = await tiles.count()
  await (await plusFileInput(composer, label)).setInputFiles(file)
  await expect.poll(() => tiles.count(), { message: `${label}：上传后生成框里的小图 +1`, timeout: stationTimeout({ operations: 2 }) }).toBe(before + 1)
  if (await win.locator(PICKER).count()) await win.keyboard.press('Escape')
  await expectHidden(win.locator(PICKER).first(), '选择器收起', stationTimeout())
}

/** 点「+」→「从画布点选」，画布进点选态；接着点哪张卡由调用方来。 */
export async function pickThroughPlus(composer, label) {
  const win = composer.page()
  expect(await openPlus(composer, label), `${label ?? '生成框的「+」'}：打开的是和打 @ 同一张列表`).toBe('list')
  await clickOrFail(win.locator(`${LIST} [data-board="mention.actions"] button`).first(), '列表底下「从画布点选」')
  await expectVisible(win.locator(PICK_BAR), '画布进了点选态')
}
