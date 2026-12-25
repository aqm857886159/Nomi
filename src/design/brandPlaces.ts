// 每个能看见品牌的地方一行。软件、官网、封面都读这一份；没有这一行的地方放不了形象。
// 大小和从哪条边探头由 as 决定，调用处不传数字。
export const BRAND_SHOWS = ['logo', 'figure', 'wordmark', 'none'] as const
export type BrandShow = (typeof BRAND_SHOWS)[number]

export const BRAND_FIGURE_FORMS = ['full', 'peek', 'head', 'glyph'] as const
export type BrandFigureForm = (typeof BRAND_FIGURE_FORMS)[number]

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

export type BrandPlace = keyof typeof BRAND_PLACES
export type BrandPlaceEntry = (typeof BRAND_PLACES)[BrandPlace]
export type BrandFigurePlace = {
  [K in BrandPlace]: (typeof BRAND_PLACES)[K]['shows'] extends 'figure' ? K : never
}[BrandPlace]
