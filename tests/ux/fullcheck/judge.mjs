// 全量体检的判据（纯函数，不碰驱动、不碰文件）：点了有没有反应、该不该点、弹层关没关、焦点回没回、对得上清单哪一项。
// 单测在 judge.node-test.mjs：一组已知死的、一组已知活的；「全判活」要让死的那组红，「全判死」要让活的那组红。

const norm = (text) => String(text ?? '').replace(/\s+/g, ' ').trim()

/** DOM 摘要里算「可见变化」的字段（焦点 active 单列，不算——点一下按钮焦点本来就会挪到它身上）。 */
export const DIGEST_FIELDS = ['where', 'hash', 'textHash', 'contentHash', 'layers', 'expanded', 'statesHash', 'visibleCount']

const layerKey = (layers = []) => layers.map((layer) => `${layer.role}:${layer.label}`).sort().join('|')

/** 两份 DOM 摘要差在哪些字段（顺序同 DIGEST_FIELDS）。 */
export function diffDigest(before, after) {
  if (!before || !after) return ['unreadable']
  return DIGEST_FIELDS.filter((field) => {
    if (field === 'layers') return layerKey(before.layers) !== layerKey(after.layers)
    return before[field] !== after[field]
  })
}

/**
 * 点一下的结论。
 * obs = {
 *   target: { disabled, editable, selectedLike },        // 被点元素点之前的样子
 *   dom: { changed: [...字段], idleChanged: [...字段] },   // 点前点后差的字段；没点时自己也会变的字段（自动播放、光标…）
 *   shot: { outsidePx, thresholdPx, unusable },          // 截图差：去掉「没点时自己也变的像素」和目标自身框（悬停 / 焦点环）以后还变了多少像素
 *   focusOnTarget,                                        // 点完焦点落在它身上
 * }
 * 结论：alive（有可见反应）/ suspect-dead（疑似死按钮）/ disabled（禁用，没反应是对的）/
 *      already-selected（已经选中的页签 / 选项，再点没变化是对的）/ inconclusive（屏幕自己在动，判不了）。
 */
export function judgeClick(obs) {
  const idle = new Set(obs.dom?.idleChanged ?? [])
  const domReal = (obs.dom?.changed ?? []).filter((field) => !idle.has(field))
  const domNoiseOnly = (obs.dom?.changed ?? []).length > 0 && domReal.length === 0
  const shotReal = !obs.shot?.unusable && (obs.shot?.outsidePx ?? 0) > (obs.shot?.thresholdPx ?? Infinity)
  if (domReal.length || shotReal) {
    return { verdict: 'alive', why: [...domReal.map((field) => `dom:${field}`), ...(shotReal ? [`shot:${obs.shot.outsidePx}px`] : [])] }
  }
  if (obs.target?.editable && obs.focusOnTarget) return { verdict: 'alive', why: ['focus:field'] }
  if (obs.target?.disabled) return { verdict: 'disabled', why: ['disabled'] }
  if (domNoiseOnly) return { verdict: 'inconclusive', why: ['idle-noise'] }
  if (obs.target?.selectedLike) return { verdict: 'already-selected', why: ['selected'] }
  return { verdict: 'suspect-dead', why: ['no-visible-change'] }
}

/** 元素点之前是不是「已经选中」的那种（页签 / 选项 / 分段按下）。 */
export function selectedLike(item) {
  return item.selected === 'true' || item.current === 'page' || item.current === 'true' || item.checked === 'true'
    || (item.pressed === 'true' && /^(tab|option|radio|menuitemradio)$/.test(item.role || ''))
}

// ── 风险：按元素自己的文字 / aria 判（大多数控件没有钩子，对不上清单也要判），再和清单里的风险取高 ──

