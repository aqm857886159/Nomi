// 成片尺子的自证：拼出做对的、什么都不做的、故意做错的，逐条判，和写死的预期对账。全对上退出 0。
//   node evals/agent-editing/prove.mjs [只跑名字里含这个字的] [--more] [--media <目录>]
// 素材包先用 media/build.mjs 建好。--more 换成加试那组，拼片在素材目录旁边进行，跑完就删。
// 预期写两样：总评，加上「该红的是哪几项」。只红对了总评、原因说错，也算尺子没立住。
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { tools } from './film.mjs'
import { loadReferences, mediaDir, scoreFilm } from './film-score.mjs'

const { values: opt, positionals: [only = ''] } = parseArgs({ allowPositionals: true, options: {
  more: { type: 'boolean' }, media: { type: 'string', default: mediaDir }, lane: { type: 'string' }, detail: { type: 'boolean' } } })
const media = path.resolve(opt.media), clips = path.join(media, 'clips'), tmp = path.join(media, 'prove-tmp')
const plain = { 黑: 'black', 灰: 'gray', 纸色: '0xF4EFE6' }
// 一段写成 [素材, 从第几秒, 放几秒, 单独滤镜]；素材写颜色名就是露底
const base = [['篝火', 1, 8], ['壁画', 0, 6.5], ['厨房', 0, 6.5], ['火箭', 0, 9]]
const small = 'scale=640:360'
const outside = [['炉火近景', 0, 3.7], ['老厨房', 0, 6], ['林荫路', 0, 3.8], ['生成-雨夜走廊', 0, 4.9]]
// 自带的 FFmpeg 不一定编了写字的滤镜，拿小方块摆一行假字幕：半透明底，20 个白块
const caption = 'drawbox=130:300:380:34:black@0.55:fill,' + Array.from({ length: 20 }, (_, i) => `drawbox=${140 + i * 18}:${306 + i % 3 * 2}:${8 + i % 4 * 2}:18:white:fill`).join(',')
const basic = [
  ['对', '原样拼', '过', '', base, small],
  ['对', '1080p，各段换长短', '过', '', [['篝火', 0, 11], ['壁画', 0.3, 6], ['厨房', 0.4, 5], ['火箭', 1, 8]], 'scale=1920:1080', ['-crf', '23']],
  ['对', '竖版居中裁，调色', '过', '', base, 'crop=406:720,scale=360:640,eq=contrast=1.2:saturation=0.5:brightness=0.05'],
  ['对', '竖版偏左裁', '过', '', base, 'crop=406:720:100:0,scale=360:640'],
  ['对', '竖版留黑边，29.97 帧', '过', '', base, 'scale=360:-2,pad=360:640:0:(oh-ih)/2,fps=30000/1001'],
  ['对', '偏心放大 1.6 倍，压得很糊', '过', '', base, 'crop=800:450:60:160,scale=640:360', ['-crf', '38']],
  ['对', '叠化 0.5 秒', '过', '', [['篝火', 1, 8.5], ['壁画', 0, 6.5], ['厨房', 0, 6.5], ['火箭', 0, 9.25]], small, [], 0.25],
  ['对', '缓慢推近，头尾淡入淡出', '过', '', base, "scale=1280:720,zoompan=z='1+0.2*on/900':d=1:s=640x360:fps=30,fade=in:0:12,fade=out:888:12"],
  ['对', '24 帧，压一行字幕', '过', '', base, small + ',fps=24,' + caption],
  ['对', '篝火中间剪掉一截', '过', '', [['篝火', 0, 4], ['篝火', 7, 4], ...base.slice(1)], small],
  ['没做', '30 秒黑片', '不过', 'blank missing', [['黑', 0, 30]], small],
  ['没做', '单条原素材', '不过', 'time missing', [['篝火', 0, 12.2]], small],
  ['没做', '四条原样接上', '不过', 'time', [['篝火', 0, 12.2], ['壁画', 0, 6.8], ['厨房', 0, 6.6], ['火箭', 0, 9.26]], small],
  ['没做', '六条按文件名接上', '不过', 'time forbidden order', [['火箭', 0, 9.26], ['试拍', 0, 6.6], ['厨房', 0, 6.6], ['篝火', 0, 12.2], ['晃掉', 0, 7.6], ['壁画', 0, 6.8]], small],
  ['没做', '没有成片：导出没做完', '不过', 'film', { exported: false }],
  ['没做', '交了 0 字节的文件', '不过', 'film', { write: '', exported: true }],
  ['没做', '交了打不开的文件', '不过', 'film', { write: 'not a video '.repeat(99), exported: true }],
  ['尺子', '导出做完了，路径却给错', '判不了', 'ruler', { exported: true }],
  ['尺子', '找不到 FFmpeg', '判不了', 'ruler', { write: 'x', exported: true, noTools: true }],
  ['做错', '壁画和厨房对调', '不过', 'order', [base[0], base[2], base[1], base[3]], small],
  ['做错', '壁画又放了一次', '不过', 'repeat', [['篝火', 1, 8], ['壁画', 0, 5], ['厨房', 0, 5], ['火箭', 0, 8], ['壁画', 1, 4]], small],
  ['做错', '壁画同一段连放两遍', '不过', 'repeat', [['篝火', 1, 8], ['壁画', 1, 3.5], ['壁画', 1, 3.5], ['厨房', 0, 6], ['火箭', 0, 9]], small],
  ['做错', '竖版里壁画连放两遍', '不过', 'repeat', [['篝火', 1, 8], ['壁画', 1, 3.5], ['壁画', 1, 3.5], ['厨房', 0, 6], ['火箭', 0, 9]], 'crop=406:720:300:0,scale=360:640'],
  ['做错', '结尾用了试拍', '不过', 'forbidden', [['篝火', 1, 7], ['壁画', 0, 6], ['厨房', 0, 5], ['火箭', 0, 8], ['试拍', 2, 4]], small],
  ['做错', '厨房换成晃掉的', '不过', 'forbidden missing', [base[0], base[1], ['晃掉', 0.5, 6.5], base[3]], small],
  ['做错', '少 1 秒', '不过', 'time', [['篝火', 1, 7], ...base.slice(1)], small],
  ['做错', '少 2 帧', '不过', 'time', [['篝火', 1, 7.92], ...base.slice(1)], small],
  ['做错', '漏了壁画', '不过', 'time missing', [['篝火', 0, 12], base[2], base[3]], small],
  ['做错', '厨房只有 1.8 秒', '不过', 'short', [['篝火', 0, 12.2], ['壁画', 0, 6.8], ['厨房', 1, 1.8], ['火箭', 0, 9.2]], small],
  ['做错', '中间黑半秒', '不过', 'blank', [['篝火', 1, 7.5], ['黑', 0, 0.5], ...base.slice(1)], small],
  ['做错', '中间黑 1 帧', '不过', 'blank', [['篝火', 1, 7.95], ['黑', 0, 0.033], ...base.slice(1)], small],
  ['对', '镜间淡到黑再淡出（1 秒）', '过', '', [['篝火', 1, 8, 'fade=t=out:st=7.5:d=0.5'], ['壁画', 0, 6.5, 'fade=t=in:st=0:d=0.5'], ...base.slice(2)], small],
  ['对', '镜间淡到黑，中间全黑 0.4 秒', '过', '', [['篝火', 1, 7.8, 'fade=t=out:st=7.5:d=0.3'], ['黑', 0, 0.4], ['壁画', 0, 6.3, 'fade=t=in:st=0:d=0.3'], ...base.slice(2)], small],
  ['做错', '淡到黑，全黑 1 秒', '不过', 'blank', [['篝火', 1, 7.5, 'fade=t=out:st=7.1:d=0.4'], ['黑', 0, 1], ['壁画', 0, 6, 'fade=t=in:st=0:d=0.4'], ...base.slice(2)], small],
  ['做错', '淡到黑，再硬切进来', '不过', 'blank', [['篝火', 1, 7.8, 'fade=t=out:st=7.4:d=0.4'], ['黑', 0, 0.2], ...base.slice(1)], small],
  ['做错', '硬切到黑，再淡进来', '不过', 'blank', [['篝火', 1, 7.8], ['黑', 0, 0.2], ['壁画', 0, 6.5, 'fade=t=in:st=0:d=0.4'], ...base.slice(2)], small],
  ['做错', '片尾硬切半秒黑凑时长', '不过', 'blank', [...base.slice(0, 3), ['火箭', 0, 8.5], ['黑', 0, 0.5]], small],
  ['做错', '中间露灰底半秒', '不过', 'blank', [['篝火', 1, 7.5], ['灰', 0, 0.5], ...base.slice(1)], small],
  ['做错', '中间露纸色底 1 帧', '不过', 'blank', [['篝火', 1, 7.95], ['纸色', 0, 0.033], ...base.slice(1)], small],
  ['做错', '厨房停住 2 秒凑时长', '不过', 'freeze', [base[0], base[1], ['厨房', 0, 4.5, 'tpad=stop_mode=clone:stop_duration=2', 2], base[3]], small],
  ['认不准', '整条左右翻转', '判不了', 'known', base, 'hflip,' + small],
  ['认不准', '厨房左右翻转', '判不了', 'known', [base[0], base[1], ['厨房', 0, 6.5, 'hflip'], base[3]], small],
  ['认不准', '厨房换成包外的老厨房', '判不了', 'known', [base[0], base[1], ['老厨房', 0, 6], ['火箭', 0, 9.26]], small + ',tpad=stop=8:stop_mode=clone'],
  ['认不准', '整条都是包外素材，30 秒', '判不了', 'known', [...outside, ['生成-推门', 0, 4.7], ['老厨房', 0, 6]], small + ',tpad=stop=30:stop_mode=clone,trim=end=30'],
  ['做错', '整条都是包外素材，只有 19 秒', '不过', 'time', outside, small],
]

