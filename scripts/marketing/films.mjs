// 官网九条单片（及首页共享帧壳）的唯一真源：路径（视频走 R2 /clips/*，封面留仓）、中英日三语文案、全宽画面壳、外部「看整片」入口、演示说明与地球影像署名。
// 画面上不压按钮、不压字；无声循环（1280 宽、≤2 MB）与有声整片（720p、≤24 MB）的播放脚本共用 client.mjs 里同一段代码。
import fs from 'node:fs'
import { escapeAttr, escapeText, externalAttrs, localizedPath, renderTurns, titleTurns } from './shell.mjs'
import { isRegisteredSiteFilmPath, siteFilmSrc } from './site-films-manifest.mjs'
export { filmFrameCss, filmShowcaseCss } from './styles.mjs'

export const siteMediaExists = (publicPath) =>
  isRegisteredSiteFilmPath(publicPath) || fs.existsSync(new URL(`../../marketing${publicPath}`, import.meta.url))

export const PLAY_TRIANGLE_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5l11 7-11 7z" /></svg>'

/** 自己动起来的画面，得有个地方让人停下（WCAG 2.2.2）：循环真播起来以后，画面右下角出一个暂停钮。 */
const LOOP_LABELS = { 'zh-CN': ['暂停画面', '继续播放'], en: ['Pause', 'Play'], ja: ['一時停止', '再生'] }
const PAUSE_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z" /></svg>'
const loopToggle = ([pause, play]) => `<button type="button" class="button loop-toggle" data-loop-toggle data-play="${escapeAttr(play)}" data-pause="${escapeAttr(pause)}" aria-label="${escapeAttr(pause)}" hidden>${PAUSE_SVG}${PLAY_TRIANGLE_SVG}</button>`

