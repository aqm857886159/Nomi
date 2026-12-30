// 技能和提示词的配图：全部截自 Nomi 自己的片子，讲什么就放什么的真画面。
// 目录里大多数条目只有线框示意图（preview.provenance === 'illustration'），那种一律不上页面；
// 这里没登记、目录里又没有真画面的，就只放字。`from` = 片名@第几秒，换画面时照它重截。
const still = (from, alt, { perLanguage = false, width = 960, height = 540 } = {}) => ({ from, alt, perLanguage, width, height })

const STILLS = Object.freeze({
  'script': still('RIVER@17', { 'zh-CN': '剧本《灯河》：四场戏各写一句', en: 'The script for River of Light: four scenes, one line each', ja: '脚本「River of Light」：4つの場面を1行ずつ' }, { perLanguage: true }),
  'rewrite': still('RIVER@20.5', { 'zh-CN': '选中剧本里的一句，直接说要改成什么', en: 'One line of the script selected, with the change typed under it', ja: '脚本の1行を選び、直したい内容をその場で入力' }, { perLanguage: true }),
  'storyboard': still('RIVER@28.5', { 'zh-CN': '分镜表里的两镜：画面、一句话、模型和时长', en: 'Two storyboard rows, each with a frame, a line, a model and a length', ja: '絵コンテ表の2カット。画、説明、モデル、秒数' }, { perLanguage: true }),
  'shot-text': still('RELAY@45', { 'zh-CN': '左边四句拍法，右边是「晨光扫过车尾徽标」拍出来的画面', en: 'Four shot lines beside the frame made from “Dawn catches the rear badge”', ja: '4行の撮り方と、「夜明けの光がエンブレムを照らす」から作った画' }, { perLanguage: true }),
  'camera-in-3d': still('APEX@36', { 'zh-CN': '在 3D 场景里挪机位，左下角是这台相机看到的画面', en: 'Moving a camera in the 3D stage, with its view in the corner', ja: '3Dシーンでカメラを動かし、左下にその映りを表示' }, { perLanguage: true, height: 557 }),
  'references': still('PELAGIC@22.5', { 'zh-CN': '「跨镜头要一致的」：机械蝠鲼的参考图和一句描述', en: '“Keep consistent across shots”: the mechanical manta with its description', ja: '「カット間でそろえる」：機械のマンタの参照画像と説明' }, { perLanguage: true }),
  'sound-track': still('TEMPO@43', { 'zh-CN': '时间轴上「心跳」这段声音对着擒纵那一镜', en: 'The heartbeat clip under the escapement shot on the timeline', ja: 'タイムラインで「Heartbeat」の音を脱進機のカットに合わせる' }, { perLanguage: true }),
  'car-tracking': still('APEX@60.5', { 'zh-CN': '雨夜里贴着赛车侧前方跟拍', en: 'Tracking alongside a race car on a wet night', ja: '雨の夜、レーシングカーの斜め前を並走して撮る' }),
  'car-low-angle': still('APEX@58.5', { 'zh-CN': '机位贴地，赛车迎面开来', en: 'Camera near the ground as the race car comes straight on', ja: '地面すれすれのカメラに向かってくる車' }),
  'car-against-sun': still('APEX@76', { 'zh-CN': '赛车迎着晨光，桥墩压成剪影', en: 'The car against sunrise, the bridge pillars in silhouette', ja: '朝日に向かう車と、影になった橋脚' }),
  'car-raindrops': still('APEX@70', { 'zh-CN': '雨滴停在半空，刹车盘烧红', en: 'Raindrops hanging in the air around glowing brakes', ja: '宙に止まった雨粒と赤く焼けたブレーキ' }),
  'bridge-from-above': still('POLAR@57', { 'zh-CN': '从高处俯看列车开过雪谷上的铁桥', en: 'Looking down on a train crossing a bridge over a snowy gorge', ja: '雪の谷にかかる鉄橋を渡る列車を見下ろす' }),
  'train-window': still('POLAR@56', { 'zh-CN': '车窗把乘客框在画面正中', en: 'A train window framing the passenger in the middle', ja: '列車の窓が乗客を画面中央に囲む' }),
  'mountains-empty': still('POLAR@2.5', { 'zh-CN': '没有人物的雪山夜景，远处一列车', en: 'An empty night landscape of snow mountains, a train far off', ja: '人のいない雪山の夜景、遠くに列車' }),
  'headband-diagonal': still('RELAY@77', { 'zh-CN': '耳机头梁从左下斜到右上', en: 'The edge of a headphone running corner to corner', ja: 'ヘッドホンの縁が左下から右上へ走る' }),
  'badge-symmetry': still('RELAY@108', { 'zh-CN': '车尾徽标居中，左右完全对称', en: 'A car badge dead centre, both sides mirrored', ja: '中央のエンブレムを軸に左右対称' }),
  'glass-sphere': still('EMBER@71', { 'zh-CN': '前景的琥珀水珠清楚，后面的火山全虚掉', en: 'A sharp amber drop in front of a blurred volcano', ja: '琥珀色のしずくにピントが合い、火山はぼける' }),
  'manta-from-above': still('PELAGIC@40', { 'zh-CN': '从正上方往下看机械蝠鲼和小潜艇', en: 'Straight down on the mechanical manta and the small sub', ja: '真上から見た機械のマンタと小さな潜水艇' }),
  'girl-close': still('One More Change', { 'zh-CN': '女孩侧脸近景，抬起一只手', en: 'Close on a girl in profile, one hand raised', ja: '片手を上げた少女の横顔' }, { width: 900, height: 506 }),
  'girl-side': still('One More Change', { 'zh-CN': '同一个女孩退远一点，手还抬着', en: 'The same girl from a little further back, hand still raised', ja: '少し引いた同じ少女、手は上げたまま' }, { width: 900, height: 506 }),
  'girl-wide': still('One More Change', { 'zh-CN': '同一个女孩的背影，同一条红裙子', en: 'The same girl from behind, in the same red dress', ja: '同じ赤いワンピースの少女の後ろ姿' }, { width: 900, height: 506 }),
  'girl-hill': still('One More Change', { 'zh-CN': '全景：女孩站在山坡上，朝远处挥手', en: 'Wide shot: the girl on the hill, waving into the distance', ja: '丘の上で遠くへ手を振る少女の全景' }, { width: 900, height: 506 }),
  'hand-cream-1': still('One More Change', { 'zh-CN': '窗边合拢的双手', en: 'Hands pressed together by a window', ja: '窓辺で合わせた両手' }, { width: 403, height: 700 }),
  'hand-cream-2': still('One More Change', { 'zh-CN': '同一双手，往手背上挤护手霜', en: 'The same hands, squeezing out hand cream', ja: '同じ手の甲にハンドクリームを出す' }, { width: 403, height: 700 }),
  'hand-cream-3': still('One More Change', { 'zh-CN': '同一支护手霜立在窗边', en: 'The same tube of hand cream standing by the window', ja: '窓辺に立てた同じハンドクリーム' }, { width: 403, height: 700 }),
})