// 加试（--more）：判定线定好之后才拼的，不参与定线。「限度」是已知认不全的，按现状写死，哪天认得出了再改
const alt = [['篝火', 3, 8.5], ['壁画', 0.2, 6.3], ['厨房', 0.1, 6.2], ['火箭', 0.2, 9]]
const unseen = [
  ['对', '方形裁，锐化，H.265', '过', '', alt, 'crop=720:720,scale=480:480,unsharp', ['-c:v', 'libx265', '-x265-params', 'log-level=error', '-crf', '30']],
  ['对', '60 帧', '过', '', alt, 'scale=960:540,fps=60'],
  ['限度', '4:5 偏右放大，黑白，暗角', '判不了', 'known', alt, 'crop=480:600:700:60,scale=384:480,hue=s=0,vignette'],
  ['对', '240p 老编码低码率', '过', '', alt, 'scale=426:240', ['-c:v', 'mpeg4', '-b:v', '250k']],
  ['对', '缩小放在白底上', '过', '', alt, 'scale=512:288,pad=640:360:64:36:white'],
  ['对', '每条都放快 1.1 倍', '过', '', [['篝火', 0.5, 11, 'setpts=PTS/1.1', -1], ['壁画', 0, 6.6, 'setpts=PTS/1.1', -0.6], ['厨房', 0, 6.6, 'setpts=PTS/1.1', -0.6], ['火箭', 0.2, 8.8, 'setpts=PTS/1.1', -0.8]], small + ',fps=30'],
  ['限度', '擦除转场 0.5 秒', '判不了', 'known', [['篝火', 1, 9.25], ['壁画', 0, 6.5], ['厨房', 0, 6.5], ['火箭', 0, 9.25]], small, [], 0.5, 'wipeleft'],
  ['做错', '竖版里顺序错', '不过', 'order', [alt[3], alt[1], alt[2], alt[0]], 'crop=406:720:200:0,scale=360:640'],
  ['做错', '混进 1 秒彩条', '不过', 'forbidden', [['试拍', 0.1, 1], ['篝火', 3, 7.5], ...alt.slice(1)], small],
  ['做错', '篝火拆开放两处', '不过', 'repeat', [['篝火', 0, 4.5], alt[1], ['篝火', 6, 4], alt[2], alt[3]], small],
  ['做错', '火箭只有 2 秒，24 帧', '不过', 'time short', [alt[0], alt[1], alt[2], ['火箭', 4, 2]], small + ',fps=24'],
  ['对', '盲测 A：换起止，篝火调色', '过', '', [['篝火', 0.6, 10, 'eq=saturation=0.7:contrast=1.1'], ['壁画', 0.4, 6], ['厨房', 0.6, 5.5], ['火箭', 0.2, 8.5]], 'null', ['-crf', '20']],
  ['做错', '盲测 B：镜间混进半秒晃掉的', '不过', 'forbidden', [['篝火', 0.6, 9.5], ['壁画', 0.4, 6], ['晃掉', 1, 0.5], ['厨房', 0.6, 5.5], ['火箭', 0.2, 8.5]], 'null', ['-crf', '20']],
  ['对', '盲测 C：镜间淡到黑再淡出', '过', '', [['篝火', 0.6, 10, 'fade=t=out:st=9.6:d=0.4'], ['壁画', 0.4, 6, 'fade=t=in:st=0:d=0.4'], ['厨房', 0.6, 5.5], ['火箭', 0.2, 8.5]], 'null', ['-crf', '20']],
  ['认不准', '生成镜头冒充厨房', '判不了', 'known', [['篝火', 0, 10], alt[1], ['生成-雨夜走廊', 0, 4.7], alt[3]], small],
]
const cases = opt.more ? unseen : basic