export const FILMS = Object.freeze({
  polar: {
    slug: 'polar',
    duration: 90,
    soundOn: false,
    syntheticVoice: true,
    copy: {
      'zh-CN': {
        title: '一条片子，横竖各自取景',
        body: '横版裁成竖版，人出了画？拖一下，人就回到中间。',
        watch: '看 90 秒整片',
        posterAlt: '极夜列车竖屏重排构图，机车迎面破雪驶回画面中央',
      },
      en: {
        title: 'Reframe landscape and portrait together',
        body: 'Went vertical and lost the actor? Drag once to bring them back to center.',
        watch: 'Watch 90s full film',
        posterAlt: 'The Polar Night Express reframed vertically with the locomotive centered in snow',
      },
      ja: {
        title: '1本の映像を、横も縦も個別に組む',
        body: '縦長に切ったら人が見切れた？ドラッグすれば中央に戻ります。',
        watch: '90秒の本編を見る（英語）',
        posterAlt: '縦長構図で雪原を進む極夜列車の先頭車両',
      },
    },
  },
  tempo: {
    slug: 'tempo',
    duration: 90,
    soundOn: true,
    syntheticVoice: false,
    copy: {
      'zh-CN': {
        title: '声音差半秒，拖一下就准',
        body: '音效和画面对不上？拖声音那一条，画面不会动。',
        watch: '开声看 90 秒整片',
        posterAlt: '时间轴上只把音效往后拖半秒，和表里齿轮落锁对齐',
      },
      en: {
        title: 'Slide an audio track to lock the beat',
        body: 'Sound out of step with the picture? Drag the sound; the picture stays put.',
        watch: 'Watch 90s full film (sound on)',
        posterAlt: 'Timeline audio track shifting the heartbeat Foley click by half a second to lock with the watch gears',
      },
      ja: {
        title: '音のズレを半秒だけ動かして合わせる',
        body: '効果音が映像とずれた？音だけドラッグすれば、映像は動きません。',
        watch: '音声付きで90秒の本編を見る（英語）',
        posterAlt: 'タイムライン上で腕時計の効果音トラックを半秒ずらす編集画面',
      },
    },
  },
  kite: {
    slug: 'kite',
    duration: 90,
    soundOn: false,
    syntheticVoice: false,
    copy: {
      'zh-CN': {
        title: '把主体拆出图层，只改这一处',
        body: '人挡住了标题？点「图层分离」，单独把人挪开。',
        watch: '看 90 秒整片',
        posterAlt: '海报拆出独立帆船图层并左移缩小，完整露出 10.18 日期',
      },
      en: {
        title: 'Split into layers; move one part',
        body: 'Someone covering the title? Click “Split layers” and move only them.',
        watch: 'Watch 90s full film',
        posterAlt: 'Separated ship layer nudged and scaled left on the poster to reveal the full 10.18 date',
      },
      ja: {
        title: '要素を分けて、1箇所だけ動かす',
        body: '人物が文字に重なった？レイヤーに分けて、人物だけ動かせます。',
        watch: '90秒の本編を見る（英語）',
        posterAlt: '帆船レイヤーだけを左へ動かして日付を見せたポスター編集画面',
      },
    },
  },
  roast: {
    slug: 'roast-2',
    duration: 90,
    soundOn: false,
    syntheticVoice: true,
    copy: {
      'zh-CN': {
        title: '拍法存进库，打 / 随时用',
        body: '好用的拍法每次重写？存一次，下回打 / 就调出来。',
        watch: '看 90 秒整片',
        posterAlt: '输入框键入斜杠调出已保存的六镜拍法预设第一杯',
      },
      en: {
        title: 'Save proven prompts; recall with /',
        body: 'Retyping the same prompt every time? Save it once, then type / to bring it back.',
        watch: 'Watch 90s full film',
        posterAlt: 'Typing a slash in the composer to recall the saved First Cup prompt preset',
      },
      ja: {
        title: '撮り方を保存して、/ で呼び出す',
        body: '同じ指示を毎回書いている？一度保存すれば、/ ですぐ呼び出せます。',
        watch: '90秒の本編を見る（英語）',
        posterAlt: '入力欄でスラッシュを打ち保存済みプロンプトを呼び出す画面',
      },
    },
  },
  ember: {
    slug: 'ember-2',
    duration: 90,
    soundOn: false,
    syntheticVoice: false,
    copy: {
      'zh-CN': {
        title: '先出静帧比选，定稿再做视频',
        body: '怕客户改主意白花钱？先出几张图，选中再做视频。',
        watch: '看 90 秒整片',
        posterAlt: '同一瓶香水在冰川、沙漠、火山三张静帧并列比选，选定火山后再生成视频',
      },
      en: {
        title: 'Compare stills first; animate the winner',
        body: 'Worried the client will change their mind? Pick from stills, then make the video.',
        watch: 'Watch 90s full film',
        posterAlt: 'Three perfume look-test stills across glacier, desert, and volcano before animating the winning take',
      },
      ja: {
        title: '静止画で比べ、決まった1枚だけ動画化',
        body: 'あとから変更されたら困る？先に静止画で選び、決まったものだけ動画にします。',
        watch: '90秒の本編を見る（英語）',
        posterAlt: '氷河・砂漠・火山の3案を静止画で比較してから動画化する画布画面',
      },
    },
  },
  relay: {
    slug: 'relay',
    duration: 120,
    soundOn: true,
    syntheticVoice: true,
    copy: {
      'zh-CN': {
        title: '拆出好片节奏，照着写新的',
        body: '看中一条片子？点「拆解」，照它的节奏写你的脚本。',
        watch: '开声看 120 秒整片',
        posterAlt: '拆解腕表广告四个镜头节奏，按同一拍写出耳机、相机、跑车三条新广告',
      },
      en: {
        title: 'Break down one spot; script new ones',
        body: 'Found a video you like? Click “Break down” and write yours to the same rhythm.',
        watch: 'Watch 120s full film (sound on)',
        posterAlt: 'Four-shot breakdown table of a reference watch spot used to script three new ads on the same beat',
      },
      ja: {
        title: '参考映像を分解し、同じ拍で新作を書く',
        body: '気に入った動画がある？カットに分解して、同じテンポで脚本を書けます。',
        watch: '音声付きで120秒の本編を見る（英語）',
        posterAlt: '4カット分解表から同じテンポで3本の広告脚本を組む画面',
      },
    },
  },
  pelagic: {
    slug: 'pelagic',
    duration: 90,
    soundOn: false,
    syntheticVoice: true,
    copy: {
      'zh-CN': {
        title: '重做不覆盖，随时挑回上一版',
        body: '越改越不如前一张？点「设为主图」，就换回来。',
        watch: '看 90 秒整片',
        posterAlt: '画布历史版本对比，将保留三道琥珀光的第 1 版挑回为主图',
      },
      en: {
        title: 'Keep every take; switch back anytime',
        body: 'New version worse than the last? Click “Make primary” to go back.',
        watch: 'Watch 90s full film',
        posterAlt: 'Canvas version history comparing takes and restoring version 1 with three amber lights as primary',
      },
      ja: {
        title: 'テイクは残る、いつでも戻せる',
        body: '直すほど前のほうがよかった？ワンクリックで前の版に戻せます。',
        watch: '90秒の本編を見る（英語）',
        posterAlt: 'キャンバスの履歴から前のテイクを主画像に戻す画面',
      },
    },
  },
  apex: {
    slug: 'apex-2',
    duration: 90,
    soundOn: false,
    syntheticVoice: true,
    copy: {
      'zh-CN': {
        title: '先搭个场，机位想清楚再拍',
        body: '不知道镜头放哪？在三维场景里拖着看，看准再拍。',
        watch: '看 90 秒整片',
        posterAlt: '三维导演台里把镜头往外移，绕开桥墩，先看一遍三个镜头',
      },
      en: {
        title: 'Block the camera in 3D before rolling',
        body: 'Not sure where the camera goes? Try it in a 3D scene, then shoot.',
        watch: 'Watch 90s full film',
        posterAlt: '3D Director Stage nudging the final camera position past a bridge pillar to clear sunrise sightlines',
      },
      ja: {
        title: '3Dで場を組み、カメラを決めてから撮る',
        body: 'カメラの位置に迷う？3Dの場面で動かして、確かめてから撮れます。',
        watch: '90秒の本編を見る（英語）',
        posterAlt: '3D演出台でカメラ位置を調整して視線を確かめる画面',
      },
    },
  },
  river: {
    slug: 'river',
    duration: 90,
    soundOn: false,
    syntheticVoice: true,
    copy: {
      'zh-CN': {
        title: '哪句不对，选中就改',
        body: '台词拗口？选中那句，说要改成什么，它当场重写。',
        watch: '看 90 秒整片',
        posterAlt: '剧本编辑器改写第二场桥下逆风段落，推迟亮灯时机',
      },
      en: {
        title: 'Highlight a line to rewrite it',
        body: 'A line sounds off? Select it, say what you want, and it is rewritten on the spot.',
        watch: 'Watch 90s full film',
        posterAlt: 'Script workspace rewriting scene two so the river lanterns wait until after the stone bridge',
      },
      ja: {
        title: '直したい行を選んで書き換える',
        body: 'セリフがしっくりこない？その行を選んで伝えれば、その場で書き直します。',
        watch: '90秒の本編を見る（英語）',
        posterAlt: '第2場の脚本を書き換えて演出のタイミングを整える画面',
      },
    },
  },
})