const RISK_RULES = [
  // 会弹系统框、开外部网页、出本机的：不真点，只记目标。
  ['external', /打开浏览器|浏览器|打开位置|更换位置|open location|change location|在访达|show in finder|官网|open site|website|帮助文档|使用文档|\bdocs?\b|github|反馈|feedback|上传|upload|导入|import|添加任意文件|添加文件|add (any )?files?|选文件夹|choose folder|文件夹|folder|finder|访达|reveal|导出|export|下载|download|分享|share|登录|sign in|log ?in|检查更新|安装更新|立即更新|check for updates|install update|复制链接|copy link|外部链接|external|打开链接|open link|mcp|匿名分享|帮 nomi 变好|telemetry|隐私|privacy|邮件|email/i],
  // 会删、会盖、会清空、会退出的：一次性项目里点，记撤销能不能恢复。
  ['destructive', /删除(?!线)|delete|remove|移除|清空|clear|重置(?!视图|缩放)|reset(?! view| zoom)|覆盖|overwrite|丢弃|discard|退出|quit|卸载|断开|disconnect|忘记|forget|还原|revert|恢复默认|restore defaults/i],
  // 会花钱 / 花 token 的：只在 connected（假供应商）里点。
  ['spend', /生成|generate|发送|\bsend\b|重试|retry|重拍|reshoot|升正片|高清|upscale|扩图|outpaint|抠图|去除背景|remove background|图层分离|优化|optimi[sz]e|翻译|translate|拆成镜头|拆分镜|写脚本|改文稿|开始改|运行|\brun\b|出成片|试一下|try it|验证|verify|测试连接|test connection/i],
]
const RISK_ORDER = ['none', 'spend', 'destructive', 'external']
const higher = (a, b) => (RISK_ORDER.indexOf(a) >= RISK_ORDER.indexOf(b) ? a : b)

/**
 * 风险档。item 是 snap / 补全后的元素；inventoryRisks 是对上的清单项的 risk。
 * 导航类（顶栏工作区分段、页签）按名字会撞上「生成」「预览」——带 aria-current 或 role=tab 的不按名字判花钱。
 */
export function classifyRisk(item, inventoryRisks = [], nameOverrides = []) {
  // 风险改正表（M12，inventory/risk-overrides.json）按名字的那几条优先于词表 / 清单：名字一字不差对上就用它。
  // 但外链（http 链接）和系统文件框是结构信号，改正表压不下去（英文里「Connect」这种短名字会撞上别处的按钮）。
  const external = (item.href && /^https?:/i.test(item.href)) || (item.tag === 'input' && item.type === 'file')
  const own = [item.aria, item.text].map(norm).filter(Boolean)
  const override = external ? null : nameOverrides.find((entry) => own.some((name) => entry.names.includes(name)))
  if (override) return { risk: override.risk, why: [`override:${override.why}`] }
  const name = [item.aria, item.text, item.title, item.ph].filter(Boolean).join(' ')
  const navigation = item.current !== null && item.current !== undefined || item.role === 'tab' || Boolean(item.data?.['data-mode'])
  let risk = 'none'
  const why = []
  for (const [level, pattern] of RISK_RULES) {
    if (level === 'spend' && navigation) continue
    const hit = name.match(pattern)
    if (hit) {
      risk = higher(risk, level)
      why.push(`name:${level}:${hit[0]}`)
    }
  }
  if (item.href && /^https?:/i.test(item.href)) {
    risk = higher(risk, 'external')
    why.push('href')
  }
  // 文件选择框是系统对话框，点了驱动就停在那里。
  if (item.tag === 'input' && item.type === 'file') {
    risk = higher(risk, 'external')
    why.push('input[type=file]')
  }
  for (const inventoryRisk of inventoryRisks) {
    // 导航类（切工作区 / 页签）只换视图、不花钱：清单按名字借来的 spend 同样不认（2026-12-05：顶栏「生成」分段按名字对上三条 spend，new-user 里没点）。
    if (inventoryRisk === 'spend' && navigation) continue
    if (RISK_ORDER.includes(inventoryRisk) && inventoryRisk !== 'none') {
      risk = higher(risk, inventoryRisk)
      why.push(`inventory:${inventoryRisk}`)
    }
  }
  return { risk, why }
}

/**
 * 从对上的清单项借风险。按钩子对上的、或名字只对上一条的，风险照借；
 * 名字对上好几条（「取消」能对上十来个不同地方的取消）只借「不点」类（spend / external，保守），
 * 不借 destructive——destructive 会让探索器点完按 ⌘Z，误借了就把前面的操作撤掉了（2026-12-05 冒烟：确认卡「取消」撤掉了编组）。
 */
