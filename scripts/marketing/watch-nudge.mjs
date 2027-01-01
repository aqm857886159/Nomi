// 《再挪一下》整包页：89 秒整片、逐镜做法、整包下载。挂在分镜课里，壳和播放器沿用 watch-pages.mjs。
// 逐镜的话在 marketing/content/watch-nudge-over-shots.json，片子和包的大小在 site-films.json。
import { readFileSync } from 'node:fs'
import { renderPromptBlock } from './library/common.mjs'
import { siteDownloads, siteDownloadSrc, siteFilmById, siteFilmSrc } from './site-films-manifest.mjs'
import { escapeAttr, escapeText, localizedPath } from './shell.mjs'

const shots = JSON.parse(readFileSync(new URL('../../marketing/content/watch-nudge-over-shots.json', import.meta.url), 'utf8'))
const film = siteFilmById().get('nudge-over-film')
const download = (id) => {
  const row = siteDownloads().find((item) => item.id === id)
  return { href: siteDownloadSrc(id), megabytes: Math.round(row.bytes / 1e6) }
}
const pack = download('nudge-over-pack')
const raw = download('nudge-over-raw-clips')
const media = '/assets/video/watch/nudge-over/'

const clock = (seconds) => String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + (seconds % 60).toFixed(3).padStart(6, '0')
const times = [...shots.map((shot) => clock(shot.start)), clock(film.durationSec)]
const chapterAt = [0, 5, 12, 17]

const TEMPLATE = {
  zh: `【机位和景别，例如：固定远景，镜头完全不动】。
【谁在哪，正在做什么单一动作，一次只写一件事，有数量就写明「正好几只」】。
【镜头里要保持不变的东西，例如：主角留在原地、没有别的人进来、镜头不推不拉】。
一整条连贯的微缩定格玩偶画面，【固定材质与外观，例如：纸偶只有两颗黑豆眼、不长鼻子和嘴，红毛线围巾、蓝毛毡小鸟，暖黄灯光配冷蓝雪夜】，动作有重量感、中间带轻微停顿。不要文字、标志、人手。不要音乐和人声，静音。`,
  en: `[Locked shot size & angle, e.g. True locked-off wide shot. Do not move the camera.]
[Who is where, doing ONE clear physical action. If counting matters, state the exact number, e.g. Maintain exactly FOUR ...]
[Continuity locks: keep characters planted, no new characters enter, no camera pan or zoom.]
One uninterrupted premium miniature stop-motion puppet shot. [Fixed appearance & material locks, e.g. Only two bead eyes on the paper face, no nose and no mouth.] Match the supplied materials, warm practical lighting, lens, exact character and physically plausible powder snow, expressive weighted poses, firm puppet construction, lively timing with tiny holds. No lettering, logos or human hands. No music or speech. Silent.`,
}
const CAST = [
  ['纸信使', 'The paper courier', 'folded kraft-paper courier puppet, warm cream matte paper, big folded envelope head, orange triangular interior side fold on left, only two tiny black bead eyes, no nose and no mouth, vivid chunky red knitted wool scarf, little paper mitten hands'],
  ['小蓝鸟', 'The little blue bird', 'tiny round handmade peacock-blue wool-felt sparrow, half the courier’s head height, small sapphire wings, cream cheek, two glossy black eyes, short orange triangular beak, tiny orange toes'],
  ['雪夜车站长椅', 'The snowy platform bench', 'snowy outdoor miniature railway platform at deep blue hour, long honey-oak wooden bench with ornate dark iron ends, thick fresh white powder snow on seat, glowing warm amber station windows behind, blurred round station clock high in background, gently falling snowflakes'],
]

const text = {
  'zh-CN': {
    takeaway: '照着 20 镜提示词和分镜表，拍一条自己的定格小短片。',
    short: '《再挪一下》逐镜拆开',
    title: '小鸟要座位，怎么拍的？',
    description: '89 秒 AI 微缩定格短片《再挪一下》的整套做法：20 镜逐镜提示词、分镜表、可以填空的模板，还有换了脸、多出一只鸟的翻车记录，整包免费下载。',
    alt: '雪夜车站长椅上，纸信使和一只小蓝鸟挨着坐。',
    answer: '《再挪一下》：纸信使好好地坐着，小蓝鸟偏要他挪个座。挪了一次又一次，挪到扶手边上，才知道它是在给谁占位子。89 秒，20 镜，每一镜当时写了什么、哪几条翻车了，都在下面。',
    chapters: ['它拽他的围巾', '一让再让', '喊一声', '人人有座'],
    related: '看 MiniMax H3 的模型说明',
    steps: [
      '先把长相定死。纸信使、小蓝鸟、长椅各写一段固定的词，哪一镜用到就原样贴进去。',
      '一镜只让它做一件事，机位锁住。要数数的时候，写明「正好几只」。',
      '出来以后从头到尾看一遍。脸和数目最爱半路变样，能用的那一段剪下来就行。',
    ],
  },
  en: {
    takeaway: 'Borrow 20 shot prompts and a shot list to make your own stop-motion short.',
    short: 'Move over, shot by shot',
    title: 'A bird wants a seat: how was this made?',
    description: 'An 89-second AI miniature stop-motion short, shot by shot: 20 video prompts, a fill-in template, the takes that broke, and a free pack to download.',
    alt: 'A paper courier and a little blue bird sit together on a snowy station bench.',
    answer: 'A paper courier is sitting quite happily. A little blue bird wants him to move over. And over. Only at the end of the bench does he find out who the seats were for. 89 seconds, 20 shots: what each one asked for, and the takes that went wrong.',
    chapters: ['It tugs his scarf', 'Move over, again', 'One call', 'A seat for everyone'],
    related: 'Read about MiniMax H3',
    steps: [
      'Fix the looks first. Write one unchanging block of words each for the courier, the bird and the bench, and paste it in wherever they appear.',
      'One action per shot, with the camera locked. When the number matters, say exactly how many.',
      'Watch every take to the end. Faces and head counts drift halfway through. Cut out the part that holds.',
    ],
  },
}

