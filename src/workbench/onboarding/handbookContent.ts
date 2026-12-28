/**
 * 新手上手手册的唯一内容源（纯数据 + 文案，无 React、无样式）。
 *
 * 出口只有一处：App 内 `HandbookPanel.tsx`（React overlay，把 iconKey 映射成已登记的 tabler 组件）。
 * （原来的第二处出口——渲成官网 /handbook 页——2026-09-28 随官网并进「快速上手」退役，/handbook 现在 301 到 /quickstart。）
 * 改文案只改这里。iconKey = tabler 图标名去掉 `Icon` 前缀的 kebab（如 `pencil`）：
 * React panel 用 HANDBOOK_ICON map（key→vendor 组件，都已登记，build 安全）。
 */

type HandbookPipelineStep = { iconKey: string; label: string; accent?: boolean }
type HandbookFirstWinStep = { n: number; title: string; body: string }
type HandbookIntentRoute = {
  iconKey: string
  title: string
  body: string
  /** 标新能力（0.16）。 */
  badge?: string
  /** 缺口诚实标——渲成 warning 配色。 */
  warn?: boolean
}
type HandbookGotcha = { iconKey: string; title: string; body: string }

/** 顶部一行流水线图：写脚本 / 放产品图 → 拆分镜 → 铺画布 → 锁产品/角色 → 时间轴 → 导出。 */
const HANDBOOK_PIPELINE: HandbookPipelineStep[] = [
  { iconKey: 'pencil', label: '写脚本 / 放产品图' },
  { iconKey: 'scissors', label: 'AI 拆分镜' },
  { iconKey: 'layout-grid', label: '铺画布' },
  { iconKey: 'wand', label: '锁产品/角色' },
  { iconKey: 'timeline', label: '时间轴' },
  { iconKey: 'movie', label: '导出 MP4', accent: true },
]

/** 90 秒先尝甜头：不用读完手册，先看一条片自己跑出来。 */
const HANDBOOK_FIRST_WIN: HandbookFirstWinStep[] = [
  { n: 1, title: '改一条现成的', body: '项目库点「新手引导」，打开一条做好的片子，改一句字、换上你的照片，就是你的。' },
  { n: 2, title: '连接模型', body: '点「连接模型」打开 APIMart 官网：注册、充值、建 Key 并复制粘贴，一个账户解锁文 / 图 / 视 / 声音。' },
  {
    n: 3,
    title: '写脚本 + 拆镜',
    body: '在创作区写下产品文案、脚本或故事，说「拆成镜头」——先出分镜方案，确认后一键铺成画布。',
  },
  { n: 4, title: '生成 + 导出', body: '点镜头卡的生成出图，不满意哪镜只重做哪镜，排进时间轴后右上导出 MP4。' },
]

/** 「我想做 X → 走这条路」：能做的指清楚路径，做不到的当场标 ⚠️。 */
const HANDBOOK_INTENT_ROUTES: HandbookIntentRoute[] = [
  {
    iconKey: 'user-check',
    title: '让同一件产品或同一个人每镜长一样',
    body: '给产品图或人物锁一张参考卡，连到需要的镜头。不满意哪镜只重做哪镜，其余镜头不动。',
  },
  {
    iconKey: 'box',
    title: '控制谁站哪、朝哪',
    body: '用 3D 站位图摆一下 → AI 照着画。',
  },
  {
    iconKey: 'device-gamepad-2',
    title: '让角色走起来、做动作、要运镜',
    body: '在 3D 导演台摆好机位、走位和动作，录成参考视频再交给生成模型。',
  },
  {
    iconKey: 'plug-connected',
    title: '第一次用，怎么最快把模型连齐',
    body: '点「连接模型」，在 APIMart 官网走完注册、充值、建 Key 三步，回来粘贴就能同时用文本、图片、视频和声音模型。',
  },
  {
    iconKey: 'typography',
    title: '加字幕、标题卡',
    body: '进时间轴预览区，节奏你说了算。',
  },
  {
    iconKey: 'alert-triangle',
    title: '想要精确对口型 / 唇形同步',
    body: '暂不支持，这段先跳过——不藏不糊弄。',
    warn: true,
  },
]

/** 卡住了看这里：四个真实坑（都在反馈雷达 / changelog 里真出现过）。 */
const HANDBOOK_GOTCHAS: HandbookGotcha[] = [
  {
    iconKey: 'plug-connected-x',
    title: '接了模型却不能生成',
    body: '多半缺「文本大脑」。在「设置 › 模型」里启用文本模型，或点「连接模型」接好 APIMart，拆镜 / 对话才转得起来。',
  },
  {
    iconKey: 'mood-confuzed',
    title: '产品细节或人物每镜走样',
    body: '把产品图或人物参考卡锁好并连到对应镜头——没连时模型只能凭空猜外观。',
  },
  {
    iconKey: 'alert-circle',
    title: '模型「连了用不了」',
    body: '看报错提示：多半是账号档位（要会员 / 企业 Key / 网页授权），按提示开通即可。',
  },
  {
    iconKey: 'volume-off',
    title: '导出后没声音',
    body: '确认音频已在时间轴的音频轨上；最新版导出混音已修。',
  },
]