export function filmAssets(filmKey, locale) {
  const film = FILMS[filmKey]
  if (!film) throw new Error(`Unknown film key: ${filmKey}`)
  const lang = locale === 'zh-CN' ? 'zh' : 'en'
  const loopId = `film-${film.slug}-loop-${lang}`
  const fullId = `film-${film.slug}-${lang}`
  return {
    loopId,
    fullId,
    loop: siteFilmSrc(loopId),
    full: siteFilmSrc(fullId),
    poster: `/assets/video/film-${film.slug}-poster-${lang}.webp`,
    width: 1280,
    height: 720,
  }
}

const REEL_LABELS = { 'zh-CN': ['暂停或继续', '有声看当前这条'], en: ['Pause or play', 'Play this one with sound'], ja: ['一時停止・再生', '音声つきで再生'] }
const SOUND_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9zM16 8.5a5 5 0 010 7z" /></svg>'
/** 一排可切换的片子下面的两个钮，只管当前选中的那一条（脚本在 client.mjs）。一条成片都没有时是灰的。 */
export function renderReelControls(locale, enabled) {
  const [pause, sound] = REEL_LABELS[locale]
  const button = (attr, label, icon) => `<button type="button" class="button" ${attr} aria-label="${escapeAttr(label)}" title="${escapeAttr(label)}"${enabled ? '' : ' disabled'}>${icon}</button>`
  return `<div class="actions">${button('data-reel-pause', pause, PAUSE_SVG)}${button('data-reel-sound', sound, SOUND_SVG)}</div>`
}

/**
 * 共享画面壳（首页与各功能/价格/技能/提示词页同一套写法）：
 * 封面永远在，画面上不压播放键、不压字；滚进视口且非手机/非减少动态时才加载并播无声循环；点击画面或画面外入口就地播有声整片。
 */