export function borrowedInventoryRisks(matches, riskOf) {
  const nameMatches = matches.filter(({ by }) => by === 'name')
  return matches.map(({ id, by }) => {
    const risk = riskOf(id)
    if (by !== 'name' || nameMatches.length === 1) return risk
    return risk === 'destructive' ? null : risk
  }).filter((risk) => risk && risk !== 'none')
}

/**
 * 风险改正表（M12）：清点清单的风险标错的，在 inventory/risk-overrides.json 里改，每条带理由；探查器先读它。
 *   { overrides: [ { id: '<清单 id>', risk, why } | { uiKeys: ['<词典键>', …], risk, why } ] }
 * 按 id 的改清单本身（再按钩子 / 名字借风险时借到的就是改过的）；按词典键的在当前语言下取出界面名字，名字对上就直接用（见 classifyRisk）。
 * 返回 { riskOf(id), nameOverrides }。textOf(key) 由调用方按语言从词典取（不在这里抄文案）。
 */
export function applyRiskOverrides(file, riskOf, textOf) {
  const entries = Array.isArray(file?.overrides) ? file.overrides : []
  for (const entry of entries) {
    if (!RISK_ORDER.includes(entry.risk)) throw new Error(`risk-overrides：${entry.id ?? entry.uiKeys} 的 risk「${entry.risk}」不认识`)
    if (!entry.why) throw new Error(`risk-overrides：${entry.id ?? entry.uiKeys} 没写理由`)
  }
  const byId = new Map(entries.filter((entry) => entry.id).map((entry) => [entry.id, entry.risk]))
  const nameOverrides = entries.filter((entry) => entry.uiKeys?.length).map((entry) => ({ risk: entry.risk, why: entry.why, names: entry.uiKeys.map((key) => norm(textOf(key))) }))
  return { riskOf: (id) => (byId.has(id) ? byId.get(id) : riskOf(id)), nameOverrides }
}

/** 这一档在这个世界里点不点（任务书 §4）。 */
export function riskPolicy(risk, world, item = {}) {
  // 退出整个应用：点了驱动就没了，后面的项全断。只记。
  if (/退出 ?nomi|quit nomi|退出应用|quit app/i.test([item.aria, item.text].filter(Boolean).join(' '))) return { click: false, reason: '会退出应用：只记，不点' }
  if (risk === 'external') return { click: false, reason: 'risk=external：不真打开，只记目标' }
  if (risk === 'spend' && world !== 'connected') return { click: false, reason: 'risk=spend：只在 connected（假供应商）世界里点' }
  return { click: true, reason: risk === 'destructive' ? 'risk=destructive：一次性隔离资料里点，记撤销' : null }
}

/**
 * 一屏里先点谁：0 普通 → 1 已知会改掉这一屏、又还原不回来的（drifters：探查器自己在这一格量出来记进文件的，M1）
 * → 2 destructive → 3 会把人带离这个项目的（项目菜单、回项目库、新建项目）。
 * 项目菜单里的「切到别的项目 / 新建项目」点完，goto 回来落在另一个项目里，后面的控件全成了「回到这一屏后它不见了」
 * （2026-12-05 正式试跑 connected：261 行里 218 行是这个，agent-panel 一屏 41 行）。所以它们排到最后再点。
 */
export function queueRank(item, risk = classifyRisk(item).risk, drifters = null, leaveNames = []) {
  const name = [item.aria, item.text].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
  if (/^(项目菜单|project menu)|^(回项目库|新建项目|back to (the )?library|new project)$/i.test(name)) return 3
  // leaveNames：调用方按词典在当前语言下取的「会建项目 / 放新手引导」入口名，按前缀认（卡片的可读名是「标题 + 说明」连在一起）。
  if (leaveNames.some((leave) => leave && name.startsWith(leave))) return 3
  if (risk === 'destructive') return 2
  if (drifters?.has(item.key)) return 1
  return 0
}