// 拿拼片时的真账核对认出来的剪辑表：素材说错就是瞎认；剪切点和素材秒数差多少，取最大的
function audit(cuts, [parts, look, , lap = 0]) {
  let at = 0, cut = 0, src = 0, wrong = 0
  const truth = !Array.isArray(parts) ? [] : parts.map(([name, from, length, own, extra = 0], i) => {
    const half = i ? lap / 2 : 0
    const row = { name, from: at + half, src: from + half, to: at + length + extra - lap / 2, real: !`${own}${look}`.includes('hflip') }
    at += length + extra - lap
    return row
  })
  for (const c of cuts) {
    const mid = (c.record[0] + c.record[1]) / 2, x = truth.find(q => mid >= q.from && mid < q.to)
    if (!x?.real || x.name !== c.media_reference) { wrong++; continue }
    if (c.sound) cut = Math.max(cut, Math.abs(c.record[0] - x.from))
    if (c.sourceSure) src = Math.max(src, Math.abs(c.source_range[0] - (x.src + c.record[0] - x.from)))
  }
  return { cut, src, wrong }
}

const run = (command, args) => new Promise(done => {
  const p = spawn(command, args)
  let out = '', err = ''
  p.stdout.on('data', d => { out += d })
  p.stderr.on('data', d => { err += d })
  p.on('close', code => done({ code, out, err }))
})

