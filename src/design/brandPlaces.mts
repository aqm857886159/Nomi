// 每个能看见品牌的地方一行。软件、官网、封面都读这一份；没有这一行的地方放不了形象。
// 纸人那几行另写头宽（像素）；从哪条边后面探头由 as 决定，调用处不传数字。
export const BRAND_SHOWS = ['logo', 'figure', 'wordmark', 'none'] as const
export const BRAND_FIGURE_FORMS = ['peek', 'head'] as const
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
  corner: { shows: 'figure', as: 'peek', headWidth: 96, why: '助手收着时在角上陪着' },
  panelGreeting: { shows: 'figure', as: 'peek', headWidth: 96, why: '新开一段聊天，还没说话' },
  panelHeader: { shows: 'figure', as: 'peek', headWidth: 56, why: '聊起来以后，说明它在做什么' },
  editCorner: { shows: 'figure', as: 'peek', headWidth: 46, why: '只在剪辑页：那张卡收着时站在播放那排右边，96 会盖住那排的钮' },
  editAsk: { shows: 'figure', as: 'peek', headWidth: 50, why: '剪辑页那张卡的输入框里，说明在跟谁说话' },
  aiEdit: { shows: 'none', why: '选中文字后让 AI 改：16 像素认不出是它' },
  aiRewrite: { shows: 'none', why: '告诉它怎么改：16 像素认不出是它' },
  promptRewrite: { shows: 'none', why: '画布上让 AI 改提示词：16 像素认不出是它' },
  siteNotFound: { shows: 'figure', as: 'head', headWidth: 120, why: '迷路时有个人在，替中间的 0' },
  siteHome: { shows: 'figure', as: 'peek', headWidth: 144, why: '第一次见面，从软件画面后面探头' },
  releaseCover: { shows: 'figure', as: 'peek', headWidth: 200, why: '封面签名，旁边有 Nomi 名字' },
  // —— 软件里不放的地方
  libraryFirstRun: { shows: 'none', why: '第一次打开，主角是一条做好的片子，助手还没有正在做的事' },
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

// 原图：头宽 644，全身 674×1114。人不变大，站起来的是「露出头宽的几倍」：平时一颗头，干活到胸口，等你点头到腰。
export const BRAND_FIGURE_SOURCE = { headW: 644, bodyW: 674, bodyH: 1114 } as const
export const BRAND_FIGURE_SHOW: Readonly<Record<NomiAgentPose, number>> = {
  idle: 0.8, unread: 0.88, running: 1.04, 'needs-confirm': 1.3, done: 0.92, failed: 0.6,
}
/** 面板头 48 高、输入框里那一格 56 高、播放那排 36 高，站起来会顶出去：最多露一颗头。 */
const ROW_SHOW_MAX = BRAND_FIGURE_SHOW.idle
const ROW_PLACES: readonly NomiFigurePlace[] = ['panelHeader', 'editAsk', 'editCorner']

export function resolveBrandFigureSize(place: NomiFigurePlace, pose: NomiAgentPose = 'idle'): { width: number; height: number; fullHeight: number } {
  const { headWidth } = BRAND_PLACES[place]
  const scale = headWidth / BRAND_FIGURE_SOURCE.headW
  const show = ROW_PLACES.includes(place) ? Math.min(BRAND_FIGURE_SHOW[pose], ROW_SHOW_MAX) : BRAND_FIGURE_SHOW[pose]
  return { width: BRAND_FIGURE_SOURCE.bodyW * scale, height: Math.round(headWidth * show), fullHeight: BRAND_FIGURE_SOURCE.bodyH * scale }
}