// ── 层（M2）：有真弹层开着时只点最上层弹层里的；底下那页的记「背后有弹层」，不算没到达 ──

/**
 * 一项在这一屏的归属。item 带 ENRICH 的 layer / coverLayer / topmost；topLayer 是整页最上层真弹层的 id（没有 = null）。
 *   in-scope      这一屏该点的（之后照旧看它是不是被挡住 / 看不见）；
 *   behind-layer  有真弹层开着、它不在那一层里；或没有真弹层、但中心点真被别的层（抽屉、引导气泡、提示、吐司）盖住。
 * 没有层信息的（页面里互相盖住，比如确认条压住工具条）仍是 in-scope，照旧记「被挡住」——那是产品现象。
 */
export function scopeOf(item, topLayer) {
  if (topLayer != null) return item.layer === topLayer ? 'in-scope' : 'behind-layer'
  if (!item.topmost && item.coverLayer != null && item.coverLayer !== item.layer) return 'behind-layer'
  return 'in-scope'
}

// ── 弹层：开没开、Esc 关没关、焦点回没回 ──

// 弹层按「角色:名字」逐类数，不只比总数：菜单里点一项、菜单关了同时弹出确认框，总数不变，但多了一个确认框
// （2026-12-05：设置 → 模型 →「⋯」→「断开 APIMart」弹出确认框，按总数比判成「没弹层」，接着按了撤销）。
const layerCounts = (digest) => (digest.layers ?? []).reduce((acc, layer) => acc.set(`${layer.role}:${layer.label}`, (acc.get(`${layer.role}:${layer.label}`) ?? 0) + 1), new Map())

/**
 * 点完多了弹层：某一类弹层（dialog / menu / listbox / alertdialog…）比点前多。只有 aria-expanded 一类状态变了的不算（M4：
 * 「切到列表」「收起」「展开属性」点完只是开关 / 面板状态变了，当成弹层去量 Esc 全是假阳性）。
 */
export function popupOpened(before, after) {
  if (!before || !after) return false
  const prior = layerCounts(before)
  return [...layerCounts(after)].some(([key, n]) => n > (prior.get(key) ?? 0))
}

/** Esc 以后回到点前：没有哪一类弹层比点前多。 */
export function escClosed(before, afterEsc) {
  if (!before || !afterEsc) return false
  const prior = layerCounts(before)
  return [...layerCounts(afterEsc)].every(([key, n]) => n <= (prior.get(key) ?? 0))
}

/** 新出来的弹层里有对话框（确认框）：删除 / 断开类点了先弹确认、Esc 关掉就是取消，没真删，不该再按撤销。 */
export function confirmDialogOpened(before, after) {
  if (!before || !after) return false
  const prior = layerCounts(before)
  return [...layerCounts(after)].some(([key, n]) => /^(dialog|alertdialog):/.test(key) && n > (prior.get(key) ?? 0))
}

/**
 * 删除类点完按 ⌘Z 后回没回到点前（M5）：
 *   · 这一下改了作品内容（内容指纹 contentHash：时间轴片段、画布节点、文稿正文、分镜行、项目卡、素材卡）→ 只比内容指纹和所在页。
 *     选中态带出来的东西（选中片段时 Agent 输入框上挂的引用、「这一段」工具条）不算——⌘Z 撤销内容，不负责还原选中
 *     （2026-12-05 复现：时间轴删片段后 ⌘Z 片段回来了，选中没回来，按整页字判成了「没恢复」）。
 *   · 内容指纹没变（删的是内容指纹管不到的东西：对话、布局、连接…）→ 退回比浮层以外的字和所在页。
 * afterClick 是点完、按 ⌘Z 之前的摘要。
 */
export function undoRestored(before, afterClick, afterUndo) {
  if (!before || !afterUndo) return false
  if (afterUndo.where !== before.where) return false
  if (before.contentHash && afterClick?.contentHash && afterClick.contentHash !== before.contentHash) return afterUndo.contentHash === before.contentHash
  return (afterUndo.restHash ?? afterUndo.textHash) === (before.restHash ?? before.textHash)
}