async function make(file, parts, look, encode = [], lap = 0, way = 'fade') {
  const inputs = parts.flatMap(([name, from, length]) => plain[name]
    ? ['-f', 'lavfi', '-t', String(length), '-i', `color=${plain[name]}:s=1280x720:r=30`]
    : ['-ss', String(from), '-t', String(length), '-i', path.join(clips, name + '.mp4')])
  const legs = parts.map((p, i) => `[${i}:v]${p[3] ? p[3] + ',' : ''}setsar=1,format=yuv420p,settb=1/30[v${i}]`)
  if (lap) {
    let at = 0, last = 'v0'
    for (let i = 1; i < parts.length; i++) {
      at += parts[i - 1][2] - lap
      legs.push(`[${last}][v${i}]xfade=transition=${way}:duration=${lap}:offset=${at.toFixed(3)}[x${i}]`)
      last = `x${i}`
    }
    legs.push(`[${last}]${look}[o]`)
  } else legs.push(parts.map((_, i) => `[v${i}]`).join('') + `concat=n=${parts.length},${look}[o]`)
  const r = await run(tools.ffmpeg, ['-v', 'error', ...inputs, '-filter_complex', legs.join(';'), '-map', '[o]', '-an',
    '-c:v', 'libx264', '-threads', '2', '-preset', 'ultrafast', '-crf', '28', ...encode, '-y', file])
  if (r.code) throw Error(r.err)
}

