// 官网九条单片（及首页共享帧壳）的唯一真源：路径（视频走 R2 /clips/*，封面留仓）、中英日三语文案、全宽画面壳、外部「看整片」入口、演示说明与地球影像署名。
// 画面上不压按钮、不压字；无声循环（1280 宽、≤2 MB）与有声整片（720p、≤24 MB）的播放脚本共用 client.mjs 里同一段代码。
import fs from 'node:fs'
import { escapeAttr, escapeText, externalAttrs, localizedPath } from './shell.mjs'
import { isRegisteredSiteFilmPath, siteFilmSrc } from './site-films-manifest.mjs'
export { filmFrameCss, filmShowcaseCss } from './styles.mjs'

export const siteMediaExists = (publicPath) =>
  isRegisteredSiteFilmPath(publicPath) || fs.existsSync(new URL(`../../marketing${publicPath}`, import.meta.url))

export const PLAY_TRIANGLE_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5l11 7-11 7z" /></svg>'

export const FILMS = Object.freeze({
  polar: {
    slug: 'polar',
    duration: 90,
    soundOn: false,
    syntheticVoice: true,
    copy: {
      'zh-CN': {
        title: '一条片子，横竖各自取景',
        body: '横版预告硬裁进手机车头出了画，切到竖屏重排取景，把列车找回画面中央。',
        watch: '看 90 秒整片',
        posterAlt: '极夜列车竖屏重排构图，机车迎面破雪驶回画面中央',
      },
      en: {
        title: 'Reframe landscape and portrait together',
        body: 'A straight phone crop cuts off the locomotive; reframing for vertical brings the train back into center view.',
        watch: 'Watch 90s full film',
        posterAlt: 'The Polar Night Express reframed vertically with the locomotive centered in snow',
      },
      ja: {
        title: '1本の映像を、横も縦も個別に組む',
        body: '横長予告をそのままスマホ用に切ると先頭が見切れますが、縦用に構図を組み直して列車を中央へ戻します。',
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
        body: '腕表咔哒声抢了半拍，时间轴上只把拟音轨往后挪 0.5 秒，画面一帧不动。',
        watch: '开声看 90 秒整片',
        posterAlt: '时间轴上只将心跳拟音轨往后拖移半秒以对齐机械表齿轮落锁',
      },
      en: {
        title: 'Slide an audio track to lock the beat',
        body: 'The watch click lands half a beat early; sliding only the Foley track back 0.5s locks it to the gear without touching a frame.',
        watch: 'Watch 90s full film (sound on)',
        posterAlt: 'Timeline audio track shifting the heartbeat Foley click by half a second to lock with the watch gears',
      },
      ja: {
        title: '音のズレを半秒だけ動かして合わせる',
        body: '腕時計のクリック音が半拍早い場面で、映像は1フレームも動かさず効果音トラックだけを0.5秒ずらします。',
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
        body: '帆船挡住了电影节日期，拆出独立船层左移缩小，其余画面原样不动。',
        watch: '看 90 秒整片',
        posterAlt: '海报拆出独立帆船图层并左移缩小，完整露出 10.18 日期',
      },
      en: {
        title: 'Split into layers; move one part',
        body: 'A sail covers the festival date; separating the ship onto its own layer lets you nudge and scale it left while keeping the rest intact.',
        watch: 'Watch 90s full film',
        posterAlt: 'Separated ship layer nudged and scaled left on the poster to reveal the full 10.18 date',
      },
      ja: {
        title: '要素を分けて、1箇所だけ動かす',
        body: '帆船が映画祭の日付を隠す場面で、船だけを別レイヤーに分けて左へ縮小し、ほかは変えずに日付を見せます。',
        watch: '90秒の本編を見る（英語）',
        posterAlt: '帆船レイヤーだけを左へ動かして日付を見せたポスター編集画面',
      },
    },
  },
  roast: {
    slug: 'roast',
    duration: 90,
    soundOn: false,
    syntheticVoice: true,
    copy: {
      'zh-CN': {
        title: '拍法存进库，打 / 随时用',
        body: '沿用上周存好的六镜拍法，输入框键入 / 调出预设，只改本周浅烘和逆光要求。',
        watch: '看 90 秒整片',
        posterAlt: '输入框键入斜杠调出已保存的六镜拍法预设第一杯',
      },
      en: {
        title: 'Save proven prompts; recall with /',
        body: 'Type / in the composer to recall last week’s six-shot preset, then adjust only the roast and lighting notes.',
        watch: 'Watch 90s full film',
        posterAlt: 'Typing a slash in the composer to recall the saved First Cup prompt preset',
      },
      ja: {
        title: '撮り方を保存して、/ で呼び出す',
        body: '入力欄で / を打って先週保存した6カットの型を呼び出し、今回の焙煎と光だけ書き足します。',
        watch: '90秒の本編を見る（英語）',
        posterAlt: '入力欄でスラッシュを打ち保存済みプロンプトを呼び出す画面',
      },
    },
  },
  ember: {
    slug: 'ember',
    duration: 90,
    soundOn: false,
    syntheticVoice: false,
    copy: {
      'zh-CN': {
        title: '先出静帧比选，定稿再做视频',
        body: '同一瓶香水先出冰川、沙漠、火山三张样图，客户拍板后只把火山送去生成视频。',
        watch: '看 90 秒整片',
        posterAlt: '同一瓶香水在冰川、沙漠、火山三张静帧并列比选，选定火山后再生成视频',
      },
      en: {
        title: 'Compare stills first; animate the winner',
        body: 'One perfume bottle is pitched across glacier, desert, and volcano stills; once approved, only the volcano shot becomes video.',
        watch: 'Watch 90s full film',
        posterAlt: 'Three perfume look-test stills across glacier, desert, and volcano before animating the winning take',
      },
      ja: {
        title: '静止画で比べ、決まった1枚だけ動画化',
        body: '同じ香水瓶を氷河・砂漠・火山の3案で静止画試作し、選ばれた火山だけを動画生成へ送ります。',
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
        body: '拆解腕表广告四个镜头并标出第 6 秒重音，让助手按同一拍写出耳机、相机、跑车三条脚本。',
        watch: '开声看 120 秒整片',
        posterAlt: '拆解腕表广告四个镜头节奏，按同一拍写出耳机、相机、跑车三条新广告',
      },
      en: {
        title: 'Break down one spot; script new ones',
        body: 'A reference watch spot is split into four shots with its 6-second accent marked, then reused to draft headphone, camera, and car scripts.',
        watch: 'Watch 120s full film (sound on)',
        posterAlt: 'Four-shot breakdown table of a reference watch spot used to script three new ads on the same beat',
      },
      ja: {
        title: '参考映像を分解し、同じ拍で新作を書く',
        body: '参考の腕時計広告を4カットに分解して6秒目のアクセントを押さえ、そのテンポで3本の新作脚本を起こします。',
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
        body: '用 @ 绑定角色和潜器，从画布历史版本里把带三道光的那一版挑回主图。',
        watch: '看 90 秒整片',
        posterAlt: '画布历史版本对比，将保留三道琥珀光的第 1 版挑回为主图',
      },
      en: {
        title: 'Keep every take; switch back anytime',
        body: 'Tag the creature and sub with @, then pull the earlier take with three amber lights back as primary.',
        watch: 'Watch 90s full film',
        posterAlt: 'Canvas version history comparing takes and restoring version 1 with three amber lights as primary',
      },
      ja: {
        title: '前のテイクを残し、いつでも戻す',
        body: '@参照で被写体と潜水艇を紐づけ、履歴から三筋の光が残る前のテイクを主画像に戻します。',
        watch: '90秒の本編を見る（英語）',
        posterAlt: 'キャンバスの履歴から前のテイクを主画像に戻す画面',
      },
    },
  },
  apex: {
    slug: 'apex',
    duration: 90,
    soundOn: false,
    syntheticVoice: true,
    copy: {
      'zh-CN': {
        title: '先搭个场，机位想清楚再拍',
        body: '尾标被桥墩挡住晨光，在三维导演台外移末机位并重放预演，确认视线再出片。',
        watch: '看 90 秒整片',
        posterAlt: '三维导演台里外移末机位绕开桥墩并预演三个镜头视线',
      },
      en: {
        title: 'Block the camera in 3D before rolling',
        body: 'A bridge pillar blocks sunrise on the rear badge; nudging the final camera in 3D clears the sightline before rendering.',
        watch: 'Watch 90s full film',
        posterAlt: '3D Director Stage nudging the final camera position past a bridge pillar to clear sunrise sightlines',
      },
      ja: {
        title: '3Dで場を組み、カメラを決めてから撮る',
        body: '橋脚が朝日を遮る場面で、3D演出台の最終カメラを外側へ動かし、プレビューで視線を確かめてから書き出します。',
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
        body: '在剧本里改写第二场，等鱼灯过桥后再让满河灯起。',
        watch: '看 90 秒整片',
        posterAlt: '剧本编辑器改写第二场桥下逆风段落，推迟亮灯时机',
      },
      en: {
        title: 'Highlight a line to rewrite it',
        body: 'Scene two is rewritten in the script so the river lights wait until the fish lantern clears the bridge.',
        watch: 'Watch 90s full film',
        posterAlt: 'Script workspace rewriting scene two so the river lanterns wait until after the stone bridge',
      },
      ja: {
        title: '直したい行を選んで書き換える',
        body: '第2場の脚本を書き換え、魚灯が石橋を抜けたあとに川の灯りが広がる流れに直します。',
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

/**
 * 共享画面壳（首页与各功能/价格/技能/提示词页同一套写法）：
 * 封面永远在，画面上不压按钮、不压字；滚进视口且非手机/非减少动态时才加载并播无声循环；点击画面或画面外入口就地播有声整片。
 */
export function renderFilmFrame({
  id = '',
  poster,
  alt,
  loopSrc,
  filmSrc,
  ariaLabel,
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
  return `<div class="film-frame"${idAttr} data-film-frame${interactive}>${img}${loop}</div>`
}

/** 画面外「看整片」小入口（不开脚本时是指向 MP4 的普通链接，开了脚本点它就地播有声整片）。 */
export function renderWatchFilmLink({ filmSrc, targetId, label, className = 'film-watch' }) {
  const target = targetId ? ` data-film-target="${escapeAttr(targetId)}"` : ''
  return `<a class="${escapeAttr(className)}" data-watch-film${target} href="${escapeAttr(filmSrc)}">${PLAY_TRIANGLE_SVG}${escapeText(label)}</a>`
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
    eager,
    fileExists,
  })
  const watchHtml = hasFilm ? renderWatchFilmLink({ filmSrc: assets.full, targetId: frameId, label: copy.watch }) : ''
  const linkHtml = link
    ? `<a class="feature-link" href="${escapeAttr(localizedPath(locale, link.path))}">${escapeText(link.label)} →</a>`
    : ''
  const actions = [watchHtml, linkHtml, extraHtml].filter(Boolean).join('')
  const inner = `${frame}
  <div class="film-showcase-copy">
    <h2>${escapeText(copy.title)}</h2>
    <p class="body">${escapeText(copy.body)}</p>
    ${actions ? `<div class="film-showcase-actions">${actions}</div>` : ''}
  </div>`
  const idAttr = id ? ` id="${escapeAttr(id)}"` : ''
  if (!wrap) return `<${tag} class="${escapeAttr(className)}"${idAttr}>\n  ${inner}\n</${tag}>`
  return `<${tag} class="${escapeAttr(className)}"${idAttr}>\n  <div class="wrap">\n    ${inner}\n  </div>\n</${tag}>`
}

const DISCLOSURE_COPY = Object.freeze({
  'zh-CN': {
    label: '演示与影像说明',
    demo: '片中使用 Nomi 桌面组件演示，项目、部分助手回复和生成素材已预先准备，等待时间经过剪辑。部分审批、费用与导出状态为演示，实际功能、价格与处理方式取决于所选版本、模型服务和配置。画面包含三维渲染、后期合成和 AI 辅助制作。',
    syntheticVoice: '片尾品牌名含合成语音。',
    earthHeading: '地球影像署名',
    earthLine1: `Greg Shirah, <a href="https://svs.gsfc.nasa.gov/3615" ${externalAttrs}>NASA Goddard Scientific Visualization Studio, 3615</a>. Blue Marble Next Generation by Reto Stöckli. Cloud composite by NOAA CPC.`,
    earthLine2: `NASA Goddard Space Flight Center, Reto Stöckli and Robert Simmon, <a href="https://science.nasa.gov/earth/earth-observatory/the-blue-marble-true-color-global-imagery-at-1km-resolution/" ${externalAttrs}>The Blue Marble, 2002</a>.`,
    earthNotice: '影像来源署名不表示相关机构参与制作、赞助或认可 Nomi。',
  },
  en: {
    label: 'Production & imagery credits',
    demo: 'Filmed with Nomi desktop components and prepared projects, including selected assistant replies and generated assets. Waiting times are condensed. Selected approvals, estimates and export states are illustrative. Features, pricing and processing depend on the software version, provider and settings. The production combines 3D rendering, compositing and AI-assisted imagery.',
    syntheticVoice: 'The closing brand name uses a synthetic voice.',
    earthHeading: 'Earth imagery credits',
    earthLine1: `Greg Shirah, <a href="https://svs.gsfc.nasa.gov/3615" ${externalAttrs}>NASA Goddard Scientific Visualization Studio, 3615</a>. Blue Marble Next Generation by Reto Stöckli. Cloud composite by NOAA CPC.`,
    earthLine2: `NASA Goddard Space Flight Center, Reto Stöckli and Robert Simmon, <a href="https://science.nasa.gov/earth/earth-observatory/the-blue-marble-true-color-global-imagery-at-1km-resolution/" ${externalAttrs}>The Blue Marble, 2002</a>.`,
    earthNotice: 'Credits do not imply participation, sponsorship or endorsement.',
  },
  ja: {
    label: 'デモ映像と出典について',
    demo: '映像にはNomiのデスクトップ画面と事前準備したプロジェクト、一部のアシスタント応答および生成素材を使用しています。待機時間は編集で短縮しています。一部の承認・概算表示・書き出し状態はデモ用であり、実際の機能・料金・処理はご利用のバージョン、モデル提供元および設定によって異なります。映像には3Dレンダリング、合成、AI補助制作が含まれます。',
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
  return `<section class="film-disclosure-band"><div class="wrap">${aside}</div></section>`
}