/** 焦点回到触发它的控件：焦点元素的框盖住触发点的中心。 */
export function focusReturned(active, trigger) {
  if (!active?.rect || !trigger) return false
  const [left, top, right, bottom] = active.rect
  return trigger.x >= left - 1 && trigger.x <= right + 1 && trigger.y >= top - 1 && trigger.y <= bottom + 1
}

/** 纯图标按钮没有可读名（任务书：snap 里有 aria 就算有）。 */
export function iconOnlyWithoutName(item) {
  return !item.text && !item.aria && !item.ph && !item.editable
}

// ── 和清单对账 ──

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 清单里一项的名字（中英）→ 判定器：带 {{x}} 的按模板整串匹配，其余整串相等。 */
function nameMatchers(entry) {
  const names = [entry.name?.zh, entry.name?.en].map(norm).filter((name) => name.length >= 1)
  return names.map((name) => {
    if (/\{\{\w+\}\}/.test(name)) {
      const pattern = new RegExp(`^${name.split(/\{\{\w+\}\}/).map(escapeRegExp).join('.{1,60}?')}$`)
      return (value) => pattern.test(value)
    }
    return (value) => value === name
  })
}

/** 清单 locator 里写的 data-* 钩子：[data-x="y"] / [data-x]。 */
export function locatorHooks(locator) {
  const hooks = []
  for (const match of String(locator ?? '').matchAll(/\[(data-[\w-]+)(?:="([^"]*)")?\]/g)) {
    if (match[2] !== undefined && /\{\{|\$\{/.test(match[2])) continue
    hooks.push({ attr: match[1], value: match[2] ?? null })
  }
  return hooks
}

/** 只说「状态」不说「是谁」的 data-* 属性：光有它不算对上。 */
const GENERIC_DATA_ATTRS = new Set(['data-state', 'data-testid', 'data-active', 'data-disabled', 'data-selected', 'data-position', 'data-size', 'data-variant', 'data-orientation', 'data-expanded'])

/** 清单索引：只收控件层。 */
export function buildInventoryIndex(inventory) {
  return inventory.filter((entry) => entry.layer === 'control').map((entry) => ({
    id: entry.id, surface: entry.surface, area: entry.area, risk: entry.risk, kind: entry.kind, world: entry.world ?? String(entry.reach ?? '').split(':')[0],
    expected: entry.expected, locator: entry.locator, matchers: nameMatchers(entry), hooks: locatorHooks(entry.locator),
  }))
}

/**
 * 一个屏上元素对上清单里哪些项：钩子（元素自己带的 data-* 和 locator 写的一致）优先；没有钩子的按可访问名（aria / 文字 / 占位）。
 * 返回 [{ id, by }]。
 */
export function matchInventory(item, index) {
  const data = item.data ?? {}
  const names = [item.aria, item.text, item.ph, item.title].map(norm).filter(Boolean)
  const out = []
  for (const entry of index) {
    const hook = entry.hooks.find((h) => (h.value === null ? h.attr in data && !GENERIC_DATA_ATTRS.has(h.attr) : data[h.attr] === h.value))
    if (hook) {
      out.push({ id: entry.id, by: `hook:${hook.attr}` })
      continue
    }
    if (names.some((name) => entry.matchers.some((test) => test(name)))) out.push({ id: entry.id, by: 'name' })
  }
  return out
}

/** 没到达的清单项按原因分类（任务书 §3 的三类 + 两种本来就不是「可点元素」的）。 */
export function unreachedReason(entry, world) {
  if (entry.kind === 'shortcut') return '快捷键（不是可点元素）'
  if (entry.kind === 'drag' || /^gesture/.test(entry.locator ?? '') || entry.area === 'gesture') return '手势 / 拖放（不是可点元素）'
  if (entry.area === 'native') return '系统对话框 / 全局热键（不是页面元素）'
  // 清单的 world 只说「盘点时在哪个世界看见它」，不说它为什么只在那儿出现（项目库头上的「新手引导」要库里先有项目，不要接模型）。
  if (entry.world === 'connected' && world !== 'connected') return '前置状态造不出（清单只在 connected 世界见过它）'
  return 'snap 里没有'
}