const record = (locale) => {
  const words = text[locale]
  const lang = locale === 'en' ? 'en' : 'zh'
  return {
    takeaway: words.takeaway, short: words.short, title: words.title, description: words.description, alt: words.alt, answer: words.answer,
    steps: words.steps, related: words.related, target: '/models/minimax-h3', publishedAt: '2027-01-01',
    chapters: words.chapters.map((name, i) => [chapterAt[i], name]),
    cues: shots.map((shot) => shot[lang].title),
    times,
  }
}

const mainButton = (zh) => `<a class="button primary" href="${pack.href}" download>${zh ? `下载整包（${pack.megabytes} MB）` : `Download the pack (${pack.megabytes} MB)`}</a>`

/** 首屏：一颗主按钮，写明多大、里面有什么。原片包故意不放在这里。 */
const heroExtra = (locale) => {
  const zh = locale === 'zh-CN'
  return `<div class="actions">${mainButton(zh)}</div><p class="lesson-pack">${zh
    ? '里面是成片、分镜表、提示词和模板、角色和场景图、两条没全用上的原片、声音出处。'
    : 'Inside: the film, shot list, prompts and template, character and set pictures, the two takes we could not fully use, and sound credits. The shot list and the pack’s guide page are in Chinese; the video prompts are in English.'}</p>`
}

