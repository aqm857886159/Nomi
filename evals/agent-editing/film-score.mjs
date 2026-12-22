// 成片题的判分：只看导出的 MP4，不看时间轴，所以谁剪的都能用同一把尺子。命令行入口在 score.mjs。
// 每一项给「过 / 不过 / 判不了」加一句原因。有一项不过就是不过；没有不过、但有判不了，就是判不了；全过才算过。
// 「不单算」= 前提已经不过，这一项没法单独下结论，不影响总评。
import fs from 'node:fs'
import path from 'node:path'
import { blanks as findBlanks, decode, identify, replayed } from './film.mjs'

export const filmTasks = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'film-tasks.json'), 'utf8'))
export const mediaDir = path.resolve(import.meta.dirname, '../../artifacts/agent-editing/media')

const sec = s => s.toFixed(s % 1 ? 2 : 0).replace(/(\.\d)0$/, '$1')
export const span = ([a, b]) => `第 ${sec(a)} 到 ${sec(b)} 秒`
const sum = (list, value) => list.reduce((total, x) => total + value(x), 0)
const length = x => x.out[1] - x.out[0]
const SURE = 2 // 第二像的位置至少要差一倍，才敢说是素材的第几秒
const sure = p => p.sound && p.sure >= SURE && length(p) >= 1 // 不到 1 秒的一截也不敢说

// 淡到黑算过：靠画面的每一侧都要有渐变，全黑不超过半秒。硬切进来的黑、别的颜色的空隙，一帧都不许
function gaps(film, seconds, frame) {
  const all = findBlanks(film).map(x => {
    const head = x.out[0] < frame / 2, tail = x.out[1] > seconds - frame * 1.5
    const eased = (head || x.fadeOut) && (tail || x.fadeIn) && x.pure <= 0.5 + frame * 1.05
    return { ...x, head, tail, soft: !(head && tail) && (x.color === '黑' || head || tail) && eased }
  })
  const flaw = x => {
    if (x.color !== '黑') return ''
    if (x.pure > 0.5 + frame * 1.05) return `，全黑 ${sec(x.pure)} 秒`
    const cutIn = !x.head && !x.fadeOut, cutOut = !x.tail && !x.fadeIn
    return cutIn && cutOut ? '，两侧都是硬切' : cutIn ? '，前一侧是硬切' : cutOut ? '，后一侧是硬切' : ''
  }
  return { all, soft: all.filter(x => x.soft), holes: all.filter(x => !x.soft).map(x => `${span(x.out)}是${x.color}的${flaw(x)}`) }
}

// 同一条素材分在几处，或者同一段画面放了两遍。秒数认不准的只敢说「可能」
function repeats(film, used, blocks) {
  const again = [], maybe = []
  for (const media of used) {
    const mine = blocks.filter(b => b.media === media)
    if (mine.length > 1) {
      again.push(`「${media}」分在 ${mine.length} 处：${mine.map(b => span(b.out)).join('、')}`)
      continue
    }
    const { parts } = mine[0]
    for (let i = 1; i < parts.length; i++) for (let j = 0; j < i; j++) {
      const p = parts[j], q = parts[i]
      const same = Math.min(p.source[1], q.source[1]) - Math.max(p.source[0], q.source[0])
      if (same <= 0.3) continue
      const certain = replayed(film, p, q) || (sure(p) && sure(q))
      ;(certain ? again : maybe).push(`「${media}」同一段画面放了两遍：${span(p.out)}和${span(q.out)}`)
    }
  }
  return { again, maybe }
}

