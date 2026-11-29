// 设计探索稿生成器：真 token（src/theme/nomi-tokens.css 同值）+ 真 Tabler 图标（@tabler/icons-react 3.44 的 __iconNode）
// + 现役组件尺寸（WorkbenchButton / WorkbenchIconButton / 节点浮条按钮 / WorkbenchMenu / 生成框）。
// 产物：board.html（所有画板）+ 每块画板一张 PNG。阶段：exploration（不是实现合同）。
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ICON_DIR = path.resolve(HERE, '../../../../../node_modules/@tabler/icons-react/dist/esm/icons')
const OUT_DIR = path.resolve(HERE, '../preview')
fs.mkdirSync(OUT_DIR, { recursive: true })

// ── 图标：只读真库，名字写错直接抛错 ──
const iconCache = new Map()
function iconNodes(name) {
  if (iconCache.has(name)) return iconCache.get(name)
  const file = path.join(ICON_DIR, `Icon${name}.mjs`)
  const text = fs.readFileSync(file, 'utf8')
  const m = text.match(/const __iconNode = (\[.*?\]);\n/s)
  if (!m) throw new Error(`no icon node for ${name}`)
  const nodes = JSON.parse(m[1])
  iconCache.set(name, nodes)
  return nodes
}
// 四档：corner 13/1.8 · tool 16/2 · bar 18/1.8 · empty 24/1.5（src/design/iconTiers.ts）
const TIER = { corner: [13, 1.8], tool: [16, 2], bar: [18, 1.8], empty: [24, 1.5] }
function ic(name, tier = 'tool', style = '') {
  const [size, stroke] = TIER[tier]
  const inner = iconNodes(name).map(([tag, attrs]) => {
    const a = Object.entries(attrs).filter(([k]) => k !== 'key').map(([k, v]) => `${k}="${v}"`).join(' ')
    return `<${tag} ${a}/>`
  }).join('')
  return `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" style="${style}">${inner}</svg>`
}
const chev = () => ic('ChevronDown', 'corner', 'margin-left:-2px')

// ── 组件原子（尺寸与类名出处写在旁边）──
// WorkbenchButton md: h-8 px-3 text-body-sm font-medium rounded-workbench-control(7px)，default = border line-soft + paper；sm: h-7 text-caption
const wbb = (label, { icon, sm = true, primary = false, chevron = false, cls = '', style = '' } = {}) =>
  `<span class="wbb ${sm ? 'sm' : ''} ${primary ? 'pri' : ''} ${cls}" style="${style}">${icon ? ic(icon, 'tool') : ''}${label}${chevron ? chev() : ''}</span>`
// WorkbenchIconButton: md 32 / sm 28，透明底，ink-60
const wbi = (icon, { sm = true, cls = '', style = '', tier = 'tool' } = {}) => `<span class="wbi ${sm ? 'sm' : ''} ${cls}" style="${style}">${ic(icon, tier)}</span>`
// 节点浮条按钮 toolbarButtonClass：min-h-8 rounded-nomi-sm text-body-sm ink-80，图标条档 18/1.8
const tbb = (label, icon, { chevron = false, cls = '' } = {}) =>
  `<span class="tbb ${cls}">${icon ? ic(icon, 'bar') : ''}${label ? `<span>${label}</span>` : ''}${chevron ? ic('ChevronDown', 'corner') : ''}</span>`