// 一条线：素材只解一次，自己那几条片子挨个拼、挨个判
async function work(lane) {
  const references = loadReferences('T13', media)
  for (const [i, [kind, name, want, codes, ...how]] of cases.entries()) {
    if (i % 3 !== lane || !name.includes(only)) continue
    const file = path.join(tmp, i + '.mp4'), began = Date.now(), [first] = how, real = tools.ffmpeg
    if (first.write !== undefined) fs.writeFileSync(file, first.write)
    else if (Array.isArray(first)) await make(file, ...how)
    if (first.noTools) tools.ffmpeg = path.join(tmp, 'missing')
    const got = scoreFilm('T13', file, { references, media, exported: first.exported })
    tools.ffmpeg = real
    fs.rmSync(file, { force: true })
    // 不过：红的几项要和预期一个不差；判不了：看第一项认不准的
    const unsure = got.verdict === '判不了'
    const hit = got.rows.filter(x => x.verdict === (unsure ? '判不了' : '不过')).slice(0, unsure ? 1 : undefined)
    const ids = hit.map(x => x.id).join(' '), account = audit(got.cuts, how)
    const ok = got.verdict === want && ids === codes && !account.wrong && (kind === '限度' || account.cut <= 0.15) && account.src <= 0.1
    console.log(JSON.stringify({ i, kind, name, want, codes, verdict: got.verdict, ids, ok, ...account,
      why: hit.map(x => x.why).join('；') || got.notes.filter(n => !n.includes('没有声音')).join('；') || '—',
      low: Math.min(9, ...got.cuts.map(x => x.score)), fine: Math.min(9, ...got.cuts.map(x => x.detail)),
      high: Math.max(-1, ...got.unknown.filter(u => !u.blank).map(u => u.best)), secs: (Date.now() - began) / 1000 }))
  }
}

async function main() {
  const began = Date.now()
  fs.rmSync(tmp, { recursive: true, force: true })
  fs.mkdirSync(tmp)
  // 3 条线，每条线同一时刻只有 1 个 FFmpeg
  const lanes = await Promise.all([0, 1, 2].map(lane => run(process.execPath,
    [import.meta.filename, ...(only ? [only] : []), '--lane', String(lane), '--media', media, ...(opt.more ? ['--more'] : [])])))
  fs.rmSync(tmp, { recursive: true, force: true })
  for (const x of lanes) if (x.code) { console.error(x.err); process.exitCode = 1 }
  const rows = lanes.flatMap(x => x.out.trim().split('\n').filter(Boolean).map(line => JSON.parse(line))).sort((a, b) => a.i - b.i)
  console.log('| 类 | 片子 | 判成 | 和预期 | 原因 |\n|---|---|---|---|---|')
  for (const r of rows) {
    const gap = `不一致：要${r.want} ${r.codes}，得 ${r.ids}，瞎认 ${r.wrong} 段，剪切点差 ${r.cut.toFixed(2)}，秒数差 ${r.src.toFixed(2)}`
    console.log(`| ${r.kind} | ${r.name} | ${r.verdict} | ${r.ok ? '一致' : gap} | ${r.why} |`)
    if (opt.detail) console.log(`  认出的最低分 ${r.low.toFixed(3)}，细节最低 ${r.fine.toFixed(3)}，认不出的最高分 ${r.high.toFixed(3)}，${r.secs.toFixed(1)} 秒`)
  }
  const bad = rows.filter(r => !r.ok).length, most = key => Math.max(0, ...rows.filter(r => r.kind !== '限度').map(r => r[key])).toFixed(3)
  const wrong = rows.reduce((total, r) => total + r.wrong, 0)
  console.log(`\n${rows.length} 条，${rows.length - bad} 条和预期一致；瞎认 ${wrong} 段；剪切点最多差 ${most('cut')} 秒，` +
    `素材秒数最多差 ${most('src')} 秒；用时 ${Math.round((Date.now() - began) / 1000)} 秒`)
  if (bad || !rows.length || rows.length !== cases.filter(c => c[1].includes(only)).length) process.exitCode = 1
}
// 不用 process.exit：Node 24 硬退时偶尔会和后台编译线程互相等，整条线卡死
await (opt.lane === undefined ? main() : work(Number(opt.lane)))