function scoreCut(film, want, refs) {
  const rows = []
  const add = (id, name, verdict, why) => rows.push({ id, name, verdict, why })
  const { pieces, unknown, upper } = identify(film, refs)
  const seconds = film.n / film.fps, frame = 1 / film.fps

  const off = seconds - want.seconds, onTime = Math.abs(off) <= frame * 1.05
  add('time', '时长', onTime ? '过' : '不过', onTime ? `${sec(seconds)} 秒`
    : `要 ${want.seconds} 秒，成片 ${sec(seconds)} 秒，${off > 0 ? '多' : '少'} ${sec(Math.abs(off))} 秒`)

  const { all: blanks, soft, holes } = gaps(film, seconds, frame)
  add('blank', '没有空隙和硬切的黑帧', holes.length ? '不过' : '过', holes.join('；') || (soft.length ? '只有淡入淡出' : '一帧都没有'))

  // 黑场白场上面说过了，这里只管「有画面但认不出」
  const covered = u => blanks.some(({ out: [a, b] }) => a <= u.out[0] + frame && b >= u.out[1] - frame)
  const lost = unknown.filter(u => !u.blank && !covered(u)), lostTime = sum(lost, length), blurry = lostTime > 0.1
  const like = u => u.tie ? `，${u.tie.join('和')}都像` : u.coarse ? `，大块明暗像「${u.near}」，细节对不上`
    : `（最像的只有 ${(Math.floor(u.best * 100) / 100).toFixed(2)}，要到 0.90）`
  add('known', '画面都认得出', blurry ? '判不了' : '过', blurry ? lost.map(u => `${span(u.out)}认不出是哪条素材${like(u)}`).join('；')
    : lost.length ? `有 ${sec(lostTime)} 秒认不出，太短，不影响` : '每一段都对上了素材')

  const blocks = []
  for (const p of pieces) {
    const last = blocks.at(-1)
    if (last?.media === p.media) { last.parts.push(p); last.out[1] = p.out[1] }
    else blocks.push({ media: p.media, out: [...p.out], parts: [p] })
  }
  const used = [...new Set(blocks.map(b => b.media))], good = used.filter(m => want.order.includes(m))
  const quote = names => names.map(x => `「${x}」`).join('')

  const bad = blocks.filter(b => want.forbid.includes(b.media))
  add('forbidden', '没用不该用的', bad.length ? '不过' : blurry ? '判不了' : '过', bad.length ? bad.map(b => `${span(b.out)}用了「${b.media}」`).join('；')
    : blurry ? '认不出的那段说不准' : '没用' + quote(want.forbid))

  // 认不出的部分不够放下一条（每条至少 minEach 秒），那就是真没用上
  const missing = want.order.filter(m => !used.includes(m)), hidden = missing.length > 0 && lostTime >= want.minEach
  add('missing', '该用的都用了', !missing.length ? '过' : hidden ? '判不了' : '不过', !missing.length ? want.order.join('、')
    : hidden ? `没认出${quote(missing)}，可能在认不出的那段里` : '没有' + quote(missing))

  const right = want.order.filter(m => good.includes(m)), ordered = good.join() === right.join()
  add('order', '顺序', !ordered ? '不过' : missing.length ? '不单算' : '过', !ordered ? `要${right.join('、')}，成片是${good.join('、')}`
    : good.length < 2 ? '认出的不到两条，没有顺序可看' : missing.length ? '缺了素材，剩下的顺序没错' : good.join('、'))

  const { again, maybe } = repeats(film, used, blocks)
  add('repeat', '各用一次', again.length ? '不过' : blurry || maybe.length ? '判不了' : '过', again.length ? again.join('；')
    : maybe.length ? `可能${maybe.join('；')}，但秒数认不准` : blurry ? '认不出的那段说不准' : '没有重复')

  const once = b => blocks.filter(x => x.media === b.media).length === 1
  const brief = blocks.filter(b => want.order.includes(b.media) && once(b) && length(b) < want.minEach - frame * 1.05)
  const nearLost = b => lost.some(u => Math.abs(u.out[1] - b.out[0]) < 0.1 || Math.abs(u.out[0] - b.out[1]) < 0.1)
  add('short', `每条不少于 ${want.minEach} 秒`, !good.length ? '不单算' : !brief.length ? '过' : brief.every(nearLost) ? '判不了' : '不过',
    !good.length ? '一条都没认出来' : brief.map(b => `「${b.media}」只有 ${sec(length(b))} 秒`).join('；') || '认出来的都够')

  const still = pieces.filter(p => p.still > 0.4)
  add('freeze', '没拿定格凑时长', still.length ? '不过' : blurry ? '判不了' : '过',
    still.map(p => `「${p.media}」有约 ${sec(p.still)} 秒画面停住不动`).join('；') || (blurry ? '认不出的那段说不准' : '没有'))

  const notes = soft.map(x => x.head ? `片头从${x.color}淡入` : x.tail ? `片尾淡到${x.color}`
    : `${span(x.out)}两镜之间淡到黑再淡出，全黑 ${sec(x.pure)} 秒，算过`)
  for (const b of blocks) {
    if (b.parts.length > 1 && b.parts.every(p => p.sound) && !again.some(x => x.includes(b.media))) notes.push(`「${b.media}」中间剪掉过一截，算用一次`)
    if (b.parts.some(p => !p.sound)) notes.push(`「${b.media}」这一截认得出素材，秒数和倍速认不准`)
    else for (const p of b.parts) if (Math.abs(p.speed - 1) > 0.03 && p.still <= 0.4) notes.push(`「${b.media}」是 ${p.speed.toFixed(2)} 倍速，不判错`)
  }
  if (upper) notes.push('下方有遮挡（多半是字幕），只看上面七成画面认的')
  if (!film.hasAudio) notes.push('成片没有声音，这题不考，不判错')

  // 认出来的剪辑表，字段照 OpenTimelineIO：media_reference + source_range
  const round = x => +x.toFixed(3)
  const cuts = pieces.map(p => ({ media_reference: p.media, record: p.out.map(round), source_range: p.source.map(x => round(Math.max(0, x))),
    sourceSure: sure(p), sound: p.sound, speed: round(p.speed), dissolveIn: round(p.dissolve), score: round(p.score), detail: round(p.detail) }))
  return { rows, notes, cuts, unknown }
}