export function renderFilmFrame({
  id = '',
  poster,
  alt,
  loopSrc,
  filmSrc,
  ariaLabel,
  locale,
  eager = false,
  fileExists = siteMediaExists,
}) {
  const img = `<img src="${escapeAttr(poster.src)}" alt="${escapeAttr(alt)}" width="${poster.width}" height="${poster.height}"${eager ? ' fetchpriority="high"' : ' loading="lazy"'} decoding="async" />`
  const loop = loopSrc && fileExists(loopSrc)
    ? `<video class="film-loop" data-film-loop src="${escapeAttr(loopSrc)}" muted loop playsinline preload="none" width="${poster.width}" height="${poster.height}" aria-hidden="true"></video>`
    : ''
  const hasFilm = Boolean(filmSrc && fileExists(filmSrc))
  const idAttr = id ? ` id="${escapeAttr(id)}"` : ''
  const interactive = hasFilm
    ? ` data-film-src="${escapeAttr(filmSrc)}" role="button" tabindex="0" aria-label="${escapeAttr(ariaLabel)}"`
    : ''
  const frame = `<div class="film-frame"${idAttr} data-film-frame${interactive}>${img}${loop}</div>`
  return loop ? `<div class="film-holder">${frame}${loopToggle(LOOP_LABELS[locale])}</div>` : frame
}

/** 画面外「看整片」小入口（不开脚本时是指向 MP4 的普通链接，开了脚本点它就地播有声整片）。 */
export function renderWatchFilmLink({ filmSrc, targetId, label, className = 'button' }) {
  const target = targetId ? ` data-film-target="${escapeAttr(targetId)}"` : ''
  return `<a class="${escapeAttr(className)}" data-watch-film href="${escapeAttr(filmSrc)}"${target}>${PLAY_TRIANGLE_SVG}${escapeText(label)}</a>`
}

/** 全宽单片展示块（画面占满整宽、不压字和按钮、无蓝色外光与顶栏编号标签；下方只留一句大字、一句小字和画面外「看整片」入口）。 */
export function renderFilmShowcase({
  filmKey,
  locale,
  id,
  link = null,
  extraHtml = '',
  eager = false,
  tag = 'section',
  className = 'block film-showcase',
  wrap = true,
  heading = 'h2',
  headingClass = '',
  fileExists = siteMediaExists,
}) {
  const film = FILMS[filmKey]
  const copy = film.copy[locale] ?? film.copy.en
  const assets = filmAssets(filmKey, locale)
  const frameId = `film-${id || film.slug}`
  const hasFilm = fileExists(assets.full)
  const frame = renderFilmFrame({
    id: frameId,
    poster: { src: assets.poster, width: assets.width, height: assets.height },
    alt: copy.posterAlt,
    loopSrc: assets.loop,
    filmSrc: assets.full,
    ariaLabel: copy.watch,
    locale,
    eager,
    fileExists,
  })
  const watchHtml = hasFilm ? renderWatchFilmLink({ filmSrc: assets.full, targetId: frameId, label: copy.watch }) : ''
  const linkHtml = link
    ? `<a class="text-link" href="${escapeAttr(localizedPath(locale, link.path))}">${escapeText(link.label)} →</a>`
    : ''
  const actions = [watchHtml, linkHtml, extraHtml].filter(Boolean).join('')
  const inner = `${frame}
  <div class="film-showcase-copy">
    <${heading}${headingClass ? ` class="${escapeAttr(headingClass)}"` : ''}>${titleTurns(copy.title)}</${heading}>
    ${renderTurns(copy.body)}
    ${actions ? `<div class="actions">${actions}</div>` : ''}
  </div>`
  const idAttr = id ? ` id="${escapeAttr(id)}"` : ''
  if (!wrap) return `<${tag} class="${escapeAttr(className)}"${idAttr}>\n  ${inner}\n</${tag}>`
  return `<${tag} class="${escapeAttr(className)}"${idAttr}>\n  <div class="wrap">\n    ${inner}\n  </div>\n</${tag}>`
}

