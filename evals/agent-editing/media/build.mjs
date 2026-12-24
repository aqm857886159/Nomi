// 重建成片题的素材包。素材文件不进仓库，这里只留清单（来源、授权、校验值）和切法。
//   node evals/agent-editing/media/build.mjs --film <母片.mp4> [--out <目录>] [--write]
// 母片怎么来见 manifest.json 的 sources.film。--write 把这次切出来的帧数和校验值写回清单。
// 切法：精确解码到帧再重编码；29.97 逐帧改标成 30fps（不补帧不丢帧，声音同步快 0.1%）；
// 4:3 老片两侧有黑边，居中裁成 16:9 再放大到 1280x720；清掉全部标题标签，免得文件自己泄题。
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { probe, tools } from '../film.mjs'
import { mediaDir } from '../film-score.mjs'

const { values } = parseArgs({ options: { film: { type: 'string' }, out: { type: 'string' }, write: { type: 'boolean' } } })
if (!values.film) throw Error('用 --film 给出母片路径，怎么取见 manifest.json 的 sources.film')
const manifestFile = path.join(import.meta.dirname, 'manifest.json')
const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
const { film, shots } = manifest.sources
const input = { film: path.resolve(values.film), shots: path.resolve(import.meta.dirname, '../../..', shots.repoPath) }
const out = path.resolve(values.out ?? mediaDir), clips = path.join(out, 'clips'), neutral = path.join(out, 'neutral')
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
for (const [name, source] of Object.entries({ film, shots })) {
  if (values.write) source.sha256 = digest(input[name])
  else if (digest(input[name]) !== source.sha256) {
    // 镜头素材是仓库里的文件，字节不同就是拿错了。母片是各人从公有领域原件自己截的，同样的画面换个 ffmpeg
    // 封装就可能换字节，清单只记了字节校验值，判不出是哪一种，所以只提醒。
    if (name === 'shots') throw Error(`${input[name]} 和清单登记的不是同一个文件`)
    console.warn(`${name} 和清单登记的不是同一个文件：可能只是截取用的 ffmpeg 版本不同，也可能拿错了片子，切出来的画面要自己看一遍`)
  }
}

const retime = 'setpts=N/30/TB'
const crop = 'crop=302:170:8:34,scale=1280:720:flags=lanczos,setsar=1'
// 抖动：在留了余量的画面里让取景窗乱跑，再加横向拖影
const shake = "crop=248:140:x='36+24*sin(t*17)+12*sin(t*41+1)':y='50+22*sin(t*23+2)+10*sin(t*37)',scale=1280:720:flags=lanczos," +
  "rotate='0.05*sin(t*19)':c=gray,crop=1180:664,scale=1280:720,gblur=sigma=9:sigmaV=2,setsar=1"
// 试拍：虚焦、曝光忽明忽暗，前面再接 1.5 秒彩条
const wobble = crop + ",gblur=sigma=16:enable='lt(mod(t,2.6),1.5)',eq=brightness='0.22*sin(t*5)':eval=frame"
const encode = ['-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', '30', '-g', '30', '-c:a', 'aac', '-b:a', '160k',
  '-ar', '48000', '-ac', '2', '-map_metadata', '-1', '-fflags', '+bitexact', '-movflags', '+faststart']
const ffmpeg = args => execFileSync(tools.ffmpeg, ['-v', 'error', '-threads', '3', '-y', ...args], { stdio: ['ignore', 'inherit', 'inherit'] })

function cut({ name, source, in: from, seconds }, file) {
  const read = ['-ss', String(from), '-t', String(seconds), '-i', input[source]]
  const write = ['-map', '[v]', '-map', '[a]', ...encode, file]
  if (name === '试拍') {
    return ffmpeg(['-f', 'lavfi', '-t', '1.5', '-i', 'smptebars=s=1280x720:r=30', '-f', 'lavfi', '-t', '1.5', '-i', 'sine=f=1000:r=48000', ...read,
      '-f', 'lavfi', '-t', String(seconds), '-i', 'anoisesrc=a=0.004:r=48000:seed=1', '-filter_complex',
      `[2:v]${retime},${wobble},setsar=1,format=yuv420p[t];[0:v]setsar=1,format=yuv420p[b];[1:a]volume=0.3[s];[b][s][t][3:a]concat=n=2:v=1:a=1[v][a]`, ...write])
  }
  const graph = source === 'shots' ? '[0:v]scale=1280:720,fps=30[v];[0:a]aresample=48000[a]'
    : `[0:v]${retime},${name === '晃掉' ? shake : crop}[v];[0:a]atempo=1.001,aresample=48000[a]`
  ffmpeg([...read, '-filter_complex', graph, ...write])
}

fs.rmSync(neutral, { recursive: true, force: true })
for (const dir of [clips, neutral]) fs.mkdirSync(dir, { recursive: true })
const changed = []
for (const clip of manifest.clips) {
  const file = path.join(clips, clip.name + '.mp4')
  cut(clip, file)
  const { frames } = probe(file, { count: true }), sha256 = digest(file)
  if (values.write) Object.assign(clip, { frames, sha256 })
  // 帧数对不上就是切错了；只有校验值不同，多半是另一种机器上的编码差别
  else if (frames !== clip.frames) throw Error(`${clip.name} 切出 ${frames} 帧，清单是 ${clip.frames} 帧`)
  else if (sha256 !== clip.sha256) changed.push(clip.name)
}
// 中性文件名：顺序打乱。只把 neutral/ 目录交给选手，对照表在 manifest.json，别给
for (const [name, from] of Object.entries(manifest.neutral)) fs.copyFileSync(path.join(clips, from), path.join(neutral, name))
if (values.write) {
  const text = JSON.stringify(manifest, null, 2).replace(/\{\n\s+("name"[^{}]*?)\n\s+\}/g, (_, body) => '{ ' + body.replace(/\n\s+/g, ' ') + ' }')
  fs.writeFileSync(manifestFile, text + '\n')
}
console.log(`${manifest.clips.length} 条素材在 ${out}` + (changed.length ? `；校验值和清单不同：${changed.join('、')}，帧数都对，先跑一遍 prove.mjs 再用` : '，校验值全部一致'))
