// 每个能看见品牌的地方一行。软件、官网、封面都读这一份；没有这一行的地方放不了形象。
// 大小和从哪条边探头由 as 决定，调用处不传数字。
export const BRAND_SHOWS = ['logo', 'figure', 'wordmark', 'none'] as const
export const BRAND_FIGURE_FORMS = ['full', 'peek', 'head', 'glyph'] as const
export const BRAND_FIGURE_POSES = ['idle', 'unread', 'running', 'needs-confirm', 'done', 'failed'] as const
export type NomiAgentPose = (typeof BRAND_FIGURE_POSES)[number]

export const BRAND_PLACES = {
  // —— 软件自己说话：N
  topBar: { shows: 'logo', why: '左上角，回项目库' },
  about: { shows: 'logo', why: '关于这个软件' },
  update: { shows: 'logo', why: '升级和更新亮点' },
  browserDialog: { shows: 'logo', why: '内置浏览器的窗口标记' },
  loading: { shows: 'logo', why: '在等，转动的 N' },
  // —— 助手说话：纸人
  corner: { shows: 'figure', as: 'peek', why: '助手收着时在角上陪着' },
  panelGreeting: { shows: 'figure', as: 'full', why: '新开一段聊天，还没说话' },
  panelHeader: { shows: 'figure', as: 'head', why: '聊起来以后，说明它在做什么' },
  libraryFirstRun: { shows: 'figure', as: 'full', why: '第一次打开，带你看怎么出片' },
  aiEdit: { shows: 'figure', as: 'glyph', why: '选中文字后让 AI 改' },
  aiRewrite: { shows: 'figure', as: 'glyph', why: '告诉它怎么改' },
  promptRewrite: { shows: 'figure', as: 'glyph', why: '画布上让 AI 改提示词' },
  siteNotFound: { shows: 'figure', as: 'head', why: '迷路时有个人在，替中间的 0' },
  siteHome: { shows: 'figure', as: 'peek', why: '第一次见面，从软件画面后面探头' },
  releaseCover: { shows: 'figure', as: 'peek', why: '封面签名，旁边有 Nomi 名字' },
  // —— 只叫名字
  handbook: { shows: 'wordmark', why: '手册标题' },
  // —— 官网页面族：默认不放
  sitePricing: { shows: 'none', why: '只讲价钱' },
  siteLibrary: { shows: 'none', why: '模型、技能、提示词的主角是作品' },
  siteDocs: { shows: 'none', why: '查步骤，别分心' },
  siteCompare: { shows: 'none', why: '讲事实' },
  siteChangelog: { shows: 'none', why: '列表页，封面里已经有' },
} as const

type BrandPlaces = typeof BRAND_PLACES
export type NomiFigurePlace = { [K in keyof BrandPlaces]: BrandPlaces[K]['shows'] extends 'figure' ? K : never }[keyof BrandPlaces]

// 原图坐标（头 644×512、全身 674×1114、探头基准高 670）与角上热区下限（54×44）。
export const BRAND_FIGURE_GEOMETRY = { headW: 644, headH: 512, bodyW: 674, bodyH: 1114, peekBaseH: 670, cornerMinW: 54, cornerMinH: 44 } as const
export const BRAND_FIGURE_WIDTH: Readonly<Record<NomiFigurePlace, number>> = {
  corner: 52, siteHome: 52, releaseCover: 52, panelGreeting: 84, libraryFirstRun: 60,
  panelHeader: 40, siteNotFound: 40, aiEdit: 16, aiRewrite: 16, promptRewrite: 16,
}
export const BRAND_FIGURE_RISE: Readonly<Record<NomiAgentPose, number>> = {
  idle: 0, unread: 2, running: -3, 'needs-confirm': 9, done: 5, failed: -17,
}

export function resolveBrandFigureSize(place: NomiFigurePlace, pose: NomiAgentPose = 'idle'): { width: number; height: number; fullHeight: number } {
  const form = BRAND_PLACES[place].as
  const width = BRAND_FIGURE_WIDTH[place]
  if (form === 'glyph') return { width, height: width, fullHeight: width }
  if (form === 'peek') {
    const scale = width / BRAND_FIGURE_GEOMETRY.headW
    const rise = (BRAND_FIGURE_RISE[pose] * width) / BRAND_FIGURE_WIDTH.corner
    return { width: BRAND_FIGURE_GEOMETRY.bodyW * scale, height: BRAND_FIGURE_GEOMETRY.peekBaseH * scale + rise, fullHeight: BRAND_FIGURE_GEOMETRY.bodyH * scale }
  }
  const height = form === 'head'
    ? (width * BRAND_FIGURE_GEOMETRY.headH) / BRAND_FIGURE_GEOMETRY.headW
    : (width * BRAND_FIGURE_GEOMETRY.bodyH) / BRAND_FIGURE_GEOMETRY.bodyW
  return { width, height, fullHeight: height }
}