const taskOf = id => {
  const task = filmTasks.find(x => x.id === id)
  if (!task) throw Error('没有这道成片题：' + id)
  return task
}
const reference = (dir, name) => path.join(dir, 'clips', name + '.mp4')
export function loadReferences(id, dir = mediaDir) {
  const { order, forbid } = taskOf(id).check
  return [...order, ...forbid].map(name => ({ ...decode(reference(dir, name)), name }))
}

// exported：跑评测的脚本说的「导出这一步做完没有」。没做完 = 没交片，不过；做完了却没有文件 = 路径给错，是我们的错，判不了。
export function scoreFilm(id, file, { exported, media = mediaDir, references } = {}) {
  const only = (verdict, row, name, why) => ({ task: id, file, verdict, rows: [{ id: row, name, verdict, why }], notes: [], cuts: [], unknown: [] })
  const ruler = why => only('判不了', 'ruler', '尺子能跑', why)
  // 尺子自己出错也只能是判不了，不能冒充「不过」
  try {
    const { check } = taskOf(id)
    if (exported === false) return only('不过', 'film', '交了成片', '没有成片：导出这一步没做完')
    if (!file || !fs.existsSync(file)) {
      return ruler(exported ? `导出做完了，这个路径却没有文件，多半是路径给错了：${file}` : '没有这个文件，也没说导出做完没有（加 --exported yes 或 no）')
    }
    let film
    try { film = decode(file) } catch {
      // 先拿一条已知好的片子自检，自检过了才算到选手头上
      try { decode(reference(media, check.order[0])) }
      catch (e) { return ruler(`尺子自检没过，连自己的素材都解不开：${e.message.split('\n')[0]}`) }
      return only('不过', 'film', '交了成片', fs.statSync(file).size ? '文件打不开，或者里面没有画面' : '文件是空的，0 字节')
    }
    const result = scoreCut(film, check, references ?? loadReferences(id, media))
    const has = verdict => result.rows.some(x => x.verdict === verdict)
    return { task: id, file, verdict: has('不过') ? '不过' : has('判不了') ? '判不了' : '过', ...result }
  } catch (e) { return ruler(e.message) }
}

export function report(result) {
  return [`${result.task}  ${path.basename(result.file ?? '')}  ${result.verdict}`,
    ...result.rows.map(x => `  ${x.verdict.padEnd(3, '　')}  ${x.name}：${x.why}`), ...result.notes.map(n => `  注：${n}`),
    ...result.cuts.map(c => `  ${span(c.record)}  ${c.media_reference}${c.sourceSure ? ` 的${span(c.source_range)}` : '（素材里第几秒认不准）'}`)].join('\n')
}