function sections(locale, { cueLink, next, guide }) {
  const zh = locale === 'zh-CN'
  const lang = zh ? 'zh' : 'en'
  const words = text[locale]
  const template = zh
    ? `<h3>中文模板</h3>${renderPromptBlock(TEMPLATE.zh, 'template-zh', locale)}<h3>英文模板（直接贴给视频模型）</h3>${renderPromptBlock(TEMPLATE.en, 'template-en', locale)}`
    : renderPromptBlock(TEMPLATE.en, 'template-en', locale)
  const cast = CAST.map(([zhName, enName, prompt], i) => `<h3>${zh ? zhName : enName}</h3>${renderPromptBlock(prompt, 'cast-' + i, locale)}`).join('')
  const misses = (zh ? [
    ['miss-14', '第 14 镜：地上 4 个雪窝，天上飞着 5 只。成片只用了开头 1 秒多。', '雪地长椅上有四个坑，半空却飞着五只蓝色雏鸟。', 770],
    ['miss-08', '第 8 镜：第 2 秒还好好的，第 6 秒纸信使长出了一张人脸。成片只用了前 4 秒。', '同一条片段的两帧：右边那帧里纸偶变成了有鼻子有嘴的人脸。', 688],
  ] : [
    ['miss-14', 'Shot 14: four hollows in the snow, five chicks in the air. The film uses just over the first second.', 'A bench with four hollows and five blue chicks flying above it.', 770],
    ['miss-08', 'Shot 8: fine at second 2, and by second 6 the paper courier has grown a human face. The film uses the first 4 seconds.', 'Two frames from one take. In the right one the puppet has a human face.', 688],
  ]).map(([file, note, alt, height]) => `<figure><img class="shot" src="${media}${file}.jpg" alt="${escapeAttr(alt)}" width="780" height="${height}" loading="lazy"><figcaption>${escapeText(note)}</figcaption></figure>`).join('')
  const list = shots.map((shot, i) => {
    const copy = shot[lang]
    const number = String(i + 1).padStart(2, '0')
    const used = (shot.end - shot.start).toFixed(1)
    return `<li><span>${cueLink(shot.start, shot.end, (zh ? '从这里播放，' : 'Play from ') + copy.title)}</span><div class="lesson-shot">
      <img class="shot" src="${media}shot-${number}.jpg" alt="${escapeAttr(copy.title)}" width="360" height="640" loading="lazy">
      <div><h3 class="lesson-words">${escapeText(copy.title)}</h3>
        <p>${escapeText(copy.asked)}</p>
        <p>${escapeText(copy.camera)} · ${zh ? `成片 ${used} 秒 · 生成时要了 ${shot.generated} 秒` : `${used}s in the film · ${shot.generated}s generated`}</p></div>
      <details class="fold"><summary>${zh ? '当时发给模型的词' : 'The prompt sent to the model'}</summary><div class="fold-body" lang="en">${renderPromptBlock(shot.prompt, 'shot-prompt-' + number, locale)}</div></details>
      </div></li>`
  }).join('\n')
  const block = (title, body, reading = true) => `<section class="block">
    <div class="wrap${reading ? ' reading' : ''}">
      <h2>${title}</h2>
      <div class="stack">${body}</div>
    </div>
  </section>`
  return [
    block(zh ? '拍一条自己的' : 'Make one of your own', `<ol class="bullets">${words.steps.map((step) => '<li>' + escapeText(step) + '</li>').join('')}</ol>
        <p>${zh ? '换掉括号里的内容，就能接着拍自己的故事。这套模板还没换别的故事试过。' : 'Replace what is in brackets with your own story. We have not yet tried this template on a different story.'}</p>
        ${template}
        <details class="fold"><summary>${zh ? '各镜一直没变的角色和场景词' : 'The words that never changed: characters and set'}</summary><div class="fold-body">${cast}</div></details>
        <div class="actions">
          <a class="button primary" href="${localizedPath(locale, '/quickstart')}">${zh ? '开始使用 Nomi' : 'Get started with Nomi'}</a>
          <a class="text-link" href="${localizedPath(locale, '/models/minimax-h3')}">${escapeText(words.related)}</a>
        </div>`),
    block(zh ? '容易出错的地方' : 'Where it goes wrong', `<p>${zh
      ? '写了「正好四只」也别放心。同一句话出了 8 条，有 3 条飞到一半变成了 5 只或 6 只，包里放了其中 1 条。'
      : 'Writing “exactly four” is no guarantee. We made 8 takes from the same sentence, and 3 of them turned into five or six birds halfway. One of those is in the pack.'}</p>
        <div class="pair">${misses}</div>`),
    block(zh ? '一镜一镜' : 'Shot by shot', `<p>${zh ? '文字写的是提示词当时要什么，成片可能只用了其中一段。' : 'Each note is what the prompt asked for. The film may use only part of the take.'}</p>
        <ol class="lesson-transcript lesson-shots">${list}</ol>`),
    block(zh ? '用了什么，带走什么' : 'Tools, sound and files', `<ul class="bullets">${(zh ? [
      '视频：MiniMax H3，1080p 竖屏，每条生成 5 到 8 秒。',
      '画面：用的内置生图，当时没记下型号。',
      '音乐：格里格《安妮特拉之舞》和《晨景》，Musopen 乐团录音（公有领域）；风声和动作声是 Freesound 上的 CC0 录音。',
      '没有 Nomi 工程文件。包里的参考图是从片段里截的，不是当时喂给模型的原图；提示词是记录里的那一份。',
      '片里的纸信使是 Nomi 的吉祥物。角色形象归 Nomi。',
    ] : [
      'Video: MiniMax H3, 1080p vertical, 5 to 8 seconds per take.',
      'Images: a built-in image generator. We did not write down which model.',
      'Music: Grieg, Anitra’s Dance and Morning Mood, recorded by Musopen’s orchestra (public domain). Wind and foley are CC0 recordings from Freesound.',
      'There is no Nomi project file. The reference pictures in the pack are screenshots from the takes, not the original inputs. Prompts are as recorded.',
      'The paper courier is Nomi’s mascot. The character belongs to Nomi.',
    ]).map((line) => '<li>' + line + '</li>').join('')}</ul>
        <div class="actions">${mainButton(zh)}</div>
        <p>${zh
      ? `想看没剪过的样子，再下 <a class="text-link" href="${raw.href}" download>18 条原片（${raw.megabytes} MB）</a>。20 镜只用了 18 条：第 15 镜是第 12 条的后半段，第 20 镜是第 18 条的后半段。解压后把里面的「原片」文件夹放到「先看这页」同一层，就能逐镜播。下到一半断了，可以在浏览器的下载列表里接着下。`
      : `For the uncut takes, there is a second download: <a class="text-link" href="${raw.href}" download>18 raw clips (${raw.megabytes} MB)</a>. The 20 shots use 18 takes: shot 15 is the later part of take 12, and shot 20 of take 18. If a download stops, resume it from your browser’s download list.`}</p>
        <a class="text-link" href="${next.href}">${zh ? '下一课' : 'Next lesson'} · ${escapeText(next.title)} →</a>
        <a class="text-link" href="${guide.href}">${guide.label} →</a>`),
  ].join('\n')
}

export const nudgeOverLesson = {
  slug: 'nudge-over',
  guide: 'consistent-product-character',
  feature: 'storyboard-table',
  width: film.width,
  height: film.height,
  // 片子没有人说话：逐镜标题是章节轨，不是字幕，也不当逐字稿交给搜索。
  video: siteFilmSrc(film.id),
  poster: '/assets/video/watch/nudge-over.jpg',
  breakdown: { heroExtra, sections },
  'zh-CN': record('zh-CN'),
  en: record('en'),
}