const DISCLOSURE_COPY = Object.freeze({
  'zh-CN': {
    label: '演示与影像说明',
    demo: '片子用 Nomi 的真界面演示。项目、素材、部分助手回复和花费数字是提前备好的，等待时间剪掉了；画面里有三维渲染、后期合成和 AI 生成。实际功能和价格以你用的版本和模型为准。',
    syntheticVoice: '片尾品牌名含合成语音。',
    earthHeading: '地球影像署名',
    earthLine1: `Greg Shirah, <a href="https://svs.gsfc.nasa.gov/3615" ${externalAttrs}>NASA Goddard Scientific Visualization Studio, 3615</a>. Blue Marble Next Generation by Reto Stöckli. Cloud composite by NOAA CPC.`,
    earthLine2: `NASA Goddard Space Flight Center, Reto Stöckli and Robert Simmon, <a href="https://science.nasa.gov/earth/earth-observatory/the-blue-marble-true-color-global-imagery-at-1km-resolution/" ${externalAttrs}>The Blue Marble, 2002</a>.`,
    earthNotice: '影像来源署名不表示相关机构参与制作、赞助或认可 Nomi。',
  },
  en: {
    label: 'Production & imagery credits',
    demo: 'The films show the real Nomi interface. Projects, assets, some assistant replies and the cost figures were prepared in advance, and waiting time is cut; the pictures include 3D rendering, compositing and AI generation. Actual features and prices depend on your version and the models you use.',
    syntheticVoice: 'The closing brand name uses a synthetic voice.',
    earthHeading: 'Earth imagery credits',
    earthLine1: `Greg Shirah, <a href="https://svs.gsfc.nasa.gov/3615" ${externalAttrs}>NASA Goddard Scientific Visualization Studio, 3615</a>. Blue Marble Next Generation by Reto Stöckli. Cloud composite by NOAA CPC.`,
    earthLine2: `NASA Goddard Space Flight Center, Reto Stöckli and Robert Simmon, <a href="https://science.nasa.gov/earth/earth-observatory/the-blue-marble-true-color-global-imagery-at-1km-resolution/" ${externalAttrs}>The Blue Marble, 2002</a>.`,
    earthNotice: 'Credits do not imply participation, sponsorship or endorsement.',
  },
  ja: {
    label: 'デモ映像と出典について',
    demo: '映像はNomiの実際の画面で見せています。プロジェクト、素材、アシスタントの返答の一部、費用の数字は事前に用意したもので、待ち時間は省いています。映像には3Dレンダリング、合成、AI生成を含みます。実際の機能と料金は、お使いのバージョンとモデルによって異なります。',
    syntheticVoice: '末尾のブランド名には合成音声を使用しています。',
    earthHeading: '地球映像の出典',
    earthLine1: `地球映像：Greg Shirah（<a href="https://svs.gsfc.nasa.gov/3615" ${externalAttrs}>NASA Goddard Scientific Visualization Studio 3615（公式ページ）</a>、Blue Marble Next Generation：Reto Stöckli、雲合成：NOAA CPC）`,
    earthLine2: `地球観測画像：NASA Goddard Space Flight Center、Reto Stöckli・Robert Simmon（<a href="https://science.nasa.gov/earth/earth-observatory/the-blue-marble-true-color-global-imagery-at-1km-resolution/" ${externalAttrs}>The Blue Marble 2002（公式ページ）</a>）`,
    earthNotice: '出典の記載は、各機関によるNomiの制作参加・協賛・推奨を意味しません。',
  },
})

/** 必须保留的演示说明（及合成语音说明、地球影像署名）。直接落在开放画布细线下，不包成纯文字卡片。 */
export function renderFilmDisclosure(locale, { hasSyntheticVoice = false, includeEarthCredits = false, wrap = true } = {}) {
  const c = DISCLOSURE_COPY[locale] ?? DISCLOSURE_COPY.en
  const demoText = hasSyntheticVoice ? `${c.demo}${locale === 'en' ? ' ' : ''}${c.syntheticVoice}` : c.demo
  const earth = includeEarthCredits
    ? `\n    <details class="film-earth-credits"><summary>${escapeText(c.earthHeading)}</summary><ul><li>${c.earthLine1}</li><li>${c.earthLine2}</li></ul><p>${escapeText(c.earthNotice)}</p></details>`
    : ''
  const aside = `<aside class="attribution film-disclosure" aria-label="${escapeAttr(c.label)}">
    <p>${escapeText(demoText)}</p>${earth}
  </aside>`
  if (!wrap) return aside
  return `<section class="block fine-print"><div class="wrap">${aside}</div></section>`
}