const tbi = (icon, cls = '') => `<span class="tbb ic ${cls}">${ic(icon, 'bar')}</span>`
const vdiv = () => '<span class="vdiv"></span>'
const badge = (text, tone) => `<span class="badge ${tone}">${text}</span>`
const mk = (n, x, y) => `<span class="mk" style="left:${x}px;top:${y}px">${n}</span>`
const logo = (s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 28 28"><rect width="28" height="28" rx="7" fill="var(--nomi-logo-ground)"/><rect x="5.5" y="5.5" width="4" height="17" rx="1.2" fill="white"/><rect x="18.5" y="5.5" width="4" height="17" rx="1.2" fill="white"/><polygon points="9.5,5.5 13.5,5.5 18.5,22.5 14.5,22.5" fill="white"/></svg>`
// 品牌加载标 NomiLoadingMark（审计：生成/任务中心一律换它，不再 IconLoader2）
const loadMark = (s = 13) => `<span class="lm" style="width:${s}px;height:${s}px">${logo(s)}</span>`

const ART = {
  1: 'radial-gradient(circle at 72% 27%, oklch(0.62 0.07 85) 0 8.5%, transparent 8.8%), radial-gradient(120% 60% at 30% 118%, oklch(0.16 0.02 260) 0 58%, transparent 59%), linear-gradient(170deg, oklch(0.40 0.06 255) 0%, oklch(0.24 0.04 260) 75%)',
  2: 'radial-gradient(circle at 70% 30%, oklch(0.66 0.08 70) 0 8.5%, transparent 8.8%), radial-gradient(120% 60% at 30% 118%, oklch(0.17 0.02 40) 0 58%, transparent 59%), linear-gradient(170deg, oklch(0.44 0.05 40) 0%, oklch(0.24 0.03 40) 75%)',
  3: 'radial-gradient(circle at 70% 30%, oklch(0.86 0.03 300) 0 6%, transparent 6.3%), radial-gradient(120% 60% at 30% 118%, oklch(0.16 0.02 300) 0 58%, transparent 59%), linear-gradient(170deg, oklch(0.45 0.05 300) 0%, oklch(0.22 0.03 300) 75%)',
  5: 'radial-gradient(circle at 70% 30%, oklch(0.88 0.05 80) 0 6%, transparent 6.3%), radial-gradient(120% 60% at 30% 118%, oklch(0.18 0.02 60) 0 58%, transparent 59%), linear-gradient(170deg, oklch(0.50 0.06 60) 0%, oklch(0.25 0.03 60) 75%)',
  6: 'radial-gradient(circle at 70% 30%, oklch(0.90 0.02 240) 0 6%, transparent 6.3%), radial-gradient(120% 60% at 30% 118%, oklch(0.15 0.01 240) 0 58%, transparent 59%), linear-gradient(170deg, oklch(0.44 0.03 240) 0%, oklch(0.22 0.02 240) 75%)',
  lin: 'radial-gradient(42% 60% at 50% 46%, oklch(0.80 0.05 50) 0 38%, transparent 39%), radial-gradient(60% 60% at 50% 110%, oklch(0.30 0.02 260) 0 60%, transparent 61%), linear-gradient(180deg, oklch(0.92 0.01 80), oklch(0.83 0.01 80))',
  store: 'repeating-linear-gradient(90deg, oklch(0.30 0.03 250) 0 4px, oklch(0.93 0.02 250) 4px 5px)',
}
const art = (k, extra = '') => `<span class="art" style="background:${ART[k]};${extra}"></span>`

// ── 外壳：顶栏 40 + 左栏 60 + 工作区（左 60 上 40 右 8 下 8，圆角 10）+ 时间轴条 36 ──
function shell({ seg = '生成', count = '5/6', view = 'list', task = null, body = '', overlay = '', theme = 'L' }) {
  const taskBadge = task ? `<span class="tbadge ${task.tone}">${task.n}</span>` : ''
  return `<div class="win ${theme} nm">
  <div class="tb">
    <div class="tb-l">${logo()}<span class="proj">雨夜来信${ic('ChevronDown', 'corner')}</span></div>
    <div class="tb-c"><div class="seg"><span>创作</span><span class="${seg === '生成' ? 'on' : ''}">生成<i>${count}</i></span><span>预览<i>0:26</i></span></div>
      <span class="wbi sm">${ic(view === 'list' ? 'LayoutBoard' : 'LayoutList', 'bar')}</span></div>
    <div class="tb-r"><span class="tbtn ${task?.open ? 'open' : ''} ${task?.tone === 'attn' ? 'attn' : ''}">${ic('ListCheck', 'bar')}${taskBadge}</span><span class="tbtn">${ic('Browser', 'bar')}</span><span class="tbtn">${ic('Settings', 'bar')}</span><span class="face"><b></b><b></b></span></div>
  </div>
  <nav class="rail">
    ${[['FileText', '文稿'], ['ListTree', '目录'], ['Folder', '素材'], ['Route', '流程']].map(([i, t]) => `<span class="ri">${ic(i, 'bar')}<span>${t}</span></span>`).join('')}
    <span class="rdiv"></span>
    ${[['Books', 'Skill'], ['Bulb', '提示词']].map(([i, t]) => `<span class="ri">${ic(i, 'bar')}<span>${t}</span></span>`).join('')}
    <span style="flex:1"></span><span class="wbi sm">${ic('LayoutSidebarLeftCollapse', 'bar')}</span>
  </nav>
  <main class="work">${body}
    <div class="dock">${ic('LayoutRows', 'tool', 'color:var(--nomi-ink-60)')}<b>时间轴</b><span class="c40">5 段 · 0:26</span><span style="flex:1"></span>${wbi('ChevronUp')}</div>
  </main>
  ${overlay}
</div>`
}

// ── 列表大详情零件 ──
const SHOTS = [
  { n: '01', d: '4s', a: 1, p: '远景，雨后便利店门口，林薇站在霓虹雨棚下，手里握着旧怀表' },
  { n: '02', d: '3s', a: 2, p: '近景，林薇侧脸，水珠沿发梢滑下' },
  { n: '03', d: '4s', a: 3, p: '低机位，怀表落在积水里，车灯扫过' },
  { n: '04', d: '', a: null, p: '俯拍，霓虹映在湿漉漉的车道上' },
  { n: '05', d: '5s', a: 5, p: '中景，林薇转身走进雨里' },
  { n: '06', d: '6s', a: 6, p: '特写，表链在指间垂下，指针停在三点十分' },
]
const LOOSE = [
  { k: 'text', t: '第一场 · 分镜文稿', p: '第一场 · 夜 / 雨后外景：便利店自动门轻响…', i: 'FileText' },
  { k: 'audio', t: '环境雨声与旁白配音', d: '2s', p: '低沉温柔的女声旁白，背景细雨声与远处车流', i: 'WaveSine' },
  { k: 'tr', t: '对白录音转写', p: '林薇：雨停之前别挂电话，我已经在便利店门口了。', i: 'WaveSine' },
]
function railCol(active) {
  const row = (key, thumb, title, dur, sub) => `<div class="rrow ${key === active ? 'on' : ''}">${thumb}<div class="rtx"><div class="rl"><b>${title}</b><span>${dur}</span></div><div class="rds">${sub}</div></div></div>`
  return `<aside class="col">
    <div class="colh"><b>分镜 · 雨夜便利店</b><span class="c40">6</span></div>
    <div class="rows">${SHOTS.map((s) => row(`s${s.n}`, s.a ? `<span class="rth">${art(s.a)}</span>` : `<span class="rth dr">${ic('Photo', 'tool')}</span>`, `镜 ${s.n}`, s.d || '还没生成', s.p)).join('')}</div>
    <div class="colh" style="margin-top:6px"><b>未分组</b><span class="c40">3</span></div>
    <div class="rows">${LOOSE.map((l) => row(l.k, `<span class="rth dr">${ic(l.i, 'tool')}</span>`, l.t, l.d || '', l.p)).join('')}</div>
  </aside>`
}
const detHeader = ({ title, meta = '', status = '', right = '' }) => `<div class="deth">${wbi('ArrowLeft', { sm: true })}<span class="dt">${title}</span>${status}${meta ? `<span class="dm">${meta}</span>` : ''}<span style="flex:1"></span>${right}</div>`
const verPager = () => `<span class="ver">${wbi('ChevronLeft', { sm: true, tier: 'tool' })}<span>第 2 版 · 共 2 版</span>${wbi('ChevronRight', { sm: true, cls: 'dis' })}</span>`
// 生成框：现役 NodeGenerationComposer（host=inline，宽 600）。参考格 40 方块、底栏模型格 / 参数格 / 工具图标 / 发送键。
function composer({ prompt, model = '同源图片模型', param = '1024×1024', send = 'go', presets = '' }) {
  const go = send === 'connect' ? '<span class="wbb sm pri" style="border-radius:999px;padding:0 14px">连接模型</span>' : `<span class="go">${ic('ArrowUp', 'tool')}</span>`
  return `<div class="cmp">
    <div class="row g8"><span class="sq">${ic('Pointer', 'bar')}</span><span class="sq">${ic('Plus', 'bar')}</span></div>
    ${presets}
    <div class="prompt">${prompt}</div>
    <div class="row g6"><span class="chip">${model === '未连模型' ? '' : '<span class="brand">同</span>'}${model}${ic('ChevronDown', 'corner')}</span>${param ? `<span class="chip f">${param}${ic('ChevronDown', 'corner')}</span>` : ''}
      <span style="flex:1"></span>${send === 'connect' ? '' : `<span class="ib">${ic('FileText', 'tool')}</span><span class="ib">${ic('Language', 'tool')}</span><span class="nbtn">N</span>`}${go}</div>
  </div>`
}
const stageImg = (w = 600, h = 338) => `<div class="stage" style="width:${w}px;height:${h}px">${art(1)}<span class="rect" style="left:${w * 0.12}px;top:${h * 0.42}px;width:${w * 0.44}px;height:${h * 0.34}px"></span></div>`

function detailShell({ active = 's01', header, center, rightPanel = '' }) {
  return `<div class="ld">${railCol(active)}<section class="det">${header}<div class="detb"><div class="axis" style="${rightPanel ? 'flex:1' : ''}">${center}</div>${rightPanel}</div></section></div>`
}

// ── 画板外框：标题 + 说明 + 窗口 + 编号注释（照 SampleMode 板的版式）──
function board(id, title, desc, win, notes) {
  return `<section class="board" data-frame="${id}">
    <div class="bh"><h1>${title}</h1><p>${desc}</p></div>
    <div style="position:relative">${win}</div>
    <div class="lg">${notes.map((n, i) => `<div><i>${i + 1}</i><span>${n}</span></div>`).join('')}</div>
  </section>`
}

const frames = []

// ═══════════ A 列表大详情 · 图片镜 ═══════════
const A_HEADER_RIGHT = `${wbi('Timeline', { sm: false, tier: 'bar' })}${wbb('去画布', { icon: 'Eye' })}${wbi('Dots', { sm: false, tier: 'bar' })}`
function a1(theme = 'L', menu = false) {
  const row = `<div class="row" style="width:600px;justify-content:space-between;margin-top:6px">${verPager()}
    <div class="row g2">${tbb('抠图', 'Scissors')}${tbi('Brush')}${tbb('改图', 'AdjustmentsHorizontal', { chevron: true })}${vdiv()}${tbb('生成视频', 'Video')}${tbb('多机位', 'Camera', { chevron: true })}</div></div>`
  const center = `${stageImg()}${row}${composer({ prompt: '远景，雨后便利店门口，林薇站在霓虹雨棚下，手里握着旧怀表，湿润路面反射暖光' })}`
  const menuHtml = menu ? `<div class="menu" style="right:12px;top:46px;width:224px">
      <div class="mi">${ic('Maximize', 'tool')}全屏查看<span class="hint">双击画面</span></div>
      <div class="mi">${ic('Download', 'tool')}下载原图</div>
      <div class="mi">${ic('InfoCircle', 'tool')}生成记录<span class="hint">模型 · 积分</span></div>
      <div class="msep"></div>
      <div class="mi">${ic('Copy', 'tool')}复制为变体</div>
      <div class="mi">${ic('Lock', 'tool')}定稿<span class="hint">锁住不再改</span></div>
    </div>` : ''
  const body = detailShell({ header: detHeader({ title: '镜 01', meta: '4s · 同源图片模型 · 16:9', right: A_HEADER_RIGHT }), center })
  return shell({ theme, body: body + menuHtml, task: { n: 1, tone: 'busy' } }) + mk(1, 1262, 34) + mk(2, 562, 458) + mk(3, 1198, 458) + mk(4, 562, 512)
}
frames.push(board('A1', 'A1 · 列表大详情（图片）· 顶栏放「拿走」，画面下一行放「修这张 / 接着做」【推荐】',
  '1440×900 · 中文 · 浅色。一屏四层：顶栏 → 画面 → 一行轻按钮 → 生成框。画面和生成框之间只剩一行、没有外框，眼睛从图直接落到提示词。',
  a1(), [
    '顶栏右侧：<b>加到时间轴</b>（已登记图标 IconTimeline，悬停写全名）· <b>去画布</b>（WorkbenchButton sm）· <b>⋯</b>（下载 / 全屏 / 生成记录 / 复制为变体 / 定稿）。这些是「拿走、管理」，离开创作中轴。',
    '左：版本翻页（沿用拍板稿 ListDetail 的 detail.version.*，不改）。',
    '右：两组节点浮条按钮（toolbarButtonClass 同一份外观，图标条档 18/1.8）。左组「修这张」= 抠图 · 画板 · 改图▾；右组「接着做」= 生成视频 · 多机位▾。原「宫格▾」并进「改图▾」本机处理那一段（多 1 次点击，见取舍表）；「多机位九宫格」6 字超 §1.8 规则 3 的 4 字上限，改「多机位」。',
    '生成框是现役共享组件（host=inline），本轮不动。左上「↖」在列表里点 = 临时切画布点选、选完回到这一镜（#1749 已实现）。',
  ]))
frames.push(board('A1m', 'A1 · 「⋯」展开态', '低频管理都在这一个菜单（WorkbenchMenu，图标工具档 16/2）。「定稿」改用 IconLock，与分镜行菜单同一个图标；不再用 ✨（IconSparkles 在全仓是「AI 优化 / 生成」的意思）。',
  a1('L', true), ['菜单 5 项按「看 → 拿 → 管」分两段；「双击画面 = 全屏」写在右侧提示里，手势和菜单同一个家。']))
frames.push(board('A1d', 'A1 · 暗色', '同一版式的暗色（token 暗色档自动翻，无单写颜色）。', a1('D'), ['暗色下浮条按钮仍是透明底 + ink-80 字，悬停 ink-05 底；分隔线 line。']))

function a2() {
  const tool = `<div class="shell" style="margin-bottom:10px">${tbb('生成视频', 'Video')}${tbi('Copy')}<span class="split">${tbb('多机位九宫格', 'Camera')}<span class="tbb" style="padding:0 8px 0 2px">${ic('ChevronDown', 'corner')}</span></span>${tbb('抠图', 'Scissors')}${tbb('改图', 'AdjustmentsHorizontal', { chevron: true })}${tbb('宫格', 'LayoutGrid', { chevron: true })}${vdiv()}${tbi('Dots')}</div>`
  const center = `${tool}${stageImg(600, 320)}<div class="row" style="width:600px;justify-content:center;margin-top:6px">${verPager()}</div>${composer({ prompt: '远景，雨后便利店门口，林薇站在霓虹雨棚下，手里握着旧怀表，湿润路面反射暖光' })}`
  const body = detailShell({ header: detHeader({ title: '镜 01', meta: '4s · 同源图片模型 · 16:9', right: wbb('去画布', { icon: 'Eye' }) }), center })
  return shell({ body, task: { n: 1, tone: 'busy' } }) + mk(1, 642, 106) + mk(2, 1186, 106)
}
frames.push(board('A2', 'A2 · 列表大详情（图片）· 原样搬画布浮条，放在画面上方，一行放不下的收进「⋯」',
  '和画布选中节点时看到的是同一条浮条（同一组件、同一顺序），换模式不用重新认。一行放不下由 NomiOverflowRow 从右往左收进「⋯」。',
  a2(), [
    '浮条与画布一字不差：生成视频 · 复制为变体 · 多机位九宫格▾ · 抠图 · 改图▾ · 宫格▾ | 画板 · 全屏 · 下载 · 生成记录 · 加到时间轴。',
    '600 宽只放得下前 6 颗，后 5 颗（画板 / 全屏 / 下载 / 生成记录 / 时间轴）收进 ⋯；窗口再窄继续往里收。纯图标「❐ 复制为变体」盲测说不出意思，这一版保留原样。',
  ]))

function a3() {
  const sec = (title, rows) => `<div class="psec"><div class="pgh">${title}</div>${rows.map(([i, t, h]) => `<div class="prow">${ic(i, 'tool')}<span>${t}</span>${h ? `<span class="hint">${h}</span>` : ''}</div>`).join('')}</div>`
  const panel = `<aside class="side">
    ${sec('修这张', [['Scissors', '抠图', '去掉背景'], ['Brush', '画板', '涂抹 · 加字'], ['ZoomScan', '高清', '放大'], ['ViewportWide', '扩图', ''], ['Stack2', '图层分离', ''], ['LayoutGrid', '切宫格', ''], ['Crop', '裁剪', ''], ['Rotate2', '旋转翻转', '']])}
    ${sec('接着做', [['Video', '生成视频', '这张当首帧'], ['Camera', '多机位九宫格', ''], ['PlayerTrackNext', '下一刻', ''], ['PlayerTrackPrev', '前一刻', ''], ['User', '三视图', ''], ['LayoutBoard', '剧情四宫格', '']])}
    ${sec('拿走', [['Timeline', '加到时间轴', ''], ['Download', '下载原图', ''], ['Maximize', '全屏查看', '']])}
    <div class="psec"><div class="pgh">这一版</div>
      ${[['模型', '同源图片模型'], ['尺寸', '1024×1024'], ['用时', '18 秒'], ['花费', '0.8 积分']].map(([k, v]) => `<div class="kv"><span>${k}</span><b>${v}</b></div>`).join('')}</div>
  </aside>`
  const center = `${stageImg(560, 315)}<div class="row" style="width:560px;justify-content:center;margin-top:6px">${verPager()}</div>${composer({ prompt: '远景，雨后便利店门口，林薇站在霓虹雨棚下，手里握着旧怀表，湿润路面反射暖光' }).replace('class="cmp"', 'class="cmp" style="width:560px"')}`
  const body = detailShell({ header: detHeader({ title: '镜 01', meta: '4s · 同源图片模型 · 16:9', right: `${wbb('去画布', { icon: 'Eye' })}${wbi('Dots', { sm: false, tier: 'bar' })}` }), center, rightPanel: panel })
  return shell({ body, task: { n: 1, tone: 'busy' } }) + mk(1, 1146, 112) + mk(2, 1146, 780)
}
frames.push(board('A3', 'A3 · 列表大详情（图片）· 右侧「这一镜」栏：所有动作带名字和一句说明平铺',
  '画面与生成框之间零按钮；右侧 272 宽一栏把全部能力按「修这张 / 接着做 / 拿走」列出来，二级菜单里的东西也直接露出，外加原先藏在 ⓘ 里的生成记录。',
  a3(), [
    '每行 = 图标（工具档 16/2）+ 名字 + 灰色说明，零猜测；「多机位九宫格 / 下一刻 / 三视图…」不再藏在 ▾ 里。',
    '「这一版」直接显示模型、尺寸、用时、花费（原「生成记录」弹窗的摘要）。代价：1280 窗口 + 右侧 Nomi 面板时画面只剩约 480 宽，需要能收起这一栏。',
  ]))

// ═══════════ B 列表网格首屏 ═══════════
function gridCards() {
  const card = (s) => s.a
    ? `<div class="card"><div class="th">${art(s.a)}</div><div class="ln"><b>镜 ${s.n}</b><span class="c40">${s.d}</span><span class="md">同源图片模型</span></div><div class="ds">${s.p}</div></div>`
    : `<div class="card"><div class="draft"><div class="tx">${s.p}，一辆车缓缓驶过，车灯拉出长长的光</div><div class="ft">还没生成</div></div><div class="ln"><b>镜 ${s.n}</b><span class="md">同源图片模型</span></div></div>`
  return SHOTS.map(card).join('')
}
function looseCards(extra = '') {
  return `<div class="card"><div class="th tcard"><p>第一场 · 夜 / 雨后外景：便利店自动门轻响，暖白灯光切开潮湿的柏油路。林薇低头核对旧怀表的时间。</p><span class="c40 mic">${ic('FileText', 'corner')} 文本</span></div><div class="ln"><b>第一场 · 分镜文稿</b></div></div>
  <div class="card"><div class="th acard"><span class="play">${ic('PlayerPlay', 'tool')}</span><div style="flex:1"><div class="scrub"><b style="width:0%"></b></div><span class="c40 mic">配音 · 0:02</span></div></div><div class="ln"><b>环境雨声与旁白配音</b><span class="c40">2s</span></div><div class="ds">低沉温柔的女声旁白，背景细雨声与远处车流</div></div>
  <div class="card"><div class="th tcard"><p>林薇：雨停之前别挂电话，我已经在便利店门口了。陆沉：往左看，霓虹灯牌下面那把黑伞。</p><span class="mic" style="color:var(--nomi-accent)">${ic('FileText', 'corner')} 转写</span></div><div class="ln"><b>对白录音转写</b></div></div>${extra}`
}
const anchors = `<span class="anc"><span class="ac"><span class="av" style="background:${ART.lin}"></span>林薇</span><span class="ac"><span class="av" style="background:${ART.store}"></span>便利店</span><span class="ac wait"><span class="av"></span>怀表 · 等定妆</span></span>`
function listBody({ headerRight, looseExtra = '', looseRight = '' }) {
  return `<div class="lv">
    <div class="sh">${ic('ChevronDown', 'corner', 'color:var(--nomi-ink-40)')}<b>分镜 · 雨夜便利店</b><span class="c40">6 镜 · 已生成 5</span>${anchors}<span style="flex:1"></span>${headerRight}</div>
    <div class="grid">${gridCards()}</div>
    <div class="sh" style="margin-top:28px">${ic('ChevronDown', 'corner', 'color:var(--nomi-ink-40)')}<b>未分组</b><span class="c40">3 个</span><span style="flex:1"></span>${looseRight}</div>
    <div class="grid">${looseCards(looseExtra)}</div>
  </div>`
}
const B_MENU = (x, y) => `<div class="menu" style="left:${x}px;top:${y}px;width:208px">
  <div class="mi">${ic('Photo', 'tool')}图片</div><div class="mi">${ic('Video', 'tool')}视频</div><div class="mi">${ic('WaveSine', 'tool')}声音</div><div class="mi">${ic('Typography', 'tool')}文字</div>
  <div class="msep"></div><div class="mi">${ic('Upload', 'tool')}导入文件<span class="hint">图 · 视频 · 音频</span></div>
  <div class="msep"></div><div class="mg">在画布里编辑</div><div class="mi">${ic('Cut', 'tool')}剪辑</div><div class="mi">${ic('ChevronRight', 'tool')}更多工具</div>
</div>`
frames.push(board('B1', 'B1 · 列表首屏 · 去掉顶部 7 颗胶囊，换成分区标题行里的一颗「+ 新建 ▾」【推荐】',
  '首屏第一眼就是分镜画面。新建收成一颗 WorkbenchButton（chevron），菜单内容复用画布加号菜单那张意图表（canvasToolbarModel），不另写一份。',
  shell({ body: listBody({ headerRight: `${wbb('新建', { icon: 'Plus', chevron: true, cls: 'open' })}${wbb('生成全部', { icon: 'PlayerPlay' })}${wbi('Dots', { sm: false, tier: 'bar' })}` }) + B_MENU(1088, 104), task: { n: 1, tone: 'busy' } }) + mk(1, 1084, 64) + mk(2, 1300, 160) + mk(3, 360, 700),
  ['分区标题行：组名 · 计数 · 角色/场景小胶囊 ··· 新建▾ · 生成全部 · ⋯（拍板稿 List 的 list.header.* 加一颗新建）。', '菜单：常用 4 种 + 导入 + 「在画布里编辑」一组（剪辑等工具节点，列表里只能落一张指路卡，所以单独分组、写清楚）。', '新建的卡落在「未分组」末尾，自动滚过去并闪一下。文本卡摘要固定 3 行裁切，修掉原先第 4 行露半截字。']))

const CANVAS_DOCK = `<div class="cdock">${['Photo', 'Video', 'WaveSine', 'Typography', 'Cut'].map((i) => tbi(i)).join('')}${vdiv()}${tbi('Upload')}${tbi('Plus')}</div>`
frames.push(board('B2', 'B2 · 列表首屏 · 和画布用同一条底部加号坞',
  '画布底部那条「图片 · 视频 · 声音 · 文字 · 剪辑 | 导入 · +」原样挪到列表底部居中。切模式时位置、样子、顺序完全不变。',
  shell({ body: listBody({ headerRight: `${wbb('生成全部', { icon: 'PlayerPlay' })}${wbi('Dots', { sm: false, tier: 'bar' })}` }) + CANVAS_DOCK, task: { n: 1, tone: 'busy' } }) + mk(1, 640, 804),
  ['同一个组件、同一个位置：用户在画布学会的，在列表直接用。代价：纯图标 7 颗（剪辑在列表里只能落指路卡），且浮在内容上会挡住最后一排卡的下半截，需要给滚动区底部留 64px。']))

frames.push(board('B3', 'B3 · 列表首屏 · 每组末尾一张「新建」卡',
  '没有任何常驻新建按钮。每个分组网格最后一格是一张虚线卡，点它弹出同一份新建菜单，新卡就落在这一组里。',
  shell({ body: listBody({ headerRight: `${wbb('生成全部', { icon: 'PlayerPlay' })}${wbi('Dots', { sm: false, tier: 'bar' })}`, looseExtra: `<div class="card"><div class="th newc">${ic('Plus', 'empty')}<b>新建</b><span class="c40 mic">图片 · 视频 · 声音 · 文字 · 导入</span></div></div>` }), task: { n: 1, tone: 'busy' } }) + mk(1, 1180, 610),
  ['新卡出生在你点的那一组，不用再拖。代价：分组很长时要滚到底才看得到；空项目仍需要居中起步卡（现有 ListCreateBar）。']))

// ═══════════ C 声音 / 文本详情 ═══════════
const AUDIO_RIGHT = `${wbi('Timeline', { sm: false, tier: 'bar' })}${wbb('去画布', { icon: 'Eye' })}${wbi('Dots', { sm: false, tier: 'bar' })}`
function c1() {
  const strip = `<div class="astrip"><span class="play lg">${ic('PlayerPlay', 'tool')}</span>${badge('配音', 'info')}<div class="scrub big" style="flex:1"><b style="width:38%"></b><span class="knob" style="left:38%"></span></div><span class="mono c60">00:01 / 00:02</span></div>`
  const center = `${strip}${composer({ prompt: '低沉温柔的女声旁白，背景细雨声与远处车流', model: '未连模型', param: '', send: 'connect' })}`
  return shell({ body: detailShell({ active: 'audio', header: detHeader({ title: '环境雨声与旁白配音', meta: '2s · 配音', right: AUDIO_RIGHT }), center }), task: { n: 1, tone: 'busy' } }) + mk(1, 760, 108) + mk(2, 1222, 64)
}
frames.push(board('C1', 'C1 · 列表大详情（声音）· 节点音频条原样放大，进度改成连续可拖的线【推荐】',
  '复用画布上的 AudioStripNode（同一个组件），只修两处：20 颗等高圆点换成连续进度线 + 拖动点；卡里不再重复印标题（顶栏已经有）。',
  c1(), ['播放钮 32 · 类型小标（info soft）· 连续进度（track ink-10 / 已播 ink-80）· 时间码等宽字。', '原先卡下面那个独立小框「下载 · ❐ · ✨ · ⓘ · 📈」拆掉：时间轴进顶栏图标，其余进 ⋯。那颗 ✨ 其实是「定稿」，换 IconLock。']))

function c2() {
  const bars = Array.from({ length: 96 }, (_, i) => { const h = 18 + Math.abs(Math.sin(i * 0.37) * 52 + Math.sin(i * 1.7) * 18); return `<i style="height:${Math.min(96, h).toFixed(0)}px;${i < 36 ? 'background:var(--nomi-ink-80)' : ''}"></i>` }).join('')
  const stageA = `<div class="abig"><div class="wave">${bars}</div><div class="row g8" style="width:100%"><span class="play lg">${ic('PlayerPlay', 'tool')}</span><span class="mono c60">00:01</span><span style="flex:1"></span>${badge('配音', 'info')}<span class="mono c60">00:02</span></div></div>`
  const center = `${stageA}${composer({ prompt: '低沉温柔的女声旁白，背景细雨声与远处车流', model: '未连模型', param: '', send: 'connect' })}`
  return shell({ body: detailShell({ active: 'audio', header: detHeader({ title: '环境雨声与旁白配音', meta: '2s · 配音', right: AUDIO_RIGHT }), center }), task: { n: 1, tone: 'busy' } }) + mk(1, 760, 130)
}
frames.push(board('C2', 'C2 · 列表大详情（声音）· 大播放台 + 真波形',
  '声音和图片一样占一块 600×200 的「画面」，波形取自音频真实峰值（WebAudio 解码，不加新依赖），点哪儿播哪儿。',
  c2(), ['好处：听觉内容在列表里第一次有了「看得见的画面」，长旁白能一眼看出停顿和段落。代价：要新写峰值提取（P0：先查现成库），画布节点仍是 88 高的条，两边长得不一样。']))

const FORMAT = ['Bold', 'Italic', 'Strikethrough', '|', 'H1', 'H2', '|', 'List', 'ListNumbers', '|', 'Link', '|', 'ArrowBackUp', 'ArrowForwardUp']
const fmtBar = (cls = '') => `<span class="fmt ${cls}">${FORMAT.map((i) => (i === '|' ? '<span class="vdiv s"></span>' : `<span class="fb">${ic(i, 'tool')}</span>`)).join('')}</span>`
const TEXT_PRESETS = `<div class="presets"><span>扩写成提示词</span>·<span class="c40">看图写描述</span>·<span>翻译</span>·<span>拆成多条</span>·<span>续写 / 改写 ${ic('ChevronDown', 'corner')}</span></div>`
function t1() {
  const doc = `<div class="doc"><div class="doch"><span class="mic c40" style="font-weight:500">文本</span><span style="flex:1"></span>${fmtBar()}</div><div class="docb">第一场 · 夜 / 雨后外景：便利店自动门轻响，暖白灯光切开潮湿的柏油路。<br/>林薇低头核对旧怀表的时间，远处车灯扫过玻璃橱窗。<span class="caret"></span></div></div>`
  const center = `${doc}${composer({ prompt: '<span class="c40">或者直接说要怎么改</span>', model: '未连模型', param: '', send: 'connect', presets: TEXT_PRESETS })}`
  return shell({ body: detailShell({ active: 'text', header: detHeader({ title: '第一场 · 分镜文稿', right: `${wbb('去画布', { icon: 'Eye' })}${wbi('Dots', { sm: false, tier: 'bar' })}` }), center }), task: { n: 1, tone: 'busy' } }) + mk(1, 1060, 110) + mk(2, 660, 110)
}
frames.push(board('T1', 'T1 · 列表大详情（文本）· 聚焦时排版条出现在卡片页眉右侧【推荐】',
  '去掉画布专属的「⠿ 拖动把手」和悬在卡外的大胶囊；手写文稿不再挂「已生成」。排版按钮与创作区同一份（useRichTextActions + RichTextActionButton），工具档 16/2。',
  t1(), ['排版条只在正文聚焦时出现，不聚焦时页眉只有「文本」两个字。', '页眉左侧没有拖动把手——列表里拖不动，就不画会动的样子。']))

function t2() {
  const doc = `<div class="doc" style="position:relative"><div class="doch"><span class="mic c40" style="font-weight:500">文本</span></div><div class="docb">第一场 · 夜 / 雨后外景：便利店自动门轻响，<span class="sel">暖白灯光切开潮湿的柏油路</span>。<br/>林薇低头核对旧怀表的时间，远处车灯扫过玻璃橱窗。</div>
    <span class="bubble">${['Bold', 'Italic', 'Strikethrough'].map((i) => `<span class="fb">${ic(i, 'tool')}</span>`).join('')}<span class="vdiv s"></span>${['H1', 'H2'].map((i) => `<span class="fb">${ic(i, 'tool')}</span>`).join('')}<span class="vdiv s"></span><span class="fb">${ic('Link', 'tool')}</span><span class="vdiv s"></span><span class="tbb" style="min-height:28px;padding:0 8px">${ic('Sparkles', 'tool')}<span>AI 改写</span></span></span></div>`
  const center = `${doc}${composer({ prompt: '<span class="c40">或者直接说要怎么改</span>', model: '未连模型', param: '', send: 'connect', presets: TEXT_PRESETS })}`
  return shell({ body: detailShell({ active: 'text', header: detHeader({ title: '第一场 · 分镜文稿', right: `${wbb('去画布', { icon: 'Eye' })}${wbi('Dots', { sm: false, tier: 'bar' })}` }), center }), task: { n: 1, tone: 'busy' } }) + mk(1, 900, 140)
}
frames.push(board('T2', 'T2 · 列表大详情（文本）· 选中文字才浮出排版 + AI 改写',
  '平时卡上一个按钮都没有；选中一段字，紧贴选区上方浮出一条小工具条，和创作页选中文字时的浮条是同一族。',
  t2(), ['最干净；选区改写入口就在选中的那段字旁边。代价：标题 / 列表这类「整段」排版也要先选中才出现，不选中时找不到。']))

// ═══════════ D 任务中心 ═══════════
const tcHead = () => `<div class="tch">${ic('Progress', 'tool', 'color:var(--nomi-ink-80)')}<b>任务</b><span style="flex:1"></span>${wbi('X')}</div>`
const sect = (icon, label, n, note = '') => `<div class="tcs">${icon}<span>${label}</span><span>${n}</span>${note ? `<span class="acc">· ${note}</span>` : ''}</div>`
const prog = (p) => `<div class="prog"><b style="width:${p}%"></b></div>`
const trow = ({ t, sub, subTone = '', money = '', action = '', extra = '', muted = false }) => `<div class="trow ${muted ? 'muted' : ''}"><div style="flex:1;min-width:0"><div class="tt">${t}</div><div class="ts ${subTone}">${sub}</div>${money ? `<div class="tm">${money}</div>` : ''}${extra}</div>${action}</div>`
const panel = (inner, x = 1048) => `<div class="tcp" style="left:${x}px">${tcHead()}${inner}</div>`
function d1() {
  const inner = `${sect(loadMark(), '进行中', 1)}
    ${trow({ t: '镜 03 · 视频', sub: '生成中 · 33%', extra: `${prog(33)}<div class="tl">${ic('Lock', 'corner')}已交给云端，停不下来</div>` })}
    ${sect(ic('AlertTriangle', 'corner'), '要你处理', 2)}
    ${trow({ t: '镜 05 · 图片', sub: '<span class="dg">提示词被拦截</span> · 0 积分 · 已退回', action: wbb('重试', { icon: 'Refresh' }) })}
    ${trow({ t: '镜 02 · 视频', sub: '结果在云端，还没取回', action: wbb('免费取回', { icon: 'CloudDownload' }) })}
    ${sect(ic('Check', 'corner'), '最近记录', 3)}
    ${trow({ t: '镜 01 · 图片', sub: '已完成', money: '0.8 积分' })}
    ${trow({ t: '镜 04 · 视频', sub: '已完成', money: '1.5 积分 · <span class="wn">样片 · 剩 2 天</span>' })}
    ${trow({ t: '镜 01 · 图片', sub: '没生成出来 · 提示词被拦截', money: '0 积分 · 已退回', muted: true })}
    <div class="tcf">记录跟着项目保存，关掉再开也在</div>`
  return shell({ body: listBody({ headerRight: `${wbb('新建', { icon: 'Plus', chevron: true })}${wbb('生成全部', { icon: 'PlayerPlay' })}${wbi('Dots', { sm: false, tier: 'bar' })}` }), overlay: panel(inner), task: { n: 3, tone: 'attn', open: true } }) + mk(1, 1302, 10) + mk(2, 1030, 190) + mk(3, 1030, 352) + mk(4, 1030, 470)
}
frames.push(board('D1', 'D1 · 任务中心 · 三段：进行中 / 要你处理 / 最近记录【推荐】',
  '只有「现在还没解决的事」才进中间那段、才让顶栏变色；已经翻篇的失败（退了钱、或者这一镜后来已经成功）沉到「最近记录」当账本，灰字、不挂重试。',
  d1(), [
    '顶栏「任务」：数字 = 进行中 + 要你处理；只有「要你处理」不为 0 才用 danger 色，只剩记录时回到中性、不显示数字。',
    '进行中：APIMart 真百分比用 DesignProgress（不再手写 3px 条）；分组图标用品牌加载标 NomiLoadingMark（不再 IconLoader2）。',
    '要你处理：每行一颗 WorkbenchButton sm。失败原因只写分类后的一句人话（「提示词被拦截」），英文原话留在节点错误卡的「技术详情」。',
    '最近记录：同一镜头之前那次失败，因为后来成功了，自动变灰、不再计入失败、没有重试钮。',
  ]))

function d2() {
  const sub = (a, b, c) => `<div class="hist"><span>${a}</span><span class="c40">${b}</span><span class="c40" style="margin-left:auto">${c}</span></div>`
  const inner = `<div style="height:6px"></div>
    ${trow({ t: '镜 03 · 视频', sub: `${loadMark(11)} 生成中 · 33%`, extra: prog(33) })}
    ${trow({ t: '镜 05 · 图片', sub: '<span class="dg">提示词被拦截</span> · 0 积分 · 已退回', action: wbb('重试', { icon: 'Refresh' }) })}
    ${trow({ t: '镜 02 · 视频', sub: '结果在云端，还没取回', action: wbb('免费取回', { icon: 'CloudDownload' }) })}
    ${trow({ t: '镜 01 · 图片', sub: '已完成 · 试了 2 次', money: '共 0.8 积分', action: `<span class="wbi sm">${ic('ChevronUp', 'tool')}</span>`, extra: `${sub('第 2 次 · 已完成', '0.8 积分', '13:02')}${sub('第 1 次 · 提示词被拦截', '0 积分 · 已退回', '12:58')}` })}
    ${trow({ t: '镜 04 · 视频', sub: '已完成', money: '1.5 积分 · <span class="wn">样片 · 剩 2 天</span>' })}`
  return shell({ body: listBody({ headerRight: `${wbb('新建', { icon: 'Plus', chevron: true })}${wbb('生成全部', { icon: 'PlayerPlay' })}${wbi('Dots', { sm: false, tier: 'bar' })}` }), overlay: panel(inner), task: { n: 3, tone: 'attn', open: true } }) + mk(1, 1030, 330)
}
frames.push(board('D2', 'D2 · 任务中心 · 一个镜头一行，历次尝试折叠在里面',
  '面板按镜头去重：每镜只显示「最新的结果」，之前的尝试点开才看到。旧失败天然被新结果盖住，不需要任何「已读」规则。',
  d2(), ['镜 01 展开：第 2 次成功 / 第 1 次被拦截（已退回）。这一行整体是「已完成」，所以不算失败。代价：同一镜头同时在跑两次时只能显示一行，并发时要在行里写「2 个在跑」。']))

function d3() {
  const segTabs = (on) => `<div class="tcseg"><span class="${on === 0 ? 'on' : ''}">进行中 <i>3</i></span><span class="${on === 1 ? 'on' : ''}">记录 <i>5</i></span></div>`
  const live = `${segTabs(0)}<div class="attn">${ic('AlertTriangle', 'tool')}<span>2 个需要你处理</span></div>
    ${trow({ t: '镜 05 · 图片', sub: '<span class="dg">提示词被拦截</span> · 0 积分 · 已退回', action: wbb('重试', { icon: 'Refresh' }) })}
    ${trow({ t: '镜 02 · 视频', sub: '结果在云端，还没取回', action: wbb('免费取回', { icon: 'CloudDownload' }) })}
    ${trow({ t: '镜 03 · 视频', sub: `${loadMark(11)} 生成中 · 33%`, extra: prog(33) })}`
  const ledger = `${segTabs(1)}<div class="tday"><span>今天</span><span class="c40">共 2.3 积分</span></div>
    ${trow({ t: '镜 01 · 图片', sub: '已完成 · 13:02', money: '0.8 积分' })}
    ${trow({ t: '镜 04 · 视频', sub: '已完成 · 12:40', money: '1.5 积分 · <span class="wn">样片 · 剩 2 天</span>' })}
    ${trow({ t: '镜 01 · 图片', sub: '提示词被拦截 · 12:58', money: '0 积分 · 已退回', muted: true })}
    ${trow({ t: '镜 05 · 图片', sub: '提示词被拦截 · 12:57', money: '0 积分 · 已退回', muted: true })}`
  return shell({ body: listBody({ headerRight: `${wbb('新建', { icon: 'Plus', chevron: true })}${wbb('生成全部', { icon: 'PlayerPlay' })}${wbi('Dots', { sm: false, tier: 'bar' })}` }), overlay: panel(live, 652) + panel(ledger, 1048), task: { n: 3, tone: 'attn', open: true } }) + mk(1, 636, 100) + mk(2, 1032, 100)
}
frames.push(board('D3', 'D3 · 任务中心 · 两个标签：进行中 | 记录（左右两块是同一个面板的两个标签）',
  '面板顶部一个分段切换（复用现役 NomiSegmented）。「进行中」只放还没结束的事，要你处理的排最上面；「记录」是按天分组的账本，带当天合计积分。',
  d3(), ['「进行中」标签：要你处理的先说，再是在跑的。没有任何事时整个标签显示空态（DesignEmptyState）。', '「记录」标签：按天分组、带合计，失败都是灰字账目。代价：多一次点击才看到账；一眼看不到全貌。']))

// ── 样式：值全部来自 nomi-tokens.css / tailwind.config.ts / 组件类名 ──
const TOKENS_L = `--nomi-bg:oklch(0.985 0.003 90);--nomi-paper:oklch(1 0 0);--nomi-ink:oklch(0.22 0.01 80);--nomi-ink-80:oklch(0.32 0.01 80);--nomi-ink-60:oklch(0.50 0.01 80);--nomi-ink-40:oklch(0.68 0.01 80);--nomi-ink-30:oklch(0.78 0.01 80);--nomi-ink-20:oklch(0.88 0.005 80);--nomi-ink-10:oklch(0.94 0.003 80);--nomi-ink-05:oklch(0.97 0.003 80);--nomi-chrome:oklch(0.97 0.003 80);--nomi-line:oklch(0.91 0.004 80);--nomi-line-soft:oklch(0.95 0.003 80);--nomi-accent:oklch(0.55 0.13 250);--nomi-accent-soft:color-mix(in srgb,oklch(0.55 0.13 250) 12%,oklch(1 0 0));--nomi-danger:oklch(0.55 0.13 25);--nomi-danger-ink:oklch(0.45 0.13 25);--nomi-danger-soft:oklch(0.955 0.021 25);--nomi-warning-ink:oklch(0.45 0.085 72);--nomi-warning-soft:oklch(0.968 0.024 72);--nomi-warning-edge:oklch(0.905 0.07 72);--nomi-success-ink:oklch(0.45 0.09 145);--nomi-success-soft:oklch(0.962 0.033 145);--nomi-info-ink:oklch(0.45 0.13 250);--nomi-info-soft:oklch(0.957 0.021 250);--nomi-logo-ground:oklch(0.22 0.01 80);--nomi-shadow-sm:0 1px 2px oklch(0 0 0/.04),0 1px 1px oklch(0 0 0/.03);--nomi-shadow-md:0 2px 4px oklch(0 0 0/.04),0 8px 24px oklch(0 0 0/.06);--nomi-shadow-lg:0 4px 8px oklch(0 0 0/.05),0 20px 50px oklch(0 0 0/.08);--wb-hover:rgba(60,60,67,.06);--dot:oklch(0.88 0.005 80)`
const TOKENS_D = `--nomi-bg:oklch(0.18 0.006 80);--nomi-paper:oklch(0.235 0.007 80);--nomi-ink:oklch(0.93 0.006 85);--nomi-ink-80:oklch(0.84 0.006 85);--nomi-ink-60:oklch(0.70 0.006 85);--nomi-ink-40:oklch(0.62 0.006 85);--nomi-ink-30:oklch(0.50 0.006 85);--nomi-ink-20:oklch(0.42 0.006 85);--nomi-ink-10:oklch(0.34 0.006 85);--nomi-ink-05:oklch(0.30 0.006 85);--nomi-chrome:oklch(0.155 0.006 80);--nomi-line:oklch(0.36 0.007 80);--nomi-line-soft:oklch(0.31 0.007 80);--nomi-accent:oklch(0.70 0.13 250);--nomi-accent-soft:color-mix(in srgb,oklch(0.70 0.13 250) 26%,oklch(0.235 0.007 80));--nomi-danger:oklch(0.72 0.13 25);--nomi-danger-ink:oklch(0.82 0.13 25);--nomi-danger-soft:oklch(0.3 0.048 25);--nomi-warning-ink:oklch(0.82 0.085 72);--nomi-warning-soft:oklch(0.295 0.04 72);--nomi-warning-edge:oklch(0.395 0.058 72);--nomi-success-ink:oklch(0.82 0.09 145);--nomi-success-soft:oklch(0.295 0.042 145);--nomi-info-ink:oklch(0.82 0.13 250);--nomi-info-soft:oklch(0.295 0.045 250);--nomi-logo-ground:oklch(0.30 0.01 80);--nomi-shadow-sm:0 1px 2px oklch(0 0 0/.32),0 1px 1px oklch(0 0 0/.22);--nomi-shadow-md:0 2px 5px oklch(0 0 0/.30),0 14px 34px oklch(0 0 0/.32);--nomi-shadow-lg:0 4px 10px oklch(0 0 0/.30),0 24px 64px oklch(0 0 0/.40);--wb-hover:oklch(1 0 0/.055);--dot:oklch(0.30 0.006 85)`
const CSS = `
body{margin:0;background:#fff}
*{box-sizing:border-box}
.L{${TOKENS_L}}.D{${TOKENS_D}}
.board{display:flex;flex-direction:column;gap:16px;padding:24px;width:1488px;background:oklch(1 0 0);font-family:Inter,-apple-system,"PingFang SC",system-ui,sans-serif;color:oklch(0.22 0.01 80)}
.bh h1{margin:0;font-size:16px;line-height:24px;font-weight:600}.bh p{margin:4px 0 0;font-size:13px;line-height:20px;color:oklch(0.50 0.01 80)}
.lg{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 24px}
.lg div{display:flex;gap:8px;font-size:12px;line-height:19px;color:oklch(0.32 0.01 80)}
.lg i{font-style:normal;flex:none;width:18px;height:18px;border-radius:999px;background:oklch(0.55 0.13 250);color:#fff;font-size:11px;font-weight:700;display:inline-flex;align-items:center;justify-content:center}
.mk{position:absolute;width:20px;height:20px;border-radius:999px;background:oklch(0.55 0.13 250);color:#fff;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 2px #fff;z-index:50;font-family:Inter,sans-serif}
.nm{font-family:Inter,-apple-system,"PingFang SC",system-ui,sans-serif;color:var(--nomi-ink);font-size:13px;line-height:20px;-webkit-font-smoothing:antialiased}
.ico{flex:none;display:block}
.win{position:relative;width:1440px;height:900px;overflow:hidden;background:var(--nomi-chrome);box-shadow:0 0 0 1px var(--nomi-line)}
.row{display:flex;align-items:center}.g2{gap:2px}.g6{gap:6px}.g8{gap:8px}
.c40{color:var(--nomi-ink-40)}.c60{color:var(--nomi-ink-60)}.mic{font-size:11px;line-height:16px;display:inline-flex;align-items:center;gap:4px}.mono{font-family:ui-monospace,"SF Mono",Menlo,monospace;font-size:12px;font-variant-numeric:tabular-nums}
.tb{position:absolute;left:0;top:0;right:0;height:40px;display:grid;grid-template-columns:1fr auto 1fr;align-items:center}
.tb-l{display:flex;align-items:center;gap:10px;padding-left:76px}.proj{display:flex;align-items:center;gap:4px;font-weight:500}.proj .ico{color:var(--nomi-ink-40)}
.tb-c{display:flex;align-items:center;gap:8px}
.seg{display:inline-flex;align-items:center;height:30px;padding:2px;border-radius:999px;background:var(--nomi-ink-10)}
.seg span{height:26px;padding:0 12px;border-radius:999px;display:inline-flex;align-items:center;gap:6px;color:var(--nomi-ink-60)}
.seg .on{background:var(--nomi-paper);color:var(--nomi-ink);font-weight:600;box-shadow:var(--nomi-shadow-sm)}.seg i{font-style:normal;font-weight:400;font-size:11px;color:var(--nomi-ink-40)}
.tb-r{display:flex;align-items:center;justify-content:flex-end;gap:2px;padding-right:12px}
.tbtn{height:28px;min-width:28px;padding:0 5px;border-radius:6px;display:inline-flex;align-items:center;gap:4px;color:var(--nomi-ink-60)}.tbtn.open{background:var(--nomi-ink-10)}.tbtn.attn{color:var(--nomi-danger)}
.tbadge{height:16px;min-width:16px;padding:0 4px;border-radius:999px;font-size:11px;font-weight:500;display:inline-flex;align-items:center;justify-content:center;font-variant-numeric:tabular-nums}
.tbadge.busy{background:var(--nomi-accent);color:var(--nomi-paper)}.tbadge.attn{background:var(--nomi-danger-soft);color:var(--nomi-danger-ink)}.tbadge.calm{background:var(--nomi-info-soft);color:var(--nomi-info-ink)}
.face{width:22px;height:22px;margin-left:4px;border-radius:6px;background:var(--nomi-logo-ground);display:inline-flex;align-items:center;justify-content:center;gap:3px}.face b{width:3px;height:8px;border-radius:2px;background:#fff}
.rail{position:absolute;left:0;top:40px;bottom:0;width:60px;display:flex;flex-direction:column;align-items:center;padding:6px 0 10px;gap:4px}
.ri{width:48px;height:48px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;color:var(--nomi-ink-60);font-size:11px;line-height:13px}
.rdiv{width:24px;height:1px;background:var(--nomi-line);margin:6px 0}
.work{position:absolute;left:60px;top:40px;right:8px;bottom:8px;border-radius:10px;background:var(--nomi-paper);box-shadow:0 0 0 1px var(--nomi-line-soft);overflow:hidden}
.dock{position:absolute;left:0;right:0;bottom:0;height:36px;display:flex;align-items:center;gap:8px;padding:0 6px 0 14px;background:var(--nomi-paper);border-top:1px solid var(--nomi-line-soft);font-size:12px}.dock b{font-weight:500;color:var(--nomi-ink-80)}
.wbb{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 12px;border-radius:7px;font-weight:500;font-size:13px;white-space:nowrap;border:1px solid var(--nomi-line-soft);background:var(--nomi-paper);color:var(--nomi-ink)}
.wbb.sm{height:28px;font-size:12px}.wbb.pri{background:var(--nomi-ink);color:var(--nomi-paper);border-color:var(--nomi-ink)}.wbb.open{background:var(--wb-hover)}
.wbi{width:32px;height:32px;display:inline-grid;place-items:center;border-radius:7px;color:var(--nomi-ink-60);flex:none}.wbi.sm{width:28px;height:28px}.wbi.dis{opacity:.4}
.tbb{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:32px;padding:0 12px;border-radius:6px;font-size:13px;color:var(--nomi-ink-80);white-space:nowrap}.tbb.ic{width:32px;padding:0}
.split{display:inline-flex;align-items:center}.split .tbb:first-child{padding-right:4px}
.shell{display:inline-flex;align-items:center;gap:4px;min-height:36px;padding:4px 6px;border:1px solid var(--nomi-line);border-radius:10px;background:var(--nomi-paper);box-shadow:var(--nomi-shadow-sm)}
.vdiv{width:1px;height:20px;background:var(--nomi-line);margin:0 4px;flex:none}.vdiv.s{height:16px;margin:0 3px}
.badge{display:inline-flex;align-items:center;height:20px;padding:0 7px;border-radius:999px;font-size:11px;font-weight:500;flex:none}.badge.info{background:var(--nomi-info-soft);color:var(--nomi-info-ink)}.badge.ok{background:var(--nomi-success-soft);color:var(--nomi-success-ink)}
.menu{position:absolute;z-index:40;padding:4px;border-radius:10px;background:var(--nomi-paper);box-shadow:inset 0 0 0 1px var(--nomi-line),var(--nomi-shadow-lg)}
.mi{display:flex;align-items:center;gap:8px;min-height:32px;padding:0 8px;border-radius:10px;font-size:13px;color:var(--nomi-ink)}.mi .ico{color:var(--nomi-ink-60)}.mi:first-child{background:var(--nomi-ink-05)}
.hint{margin-left:auto;font-size:11px;color:var(--nomi-ink-40);white-space:nowrap}
.msep{height:1px;background:var(--nomi-line-soft);margin:4px 2px}.mg{font-size:11px;color:var(--nomi-ink-40);padding:4px 8px 2px}
.art{position:absolute;inset:0;display:block}
.ld{position:absolute;left:0;top:0;right:0;bottom:36px;display:flex}
.col{width:288px;flex:none;border-right:1px solid var(--nomi-line-soft);overflow:hidden;padding-bottom:8px}
.colh{height:52px;display:flex;align-items:center;gap:8px;padding:0 16px}.colh b{font-weight:600}
.rows{display:flex;flex-direction:column;gap:2px;padding:0 8px}
.rrow{display:flex;align-items:center;gap:10px;padding:6px 8px;border-radius:10px}.rrow.on{background:var(--nomi-accent-soft)}
.rth{position:relative;width:80px;height:45px;border-radius:6px;overflow:hidden;flex:none}.rth.dr{background:var(--nomi-ink-05);display:grid;place-items:center;color:var(--nomi-ink-40)}
.rtx{min-width:0;flex:1}.rl{display:flex;gap:6px;align-items:baseline}.rl b{font-size:12px;font-weight:600;white-space:nowrap}.rl span{font-size:11px;color:var(--nomi-ink-40);white-space:nowrap}
.rds{font-size:12px;color:var(--nomi-ink-60);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px}
.det{flex:1;min-width:0;display:flex;flex-direction:column}
.deth{height:52px;flex:none;display:flex;align-items:center;gap:8px;padding:0 12px;border-bottom:1px solid var(--nomi-line-soft)}.dt{font-size:16px;font-weight:600}.dm{font-size:12px;color:var(--nomi-ink-40)}
.detb{flex:1;display:flex;min-height:0}
.axis{flex:1;display:flex;flex-direction:column;align-items:center;padding:16px 24px 24px}
.stage{position:relative;border-radius:10px;overflow:hidden;flex:none;box-shadow:inset 0 0 0 1px var(--nomi-line-soft)}
.rect{position:absolute;border:1px solid oklch(1 0 0/.18);border-radius:6px;background:oklch(0.2 0.02 260/.35)}
.ver{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--nomi-ink-40);font-variant-numeric:tabular-nums}
.cmp{width:600px;margin-top:16px;background:var(--nomi-paper);border-radius:10px;box-shadow:inset 0 0 0 1px var(--nomi-line),var(--nomi-shadow-md);padding:12px;display:flex;flex-direction:column;gap:10px}
.sq{width:40px;height:40px;border-radius:8px;display:inline-grid;place-items:center;background:var(--nomi-ink-10);color:var(--nomi-ink-80)}
.prompt{min-height:44px;font-size:13px;line-height:20px}
.chip{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 8px;border-radius:999px;box-shadow:inset 0 0 0 1px var(--nomi-line);font-size:13px;white-space:nowrap}.chip.f{background:var(--nomi-ink-10);box-shadow:none}
.brand{width:16px;height:16px;border-radius:999px;box-shadow:inset 0 0 0 1px var(--nomi-line);display:inline-grid;place-items:center;font-size:9px}
.ib{width:28px;height:28px;display:inline-grid;place-items:center;color:var(--nomi-ink-80)}
.nbtn{width:20px;height:20px;border-radius:5px;background:var(--nomi-logo-ground);color:#fff;font-size:11px;font-weight:700;display:inline-grid;place-items:center;margin:0 4px}
.go{width:30px;height:30px;border-radius:999px;background:var(--nomi-ink);color:var(--nomi-paper);display:inline-grid;place-items:center}
.presets{display:flex;align-items:center;gap:6px;font-size:13px;color:var(--nomi-ink-30)}.presets span{color:var(--nomi-ink-80);display:inline-flex;align-items:center;gap:2px}.presets .c40{color:var(--nomi-ink-40)}
.side{width:272px;flex:none;border-left:1px solid var(--nomi-line-soft);padding:8px 8px 16px;overflow:hidden}
.psec{padding:3px 0;border-bottom:1px solid var(--nomi-line-soft)}.psec:last-child{border-bottom:0}
.pgh{font-size:11px;color:var(--nomi-ink-40);padding:4px 8px}
.prow{display:flex;align-items:center;gap:8px;height:27px;padding:0 8px;border-radius:6px;color:var(--nomi-ink-80)}.prow .ico{color:var(--nomi-ink-60)}
.kv{display:flex;justify-content:space-between;padding:1px 8px;font-size:12px;color:var(--nomi-ink-60)}.kv b{font-weight:500;color:var(--nomi-ink-80)}
.lv{position:absolute;left:0;top:0;right:0;bottom:36px;padding:20px 32px;overflow:hidden}
.sh{display:flex;align-items:center;gap:10px;height:32px}.sh b{font-size:14px;font-weight:600}.sh .c40{font-size:12px}
.anc{display:flex;gap:6px;margin-left:4px}.ac{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 8px 0 3px;border-radius:999px;background:var(--nomi-ink-05);font-size:12px;color:var(--nomi-ink-80)}.ac.wait{color:var(--nomi-ink-60)}
.av{width:18px;height:18px;border-radius:999px;flex:none}.ac.wait .av{border:1px dashed var(--nomi-ink-30)}
.grid{display:grid;grid-template-columns:repeat(4,256px);gap:20px 24px;margin-top:12px}
.card{width:256px}.th{position:relative;width:256px;height:144px;border-radius:10px;overflow:hidden}
.ln{display:flex;align-items:baseline;gap:8px;margin-top:8px}.ln b{font-size:13px;font-weight:600}.md{margin-left:auto;font-size:12px;color:var(--nomi-ink-40)}
.ds{margin-top:2px;font-size:12px;line-height:18px;color:var(--nomi-ink-60);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.draft{width:256px;height:144px;border-radius:10px;background:var(--nomi-ink-05);box-shadow:inset 0 0 0 1px var(--nomi-line-soft);padding:14px 16px;display:flex;flex-direction:column}
.draft .tx{font-size:13px;line-height:20px;color:var(--nomi-ink-80);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}.draft .ft{margin-top:auto;font-size:12px;color:var(--nomi-ink-40)}
.tcard{background:var(--nomi-ink-05);padding:14px;display:flex;flex-direction:column;gap:8px}.tcard p{margin:0;font-size:13px;line-height:20px;color:var(--nomi-ink-80);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.acard{background:var(--nomi-ink-05);padding:0 16px;display:flex;align-items:center;gap:12px}
.play{width:32px;height:32px;border-radius:999px;background:var(--nomi-ink);color:var(--nomi-paper);display:inline-grid;place-items:center;flex:none}.play.lg{width:36px;height:36px}
.scrub{position:relative;height:4px;border-radius:2px;background:var(--nomi-ink-10);margin-bottom:6px}.scrub b{position:absolute;left:0;top:0;bottom:0;border-radius:2px;background:var(--nomi-ink-80)}.scrub.big{margin:0}
.knob{position:absolute;top:50%;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:999px;background:var(--nomi-paper);box-shadow:0 0 0 1px var(--nomi-line),var(--nomi-shadow-sm)}
.newc{border:1px dashed var(--nomi-ink-20);background:transparent;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;color:var(--nomi-ink-60)}.newc b{font-size:13px;font-weight:500;color:var(--nomi-ink-80)}
.cdock{position:absolute;left:50%;bottom:52px;transform:translateX(-50%);display:flex;align-items:center;gap:2px;padding:4px 6px;border-radius:10px;background:var(--nomi-paper);box-shadow:inset 0 0 0 1px var(--nomi-line),var(--nomi-shadow-md)}
.astrip{width:600px;height:88px;border-radius:10px;background:var(--nomi-paper);box-shadow:inset 0 0 0 1px var(--nomi-line),var(--nomi-shadow-md);display:flex;align-items:center;gap:14px;padding:0 18px}
.abig{width:600px;height:200px;border-radius:10px;background:var(--nomi-ink-05);box-shadow:inset 0 0 0 1px var(--nomi-line-soft);display:flex;flex-direction:column;justify-content:space-between;padding:20px 18px 14px}
.wave{display:flex;align-items:center;gap:2px;height:110px}.wave i{flex:1;border-radius:2px;background:var(--nomi-ink-20)}
.doc{width:600px;height:240px;border-radius:10px;background:var(--nomi-paper);box-shadow:inset 0 0 0 1px var(--nomi-line),var(--nomi-shadow-md);display:flex;flex-direction:column}
.doch{min-height:36px;display:flex;align-items:center;gap:6px;padding:0 6px 0 12px;border-bottom:1px solid var(--nomi-line-soft)}
.docb{padding:12px;font-size:13px;line-height:22px;color:var(--nomi-ink-80)}
.fmt{display:inline-flex;align-items:center;gap:0}.fb{width:28px;height:28px;display:inline-grid;place-items:center;border-radius:6px;color:var(--nomi-ink-60)}
.caret{display:inline-block;width:1px;height:16px;background:var(--nomi-ink);vertical-align:-3px;margin-left:1px}
.sel{background:var(--nomi-accent-soft);border-radius:2px}
.bubble{position:absolute;left:150px;top:6px;display:inline-flex;align-items:center;padding:3px 4px;border-radius:10px;background:var(--nomi-paper);box-shadow:inset 0 0 0 1px var(--nomi-line),var(--nomi-shadow-md)}
.tcp{position:absolute;top:48px;width:380px;border-radius:16px;background:var(--nomi-paper);box-shadow:inset 0 0 0 1px var(--nomi-line),var(--nomi-shadow-lg);overflow:hidden;z-index:30}
.tch{display:flex;align-items:center;gap:8px;padding:10px 8px 8px 14px;border-bottom:1px solid var(--nomi-line)}.tch b{font-size:16px;font-weight:500}
.tcs{display:flex;align-items:center;gap:6px;padding:10px 14px 4px;font-size:11px;color:var(--nomi-ink-60)}.tcs .ico{color:var(--nomi-ink-40)}.tcs .acc{color:var(--nomi-accent)}
.trow{display:flex;gap:10px;align-items:flex-start;padding:8px 14px}.trow .wbb{flex:none}
.tt{font-size:13px;color:var(--nomi-ink)}.ts{font-size:11px;line-height:16px;margin-top:2px;color:var(--nomi-ink-60);display:flex;align-items:center;gap:4px}.tm{font-size:11px;line-height:16px;color:var(--nomi-ink-60);margin-top:1px;font-variant-numeric:tabular-nums}
.trow.muted .tt,.trow.muted .ts,.trow.muted .tm{color:var(--nomi-ink-40)}
.dg{color:var(--nomi-danger-ink)}.wn{color:var(--nomi-warning-ink)}
.prog{height:4px;border-radius:2px;background:var(--nomi-ink-10);margin-top:6px;overflow:hidden}.prog b{display:block;height:100%;background:var(--nomi-accent)}
.tl{display:flex;align-items:center;gap:4px;font-size:11px;color:var(--nomi-ink-40);margin-top:6px}
.tcf{padding:8px 14px 12px;font-size:11px;color:var(--nomi-ink-40);border-top:1px solid var(--nomi-line-soft);margin-top:4px}
.lm{display:inline-block;flex:none;animation:none;opacity:.85}
.hist{display:flex;gap:6px;font-size:11px;line-height:16px;color:var(--nomi-ink-60);padding:4px 0 0 10px;border-left:2px solid var(--nomi-line-soft);margin-top:6px}
.tcseg{display:flex;margin:10px 14px 4px;padding:2px;border-radius:999px;background:var(--nomi-ink-10)}.tcseg span{flex:1;height:26px;border-radius:999px;display:flex;align-items:center;justify-content:center;gap:4px;font-size:12px;color:var(--nomi-ink-60)}.tcseg .on{background:var(--nomi-paper);color:var(--nomi-ink);font-weight:500;box-shadow:var(--nomi-shadow-sm)}.tcseg i{font-style:normal;font-size:11px;color:var(--nomi-ink-40)}
.attn{display:flex;align-items:center;gap:6px;margin:8px 14px 2px;padding:6px 10px;border-radius:6px;background:var(--nomi-warning-soft);color:var(--nomi-warning-ink);font-size:12px;box-shadow:inset 0 0 0 1px var(--nomi-warning-edge)}
.tday{display:flex;justify-content:space-between;padding:10px 14px 2px;font-size:11px;color:var(--nomi-ink-60)}
`
const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>生成工作台与任务中心 · 设计探索稿</title><style>${CSS}</style></head><body>${frames.join('\n')}</body></html>`
fs.writeFileSync(path.join(HERE, 'board.html'), html)
process.stdout.write(`frames ${frames.length} icons ${iconCache.size}\n`)