/** 技能（含单镜配方）配哪张。 */
const SKILL_STILL = Object.freeze({
  'creation-edit': 'rewrite',
  'writer-screenwriter': 'script',
  'director-3dbox': 'camera-in-3d',
  'director-cinematography': 'girl-hill',
  'director-shot-translation': 'shot-text',
  'workbench-storyboard-planner': 'storyboard',
  'director-art-design': 'girl-wide',
  'director-consistency': 'girl-close',
  'workbench-fixation-planner': 'references',
  'director-sound': 'sound-track',
  'effect-camera-01': 'mountains-empty',
  'effect-camera-04': 'car-tracking',
  'effect-camera-05': 'car-low-angle',
  'effect-camera-06': 'bridge-from-above',
  'effect-camera-09': 'car-against-sun',
  'effect-camera-11': 'car-raindrops',
  'effect-camera-14': 'train-window',
  'effect-camera-15': 'headband-diagonal',
  'effect-camera-16': 'badge-symmetry',
  'effect-camera-19': 'glass-sphere',
  'effect-overhead-view': 'manta-from-above',
})

/** 提示词的分组卡配哪张（一组里有真画面的先用那组自己的）。 */
const GROUP_STILL = Object.freeze({ camera: 'car-tracking', composition: 'headband-diagonal', character: 'girl-side', storyboard: 'storyboard' })

/** 单个技能页比卡片多放的画面：右上角三张并排、正文开头一排。 */
const SKILL_STRIPS = Object.freeze({
  'director-consistency': { hero: ['hand-cream-1', 'hand-cream-2', 'hand-cream-3'], body: ['girl-close', 'girl-side', 'girl-wide'] },
})

export function stillFor(key, locale) {
  const entry = STILLS[key]
  if (!entry) return null
  const language = entry.perLanguage ? (locale === 'zh-CN' ? '-zh' : '-en') : ''
  return { src: `/assets/stills/${key}${language}.webp`, alt: entry.alt[locale] ?? entry.alt.en, width: entry.width, height: entry.height, ownFilm: true }
}

/** 一条技能的真画面：先用我们自己片子里的，其次用原作者给的样片；线框示意图不算。 */
export function skillMedia(item, locale, alt) {
  const own = stillFor(SKILL_STILL[item.name], locale)
  if (own) return own
  const preview = item.preview
  if (!preview || preview.provenance === 'illustration') return null
  return { src: preview[640], large: preview[1280], alt, width: 640, height: 360, ownFilm: false }
}

export function groupMedia(group, locale, alt) {
  const real = group.items.map((item) => item.preview).find((preview) => preview && preview.provenance !== 'illustration')
  if (real) return { src: real[640], alt, width: 640, height: 360 }
  return stillFor(GROUP_STILL[group.id], locale)
}

export const skillStrips = (name, locale) => Object.fromEntries(Object.entries(SKILL_STRIPS[name] ?? {}).map(([place, keys]) => [place, keys.map((key) => stillFor(key, locale))]))

/** 仓里登记过的全部配图文件（测试拿它对账：多一张、少一张都红）。 */
export const stillFiles = () => Object.entries(STILLS).flatMap(([key, entry]) => (entry.perLanguage ? [`${key}-zh.webp`, `${key}-en.webp`] : [`${key}.webp`]))