const HANDBOOK_TITLE = 'Nomi 一页上手：从安装到第一条 AI 视频'
const HANDBOOK_SUBTITLE = '本地优先 AI 视频工作台 · 从产品图与脚本到剪好导出，改哪镜只重做哪镜'

const EN_HANDBOOK_PIPELINE: HandbookPipelineStep[] = [
  { iconKey: 'pencil', label: 'Brief / script' },
  { iconKey: 'scissors', label: 'Split into shots' },
  { iconKey: 'layout-grid', label: 'Build canvas' },
  { iconKey: 'wand', label: 'Lock product / cast' },
  { iconKey: 'timeline', label: 'Timeline' },
  { iconKey: 'movie', label: 'Export MP4', accent: true },
]

const EN_HANDBOOK_FIRST_WIN: HandbookFirstWinStep[] = [
  {
    n: 1,
    title: 'Watch the replay',
    body: 'From Home, open “See how Nomi makes a video” or “Tour” to watch the full workflow in 60 seconds.',
  },
  {
    n: 2,
    title: 'Connect a model',
    body: 'Select “Connect” to open APIMart: sign up, top up, then create and paste one API key to unlock text, image, video, and audio models.',
  },
  {
    n: 3,
    title: 'Write a brief and split shots',
    body: 'Write a product brief, script, or story in Create and ask to “split into shots.” Review the shot plan, then lay it onto the canvas.',
  },
  {
    n: 4,
    title: 'Generate and export',
    body: 'Generate from the shot cards, redo any single shot if needed, arrange clips on the timeline, then export MP4 from the top right.',
  },
]

const EN_HANDBOOK_INTENT_ROUTES: HandbookIntentRoute[] = [
  {
    iconKey: 'user-check',
    title: 'Keep the same product or person consistent across shots',
    body: 'Lock a product or character reference card and link it to the shots that need it. Redo any single shot without touching the rest.',
  },
  {
    iconKey: 'box',
    title: 'Control where people stand and face',
    body: 'Create a 3D staging image and let the model follow that layout.',
  },
  {
    iconKey: 'device-gamepad-2',
    title: 'Move characters, direct actions, and add camera movement',
    body: 'Use 3D Director controls to stage movement, poses, and camera paths, then record a reference clip for generation.',
  },
  {
    iconKey: 'plug-connected',
    title: 'Connect all model types in one place',
    body: 'Select “Connect” and complete three steps on APIMart — sign up, top up, and create a key — then paste it back into Nomi.',
  },
  {
    iconKey: 'typography',
    title: 'Add subtitles and title cards',
    body: 'Use the timeline preview workspace to control timing and presentation.',
  },
  {
    iconKey: 'alert-triangle',
    title: 'Need precise lip sync',
    body: 'Not supported yet. Skip this step for now—Nomi will not pretend otherwise.',
    warn: true,
  },
]

const EN_HANDBOOK_GOTCHAS: HandbookGotcha[] = [
  {
    iconKey: 'plug-connected-x',
    title: 'Models are connected but generation does not work',
    body: 'A text model is usually missing. Enable one in Settings › Models or select “Connect” so shot planning and chat can run.',
  },
  {
    iconKey: 'mood-confuzed',
    title: 'Product details or faces drift across shots',
    body: 'Lock and connect the product or character reference card to each shot so the model stops guessing.',
  },
  {
    iconKey: 'alert-circle',
    title: 'A connected model is unavailable',
    body: 'Read the error message. The provider may require a paid tier, enterprise key, or one-time web authorization.',
  },
  {
    iconKey: 'volume-off',
    title: 'The exported video has no sound',
    body: 'Make sure audio clips are placed on an audio track in the timeline.',
  },
]

export function handbookContentForLocale(locale: string) {
  if (locale !== 'en') {
    return {
      title: HANDBOOK_TITLE,
      subtitle: HANDBOOK_SUBTITLE,
      pipeline: HANDBOOK_PIPELINE,
      firstWin: HANDBOOK_FIRST_WIN,
      intentRoutes: HANDBOOK_INTENT_ROUTES,
      gotchas: HANDBOOK_GOTCHAS,
    }
  }
  return {
    title: 'Nomi quick-start guide',
    subtitle: 'Local-first AI video workbench · From brief and product photos to final cut, redo one shot at a time',
    pipeline: EN_HANDBOOK_PIPELINE,
    firstWin: EN_HANDBOOK_FIRST_WIN,
    intentRoutes: EN_HANDBOOK_INTENT_ROUTES,
    gotchas: EN_HANDBOOK_GOTCHAS,
  }
}
