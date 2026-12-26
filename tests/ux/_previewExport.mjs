// 从剪辑页顶栏导出：点「导出 MP4」出小卡，要改清晰度、勾哪几种画幅就在小卡里改，再按里面那颗黑钮。
// 走查要真的导出都走这里，小卡再改样子只改这一处。
import { clickOrFail } from './_assert.mjs'

export async function startPreviewExport(win, label = '导出 MP4', onCard) {
  await clickOrFail(win.locator('[data-shell-topbar] [data-shell-export][data-export-busy="false"]:visible'), label)
  const card = win.locator('[data-export-card]')
  await onCard?.(card)
  await clickOrFail(card.locator('[data-export-start]'), `${label}：小卡里那颗「导出」`)
}
