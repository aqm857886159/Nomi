// Option S-A 设置重设计高保真探索稿生成器（v2）
// 严格遵循三层图标与品牌徽标规则：
// - Tier A（真实外部实体：云厂商 / 模型家族 / 外部 AI 助手 / MCP / 本机引擎 / Nomi 品牌）→ 100% 真官方 PNG/SVG
// - Tier B（导航与动作图标）→ 左栏 6 页签 + ⋯ 菜单 + 刷新/关闭/返回/箭头使用现役 Tabler 图标
// - Tier C（普通设置行）→ 零装饰性灰底图标框，纯文本优先层级（左标题+短副标，右控件）
/* global console, document */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(HERE, '../../../../..')
const ICON_DIR = path.resolve(REPO_ROOT, 'node_modules/@tabler/icons-react/dist/esm/icons')
const LOBE_DIR = path.resolve(REPO_ROOT, 'node_modules/@lobehub/icons-static-svg/icons')
const VENDOR_LOGO_DIR = path.resolve(REPO_ROOT, 'src/assets/vendor-logos')
const NOMI_LOGO_SVG_PATH = path.resolve(REPO_ROOT, 'public/nomi-logo.svg')
const PREVIEW_DIR = path.resolve(HERE, '../preview')
const DELIVERY_DIR = globalThis.process?.env?.DELIVERY_DIR || ''

fs.mkdirSync(PREVIEW_DIR, { recursive: true })
if (DELIVERY_DIR) fs.mkdirSync(DELIVERY_DIR, { recursive: true })

// ── Tier B: 真 Tabler 图标读取（仅用于导航/动作）──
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

const TIER = { corner: [13, 1.8], tool: [16, 1.85], bar: [18, 1.75] }
function ic(name, tier = 'tool', cls = '') {
  const [size, stroke] = TIER[tier]
  const inner = iconNodes(name)
    .map(([tag, attrs]) => {
      const a = Object.entries(attrs)
        .filter(([k]) => k !== 'key')
        .map(([k, v]) => `${k}="${v}"`)
        .join(' ')
      return `<${tag} ${a}/>`
    })
    .join('')
  return `<svg class="ico ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`
}

// ── Tier A: 真官方 PNG（src/assets/vendor-logos/*.png）──
const pngCache = new Map()
function vendorLogo(fileName) {
  let uri = pngCache.get(fileName)
  if (!uri) {
    const full = path.join(VENDOR_LOGO_DIR, fileName)
    const buf = fs.readFileSync(full)
    uri = `data:image/png;base64,${buf.toString('base64')}`
    pngCache.set(fileName, uri)
  }
  return `<span class="vlogo"><img src="${uri}" alt="${fileName}" /></span>`
}

// ── Tier A: 真 Lobehub SVG（@lobehub/icons-static-svg/icons/*.svg）──
const lobeCache = new Map()
function readLobeSvg(fileName) {
  if (lobeCache.has(fileName)) return lobeCache.get(fileName)
  const full = path.join(LOBE_DIR, fileName)
  let raw = fs.readFileSync(full, 'utf8').trim()
  // 去掉固定的 width/height="1em" 以便由容器精确控制像素尺寸，并去 xml 头
  raw = raw.replace(/<\?xml[^>]*\?>/g, '').replace(/\s(width|height)="[^"]*"/g, '')
  lobeCache.set(fileName, raw)
  return raw
}

/** 外部助手 / MCP / 本机引擎 28×28 官方徽标框 */
function entitySvgBox(fileName, { monochrome = false } = {}) {
  const svg = readLobeSvg(fileName)
  return `<span class="elogo ${monochrome ? 'mono-svg' : ''}">${svg}</span>`
}

/** 模型家族单色品牌标（NomiIdentityIcon 风格：18px 单色 currentColor，不加厚重灰框） */
function modelFamilyLogo(fileName) {
  const svg = readLobeSvg(fileName)
  return `<span class="mflogo">${svg}</span>`
}

/** Nomi 官方品牌标志（直接读 public/nomi-logo.svg） */
function nomiBrandLogo(size = 40) {
  const raw = fs.readFileSync(NOMI_LOGO_SVG_PATH, 'utf8').trim()
  const sized = raw
    .replace(/width="512"/, `width="${size}"`)
    .replace(/height="512"/, `height="${size}"`)
    .replace(/fill="#2e2c2a"/, 'fill="var(--nomi-logo-ground)"')
  return `<span class="nomi-logo">${sized}</span>`
}

// ── 通用原子控件（严格对齐 src/design 规格）──
const sw = (on = false) => `<span class="sw ${on ? 'on' : ''}"><i></i></span>`
const seg = (items, activeIdx) =>
  `<div class="seg">${items.map((label, i) => `<span class="${i === activeIdx ? 'on' : ''}">${label}</span>`).join('')}</div>`
const btn = (label, { primary = false, sm = true, cls = '' } = {}) =>
  `<span class="wbb ${sm ? 'sm' : ''} ${primary ? 'pri' : ''} ${cls}">${label}</span>`
const ibtn = (icon, { sm = true, cls = '' } = {}) =>
  `<span class="wbi ${sm ? 'sm' : ''} ${cls}">${ic(icon, 'tool')}</span>`
const badge = (text, tone = 'neutral') => `<span class="badge ${tone}">${text}</span>`
const dot = (tone = 'ok') => `<span class="dot ${tone}"></span>`
const selectPill = (label) => `<span class="nsel"><span>${label}</span>${ic('ChevronDown', 'corner', 'c40')}</span>`
const chevron = () => ic('ChevronRight', 'tool', 'chev')

// ── 统一设置语法：SettingsPageHeader + SettingsGroup + SettingsRow ──
function pageHeader({ title, subtitle = '', back = false, rightExtra = '' }) {
  return `<header class="sp-head">
    <div class="sp-head-l">
      ${back ? ibtn('ArrowLeft', { sm: true, cls: 'back-btn' }) : ''}
      <div class="sp-head-t">
        <h2>${title}</h2>
        ${subtitle ? `<p>${subtitle}</p>` : ''}
      </div>
    </div>
    <div class="sp-head-r">
      ${rightExtra}
      ${ibtn('X', { sm: true, cls: 'close-btn' })}
    </div>
  </header>`
}

function group({ title = '', right = '', body = '', cls = '' }) {
  return `<section class="sgrp ${cls}">
    ${title ? `<div class="sgrp-h"><span>${title}</span>${right ? `<span class="sgrp-r">${right}</span>` : ''}</div>` : ''}
    <div class="sgrp-card">${body}</div>
  </section>`
}

/**
 * 统一设置行：
 * - 普通设置行（Tier C）：不传 logo，纯文本优先层级（左标题 + 短副标，右控件或右对齐 >）
 * - 真实外部实体行（Tier A）：传入 logo（vendorLogo / entitySvgBox / modelFamilyLogo）
 */
function row({ logo = '', title, subtitle = '', right = '', nav = false, muted = false, cls = '' }) {
  return `<div class="srow ${nav ? 'nav' : ''} ${muted ? 'muted' : ''} ${cls}">
    <div class="srow-l">
      ${logo}
      <div class="srow-tx">
        <div class="srow-t">${title}</div>
        ${subtitle ? `<div class="srow-s">${subtitle}</div>` : ''}
      </div>
    </div>
    <div class="srow-r">
      ${right}
      ${nav ? chevron() : ''}
    </div>
  </div>`
}

// ── 固定 800×600 设置弹窗外壳（Option S-A 左栏 6 页签，Tier B 导航图标）──
const NAV_TABS = [
  { id: 'general', icon: 'AdjustmentsHorizontal', label: '通用' },
  { id: 'models', icon: 'PlugConnected', label: '模型' },
  { id: 'ai', icon: 'Brain', label: 'AI 策略' },
  { id: 'automation', icon: 'Lock', label: '自动化与权限' },
  { id: 'file', icon: 'Folder', label: '文件' },
  { id: 'about', icon: 'InfoCircle', label: '关于' },
]

function settingsDialog({ activeTab, header, body, theme = 'L', overlay = '' }) {
  const navHtml = NAV_TABS.map(
    (t) => `<div class="snav-item ${t.id === activeTab ? 'on' : ''}">${ic(t.icon, 'tool')}<span>${t.label}</span></div>`,
  ).join('')
  return `<div class="dlg ${theme} nm">
    <aside class="snav">
      <div class="snav-title">设置</div>
      <div class="snav-list">${navHtml}</div>
    </aside>
    <div class="spane">
      ${header}
      <div class="sbody">${body}</div>
      ${overlay}
    </div>
  </div>`
}

// ── 各屏内容定义（v2：严格执行三层图标规则与原批准板保真）──

// 1. 通用 (general) — 纯文本优先（零装饰图标框），外观与语言置顶
function generalContent(theme = 'L') {
  const body = [
    group({
      title: '外观与语言',
      body: [
        row({
          title: '外观',
          subtitle: '浅色、深色或跟随系统自动切换',
          right: seg(['浅色', '深色', '跟随系统'], theme === 'D' ? 1 : 0),
        }),
        row({
          title: '界面语言',
          subtitle: '立即生效，不影响项目文稿与提示词',
          right: seg(['中文', 'English'], 0),
        }),
      ].join(''),
    }),
    group({
      title: '交互与提醒',
      body: [
        row({
          title: '画布手势模式',
          subtitle: '触控板双指平移缩放，或鼠标滚轮直接缩放',
          right: seg(['触控板', '鼠标'], 0),
        }),
        row({
          title: '全局截图热键',
          subtitle: '截取屏幕画面并直接送入当前画布',
          right: `<span class="kbd">⌘ ⇧ 2</span>${btn('修改')}`,
        }),
        row({
          title: '生成完成提醒音',
          subtitle: '视频或批量任务结束时播放提示音',
          right: `${btn('试听')}${sw(true)}`,
        }),
      ].join(''),
    }),
    group({
      title: '隐私与诊断',
      body: [
        row({
          title: '匿名使用统计',
          subtitle: '仅上报崩溃与基础性能，不上传作品或 Key',
          right: sw(true),
        }),
        row({
          title: '导出诊断包',
          subtitle: '打包脱敏后的本地运行日志用于排查',
          right: btn('导出'),
        }),
        row({
          title: 'Agent 追踪日志',
          subtitle: '记录本地对话与工具调用明细以便复现',
          right: sw(false),
        }),
      ].join(''),
    }),
  ].join('')
  return settingsDialog({
    activeTab: 'general',
    theme,
    header: pageHeader({ title: '通用', subtitle: '外观、语言、画布交互与诊断偏好' }),
    body,
  })
}

// 2. 模型 (models) — 100% 对齐 Main.png APIMart 三列账户卡 + 真 vendor PNG + ⋯ 补回「更换 Key」
function modelsContent(theme = 'L', { showMenu = true } = {}) {
  const menuOverlay = showMenu
    ? `<div class="popmenu" style="top:114px;right:34px;width:168px">
        <div class="pmi hi">${ic('Key', 'tool')}<span>更换 Key</span></div>
        <div class="pmi">${ic('Link', 'tool')}<span>修改接入地址</span></div>
        <div class="pmi">${ic('List', 'tool')}<span>管理模型</span></div>
        <div class="pmsep"></div>
        <div class="pmi danger">${ic('PlugOff', 'tool')}<span>断开 APIMart</span></div>
      </div>`
    : ''

  const accountCard = `<div class="acard">
    <div class="acard-top">
      <div class="srow-l">
        ${vendorLogo('apimart.png')}
        <div class="srow-tx">
          <div class="srow-t" style="display:flex;align-items:center;gap:6px">
            <span>APIMart</span>
            ${badge('已连接', 'ok')}
          </div>
          <div class="srow-s mono">sk-••••f3a9 · 存在系统钥匙串</div>
        </div>
      </div>
      <div class="srow-r">
        ${ibtn('Refresh', { sm: true })}
        ${ibtn('Dots', { sm: true, cls: showMenu ? 'btn-active' : '' })}
      </div>
    </div>
    <div class="acard-metrics">
      <div class="ametric">
        <span class="am-k">账户余额</span>
        <b class="am-v">52.3 积分</b>
        <span class="am-sub">$5.23 · <em class="am-link">去充值 ↗</em></span>
      </div>
      <div class="ametric">
        <span class="am-k">这把 Key 的额度</span>
        <b class="am-v">不设上限</b>
        <span class="am-sub">只受账户余额限制</span>
      </div>
      <div class="ametric">
        <span class="am-k">近 7 天花了</span>
        <b class="am-v">19.6 积分</b>
        <span class="am-sub">41 次 · <em class="am-link">用量与单价 ›</em></span>
      </div>
    </div>
  </div>`

  const searchBar = `<div class="searchbar">${ic('Search', 'tool', 'c40')}<span>搜索已接入平台或模型（如 Kling / Seedream / Flux）…</span></div>`

  const moreGroup = group({
    title: '更多接入',
    body: [
      row({
        title: '用 AI 帮我接入',
        subtitle: '粘贴接口文档链接或说明，自动识别并生成适配',
        nav: true,
      }),
      row({
        title: '其他接入方式',
        subtitle: '更多内置平台（12+ 家）、本机 ComfyUI / Ollama、自定义 API 与数据源',
        nav: true,
      }),
    ].join(''),
  })

  const legacyGroup = group({
    title: '以前接的',
    right: '2 家已连接',
    body: [
      row({
        logo: vendorLogo('kie.png'),
        title: 'KIE',
        subtitle: '图片 · 视频 · 参考图托管',
        right: `${badge('正常', 'ok')}${dot('ok')}`,
        nav: true,
      }),
      row({
        logo: vendorLogo('volcengine.png'),
        title: '火山方舟',
        subtitle: 'Seedream / Seedance · 仅维护',
        right: `${badge('仅维护', 'warn')}${dot('ok')}`,
        nav: true,
      }),
    ].join(''),
  })

  return settingsDialog({
    activeTab: 'models',
    theme,
    header: pageHeader({ title: '模型', subtitle: '已连接 3 家 · 图片 24 · 视频 16 · 音频 8 · 对话 16' }),
    body: accountCard + searchBar + moreGroup + legacyGroup,
    overlay: menuOverlay,
  })
}

// 3. 模型 › 其他接入方式 — 4 分组，所有 > 严格右对齐；仅真实外部引擎（Ollama / ComfyUI）带官方 Logo
function modelsOtherWaysContent(theme = 'L') {
  const body = [
    group({
      title: '更多内置平台',
      body: row({
        title: '已适配内置平台',
        subtitle: '火山方舟、KIE、MiniMax、RunningHub、Fal、Runway 等 12+ 家',
        right: badge('12+ 家', 'neutral'),
        nav: true,
      }),
    }),
    group({
      title: '本机与自定义',
      body: [
        row({
          logo: entitySvgBox('ollama.svg', { monochrome: true }),
          title: '本机模型服务（Ollama / LM Studio / LocalAI）',
          subtitle: '连接本机开源大模型推理端点',
          nav: true,
        }),
        row({
          logo: vendorLogo('comfyui.png'),
          title: 'ComfyUI 工作流',
          subtitle: '连接本机或局域网 ComfyUI，管理自定义节点工作流',
          nav: true,
        }),
        row({
          title: '本地语音转写',
          subtitle: 'Whisper.cpp 离线转写模型与语言包管理',
          right: badge('已就绪', 'ok'),
          nav: true,
        }),
        row({
          title: '中转站 / 自定义 API',
          subtitle: 'OpenAI 兼容接口或自有中转服务地址',
          nav: true,
        }),
        row({
          title: '已有调用脚本',
          subtitle: '导入或管理本地 HTTP 适配脚本',
          nav: true,
        }),
      ].join(''),
    }),
    group({
      title: '数据源',
      body: row({
        title: 'TikHub 数据源',
        subtitle: '用于视频素材抓取与参考分析，点击进入配置 Key',
        right: badge('未配置', 'neutral'),
        nav: true,
      }),
    }),
    group({
      title: '网络与备份',
      body: [
        row({
          title: '网络代理',
          subtitle: 'HTTP / SOCKS5 代理地址与分流规则',
          right: `<span class="rval">跟随系统</span>`,
          nav: true,
        }),
        row({
          title: '导入 / 导出配置',
          subtitle: '备份或向另一台设备迁移供应商配置包',
          nav: true,
        }),
      ].join(''),
    }),
  ].join('')
  return settingsDialog({
    activeTab: 'models',
    theme,
    header: pageHeader({
      title: '其他接入方式',
      subtitle: '模型 › 更多内置平台、本机服务、数据源与网络',
      back: true,
    }),
    body,
  })
}

// 4. 模型 › 更多内置平台 — 100% 真实 src/assets/vendor-logos/*.png
function modelsMoreBuiltinContent(theme = 'L') {
  const searchBar = `<div class="searchbar">${ic('Search', 'tool', 'c40')}<span>搜索内置平台（如 火山方舟 / MiniMax / Fal / 即梦）…</span></div>`
  const notice = `<div class="notice info">${ic('InfoCircle', 'tool')}<span>主推通过 APIMart 一个 Key 聚合使用；以下内置平台保持兼容维护，可按需单独接入。</span></div>`
  const vendors = [
    ['volcengine.png', '火山方舟 (Volcengine)', 'Seedream 图像 · Seedance 视频 · 豆包对话', '已连接', 'ok'],
    ['kie.png', 'KIE', '多模型图片 / 视频生成与参考图托管', '已连接', 'ok'],
    ['minimax.png', 'MiniMax (海螺)', 'Hailuo 视频生成 · Speech 语音合成', '仅维护', 'warn'],
    ['runninghub.png', 'RunningHub', '云端 ComfyUI 工作流与节点算力', '仅维护', 'warn'],
    ['fal.png', 'Fal.ai', 'Flux / Kling / Wan 高速图像与视频推理', '仅维护', 'warn'],
    ['runway.png', 'Runway', 'Gen-4 Turbo 视频生成与镜头控制', '仅维护', 'warn'],
    ['elevenlabs.png', 'ElevenLabs', '多语种拟真配音、克隆音色与音效', '仅维护', 'warn'],
    ['meshy.png', 'Meshy', '文本 / 图片生成 3D 模型资产', '仅维护', 'warn'],
    ['dreamina.png', '即梦会员 (Dreamina)', '账号会员积分直连，免手动填 API Key', '未接入', 'neutral'],
  ]
  const listGroup = group({
    title: '全部内置平台（12 家）',
    body: vendors
      .map(([png, name, sub, status, tone]) =>
        row({
          logo: vendorLogo(png),
          title: name,
          subtitle: sub,
          right: badge(status, tone),
          nav: true,
        }),
      )
      .join(''),
  })
  return settingsDialog({
    activeTab: 'models',
    theme,
    header: pageHeader({
      title: '更多内置平台',
      subtitle: '模型 › 其他接入方式 › 已适配第三方平台',
      back: true,
    }),
    body: searchBar + notice + listGroup,
  })
}

// 5. AI 策略 (ai) — 纯文本优先（零装饰图标框），对齐 M6-ai-policy.png
function aiPolicyContent(theme = 'L') {
  const defaultModelsGroup = group({
    title: '默认生成模型',
    body: [
      row({
        title: '图片',
        subtitle: '新建图片节点时默认选用',
        right: selectPill('自动 · Seedream 4.0'),
      }),
      row({
        title: '视频',
        subtitle: '新建视频节点时默认选用',
        right: selectPill('自动 · Kling 2.1 Pro'),
      }),
      row({
        title: '音频',
        subtitle: '新建配音与音效节点时默认选用',
        right: selectPill('自动 · MiniMax Speech 02'),
      }),
      row({
        title: '按场景细分',
        subtitle: '分别为文生图 / 改图、文生视频 / 图生视频指定默认模型',
        right: sw(true),
      }),
      `<div class="subgrid">
        <div class="subgrid-row"><span>文生图</span>${selectPill('自动 · Seedream 4.0')}</div>
        <div class="subgrid-row"><span>改图 / 局部重绘</span>${selectPill('GPT Image 1')}</div>
        <div class="subgrid-row"><span>文生视频</span>${selectPill('自动 · Kling 2.1 Pro')}</div>
        <div class="subgrid-row"><span>图生视频</span>${selectPill('自动 · Veo 3')}</div>
      </div>`,
    ].join(''),
  })

  const routingGroup = group({
    title: '多供应商与模型框',
    body: [
      row({
        title: '同模型多家优先顺序',
        subtitle: '同一模型多家可用时，按顺序优先调用第一家',
        right: `<span class="order-pills"><i>1 APIMart</i><i>2 KIE</i><i>3 火山方舟</i></span>`,
        nav: true,
      }),
      row({
        title: '模型框显示与排序',
        subtitle: '对话 6 · 图片 18 · 视频 14 · 音频 5',
        right: `<span class="rval acc">整理</span>`,
        nav: true,
      }),
    ].join(''),
  })

  const uploadGroup = group({
    title: '素材上传通道',
    body: [
      row({
        title: '参考图托管通道',
        subtitle: '当前走 APIMart 临时托管 · 链接 24 小时后自动失效',
        right: badge('APIMart', 'info'),
      }),
      row({
        title: '仅在必要时上传本地参考图',
        subtitle: '本机模型或同源 URL 不触发外部临时中转',
        right: sw(true),
      }),
      row({
        title: '自定义中转 Relay（高级）',
        subtitle: '使用自有对象存储或签名中转服务替代默认托管',
        right: `<span class="rval">未启用</span>`,
        nav: true,
      }),
    ].join(''),
  })

  return settingsDialog({
    activeTab: 'ai',
    theme,
    header: pageHeader({ title: 'AI 策略', subtitle: '默认模型、同模型多家优先顺序与模型框整理' }),
    body: defaultModelsGroup + routingGroup + uploadGroup,
  })
}

// 6. AI 策略 › 模型框显示与排序 — 真 Lobehub 单色模型家族 SVG（claude / openai / gemini / doubao / qwen / deepseek）
function aiModelBoxSubpageContent(theme = 'L') {
  const segBar = `<div class="mb-top">
    ${seg(['对话 (6)', '图片 (18)', '视频 (14)', '音频 (5)'], 0)}
    <span class="c40" style="font-size:11px">隐藏仅影响下拉框展示，不动已有节点</span>
  </div>`

  const visibleRows = [
    ['claude.svg', 'Claude Sonnet 4.5', [{ name: 'APIMart', active: true }], false, true],
    ['openai.svg', 'GPT-4.1', [{ name: 'APIMart', active: true }, { name: '火山方舟', active: false }], false, false],
    ['gemini.svg', 'Gemini 2.5 Pro', [{ name: 'APIMart', active: true }], false, false],
    ['doubao.svg', '豆包 1.6 Thinking', [{ name: '火山方舟', active: true }], false, false],
    ['qwen.svg', 'Qwen 3 Max', [{ name: 'APIMart', active: true }], true, false],
  ]

  const visibleGroup = group({
    title: '显示在模型框（5）',
    body: visibleRows
      .map(([svgFile, name, chips, isLast, isFirst]) =>
        row({
          logo: modelFamilyLogo(svgFile),
          title: name,
          right: `<span class="chips">${chips.map((c) => `<span class="vchip ${c.active ? 'on' : ''}">${c.name}</span>`).join('')}</span>
            <span class="row-acts">
              ${ibtn('ChevronUp', { sm: true, cls: isFirst ? 'dis' : '' })}
              ${ibtn('ChevronDown', { sm: true, cls: isLast ? 'dis' : '' })}
              ${ibtn('Eye', { sm: true })}
            </span>`,
        }),
      )
      .join(''),
  })

  const hiddenGroup = group({
    title: '已隐藏（1）',
    body: row({
      logo: modelFamilyLogo('deepseek.svg'),
      title: 'DeepSeek R1',
      muted: true,
      right: `<span class="chips"><span class="vchip">火山方舟</span></span>
        <span class="row-acts">${ibtn('EyeOff', { sm: true })}</span>`,
    }),
  })

  return settingsDialog({
    activeTab: 'ai',
    theme,
    header: pageHeader({
      title: '模型框显示与排序',
      subtitle: 'AI 策略 › 控制对话、图片、视频、音频四类模型框的可见性与顺序',
      back: true,
    }),
    body: segBar + visibleGroup + hiddenGroup,
  })
}

// 7. 自动化与权限 — 真 Lobehub 官方 Logo（Claude Code / Codex / Cursor / MCP）+ 删掉伪设置「花钱与覆盖写操作确认」+ 通知行零装饰框
function automationMcpContent(theme = 'L') {
  const mcpGroup = group({
    title: '外部 AI 助手（MCP 协议）',
    right: `${dot('ok')} MCP 服务运行中 · 24 个工具`,
    body: [
      row({
        logo: entitySvgBox('claudecode-color.svg'),
        title: 'Claude Code（MCP）',
        subtitle: '已写入 ~/.claude.json · 允许可信会话读取画布与分镜',
        right: badge('已接入', 'ok'),
        nav: true,
      }),
      row({
        logo: entitySvgBox('codex-color.svg'),
        title: 'Codex（MCP）',
        subtitle: '已配置 Codex CLI MCP Server · 写操作需审批',
        right: badge('已接入', 'ok'),
        nav: true,
      }),
      row({
        logo: entitySvgBox('cursor.svg', { monochrome: true }),
        title: 'Cursor（MCP）',
        subtitle: '一键写入 Cursor MCP 配置，在编辑器内驱动 Nomi',
        right: btn('一键接入'),
      }),
      row({
        logo: entitySvgBox('mcp.svg', { monochrome: true }),
        title: '通用 MCP 客户端配置',
        subtitle: '复制 stdio 启动命令与 JSON 配置给任意支持 MCP 的助手',
        nav: true,
      }),
    ].join(''),
  })

  const notifGroup = group({
    title: '任务通知',
    body: row({
      title: '任务完成系统通知',
      subtitle: '后台批量生成、转写或导出 MP4 完成后发送桌面通知',
      right: sw(true),
    }),
  })

  return settingsDialog({
    activeTab: 'automation',
    theme,
    header: pageHeader({ title: '自动化与权限', subtitle: '外部 AI 助手 MCP 接入与任务通知' }),
    body: mcpGroup + notifGroup,
  })
}

// 8. 文件 (file) — 仅保留真实存在的文件设置（删掉编造的「多设备同步与迁移说明」，零装饰框）
function fileContent(theme = 'L') {
  const locationGroup = group({
    title: '项目默认保存位置',
    body: [
      `<div class="path-block">
        <div class="path-label">当前项目根目录</div>
        <div class="path-box mono">/Users/creator/Documents/Nomi Projects</div>
        <div class="path-actions">
          ${btn('更改目录', { primary: true })}
          ${btn('在访达中打开')}
          ${btn('检查目录')}
        </div>
      </div>`,
      row({
        title: '目录读写状态',
        subtitle: '可正常创建项目与缓存媒体素材 · 可用空间 184 GB',
        right: badge('正常', 'ok'),
      }),
    ].join(''),
  })

  return settingsDialog({
    activeTab: 'file',
    theme,
    header: pageHeader({ title: '文件', subtitle: '本地项目默认存储目录与读写状态' }),
    body: locationGroup,
  })
}

// 9. 关于 (about) — 真 public/nomi-logo.svg + 零装饰图标框 + 仅保留真实入口（无开屏重看）
function aboutContent(theme = 'L') {
  const brandCard = `<div class="brand-card">
    <div class="srow-l">
      ${nomiBrandLogo(40)}
      <div class="srow-tx">
        <div class="brand-name">Nomi</div>
        <div class="srow-s">当前版本 v0.25.0 · macOS · arm64</div>
      </div>
    </div>
    <div class="srow-r">
      ${btn('检查更新', { primary: true })}
    </div>
  </div>`

  const helpGroup = group({
    title: '帮助与引导',
    body: [
      row({
        title: '上手 4 步指引',
        subtitle: '快速熟悉文稿拆镜、画布生成、时间轴预览与导出成片',
        right: badge('2 / 4', 'info'),
        nav: true,
      }),
      row({
        title: '使用手册',
        subtitle: '查阅节点玩法、快捷键与常见问题文档',
        nav: true,
      }),
      row({
        title: '反馈与分享',
        subtitle: '提交问题、功能建议或加入创作者社群',
        nav: true,
      }),
    ].join(''),
  })

  const legalGroup = group({
    title: '版本与许可',
    body: [
      row({
        title: '更新日志',
        subtitle: '查看 v0.25.0 的新特性与问题修复',
        nav: true,
      }),
      row({
        title: '开源协议',
        subtitle: '第三方开源组件与许可证声明',
        nav: true,
      }),
    ].join(''),
  })

  return settingsDialog({
    activeTab: 'about',
    theme,
    header: pageHeader({ title: '关于' }),
    body: brandCard + helpGroup + legalGroup,
  })
}

// ── 画布外壳包装 ──
function singleFrame(id, label, dialogHtml, theme = 'L') {
  return `<div class="shot ${theme === 'D' ? 'shot-d' : 'shot-l'}" data-shot="${id}">
    <div class="shot-meta">
      <span class="shot-tag">Option S-A · v2</span>
      <span class="shot-title">${label}</span>
      <span class="shot-dim mono">800 × 600 px · Δheight = 0 px</span>
    </div>
    ${dialogHtml}
  </div>`
}

function overviewFrame() {
  const cells = [
    ['01 · 通用（纯文本优先 · 外观/语言置顶）', generalContent('L')],
    ['02 · 模型（Main.png 三列账户卡 + 更换 Key）', modelsContent('L', { showMenu: true })],
    ['03 · AI 策略（细分默认模型 + 对话分类）', aiPolicyContent('L')],
    ['04 · 自动化与权限（真 MCP / 助手官方 Logo）', automationMcpContent('L')],
    ['05 · 文件（仅真实目录与读写状态）', fileContent('L')],
    ['06 · 关于（真 Nomi Logo · 含上手 4 步）', aboutContent('L')],
  ]
  return `<div class="overview" data-shot="00-overview-sheet">
    <div class="ov-head">
      <div>
        <h1>Nomi 设置重设计 · 方案 S-A v2（6 页签固定框架总览）</h1>
        <p>全部 6 个主页签与二级子页锁定 <b>800 × 600 px</b>（Δheight === 0 px）；严格执行三层图标规则：真实外部实体用官方 PNG/SVG、普通设置行零装饰灰框纯文本优先、APIMart 账户卡对齐 Main.png 三列积分语义。</p>
      </div>
      <div class="ov-pill mono">v2 · 6 Tabs · 800×600 Fixed · ΔH = 0px</div>
    </div>
    <div class="ov-grid">
      ${cells
        .map(
          ([title, html]) => `<div class="ov-cell">
            <div class="ov-cell-h"><span>${title}</span><span class="mono c40">800 × 600</span></div>
            <div class="ov-scale">${html}</div>
          </div>`,
        )
        .join('')}
    </div>
  </div>`
}

// ── 真实 Nomi CSS Tokens（src/theme/nomi-tokens.css）──
const TOKENS_L = `
  --nomi-bg: oklch(0.985 0.003 90);
  --nomi-paper: oklch(1 0 0);
  --nomi-ink: oklch(0.22 0.01 80);
  --nomi-ink-80: oklch(0.32 0.01 80);
  --nomi-ink-60: oklch(0.50 0.01 80);
  --nomi-ink-40: oklch(0.68 0.01 80);
  --nomi-ink-30: oklch(0.78 0.01 80);
  --nomi-ink-20: oklch(0.88 0.005 80);
  --nomi-ink-10: oklch(0.94 0.003 80);
  --nomi-ink-05: oklch(0.97 0.003 80);
  --nomi-chrome: oklch(0.97 0.003 80);
  --nomi-line: oklch(0.91 0.004 80);
  --nomi-line-soft: oklch(0.95 0.003 80);
  --nomi-accent: oklch(0.55 0.13 250);
  --nomi-accent-soft: color-mix(in srgb, oklch(0.55 0.13 250) 12%, oklch(1 0 0));
  --nomi-danger: oklch(0.55 0.13 25);
  --nomi-danger-ink: oklch(0.45 0.13 25);
  --nomi-danger-soft: oklch(0.955 0.021 25);
  --nomi-warning-ink: oklch(0.45 0.085 72);
  --nomi-warning-soft: oklch(0.968 0.024 72);
  --nomi-warning-edge: oklch(0.905 0.07 72);
  --nomi-success: oklch(0.55 0.09 145);
  --nomi-success-ink: oklch(0.45 0.09 145);
  --nomi-success-soft: oklch(0.962 0.033 145);
  --nomi-info-ink: oklch(0.45 0.13 250);
  --nomi-info-soft: oklch(0.957 0.021 250);
  --nomi-logo-ground: oklch(0.22 0.01 80);
  --nomi-shadow-sm: 0 1px 2px oklch(0 0 0 / 0.04), 0 1px 1px oklch(0 0 0 / 0.03);
  --nomi-shadow-md: 0 2px 4px oklch(0 0 0 / 0.04), 0 8px 24px oklch(0 0 0 / 0.06);
  --nomi-shadow-lg: 0 4px 8px oklch(0 0 0 / 0.05), 0 20px 50px oklch(0 0 0 / 0.09);
`

const TOKENS_D = `
  --nomi-bg: oklch(0.18 0.006 80);
  --nomi-paper: oklch(0.235 0.007 80);
  --nomi-ink: oklch(0.93 0.006 85);
  --nomi-ink-80: oklch(0.84 0.006 85);
  --nomi-ink-60: oklch(0.70 0.006 85);
  --nomi-ink-40: oklch(0.62 0.006 85);
  --nomi-ink-30: oklch(0.50 0.006 85);
  --nomi-ink-20: oklch(0.42 0.006 85);
  --nomi-ink-10: oklch(0.34 0.006 85);
  --nomi-ink-05: oklch(0.30 0.006 85);
  --nomi-chrome: oklch(0.155 0.006 80);
  --nomi-line: oklch(0.36 0.007 80);
  --nomi-line-soft: oklch(0.31 0.007 80);
  --nomi-accent: oklch(0.70 0.13 250);
  --nomi-accent-soft: color-mix(in srgb, oklch(0.70 0.13 250) 26%, oklch(0.235 0.007 80));
  --nomi-danger: oklch(0.72 0.13 25);
  --nomi-danger-ink: oklch(0.82 0.13 25);
  --nomi-danger-soft: oklch(0.3 0.048 25);
  --nomi-warning-ink: oklch(0.82 0.085 72);
  --nomi-warning-soft: oklch(0.295 0.04 72);
  --nomi-warning-edge: oklch(0.395 0.058 72);
  --nomi-success: oklch(0.72 0.09 145);
  --nomi-success-ink: oklch(0.82 0.09 145);
  --nomi-success-soft: oklch(0.295 0.042 145);
  --nomi-info-ink: oklch(0.82 0.13 250);
  --nomi-info-soft: oklch(0.295 0.045 250);
  --nomi-logo-ground: oklch(0.30 0.01 80);
  --nomi-shadow-sm: 0 1px 2px oklch(0 0 0 / 0.32), 0 1px 1px oklch(0 0 0 / 0.22);
  --nomi-shadow-md: 0 2px 5px oklch(0 0 0 / 0.30), 0 14px 34px oklch(0 0 0 / 0.32);
  --nomi-shadow-lg: 0 4px 10px oklch(0 0 0 / 0.30), 0 24px 64px oklch(0 0 0 / 0.45);
`

const CSS = `
*{box-sizing:border-box}
body{margin:0;background:#ecebe8;font-family:"Inter Variable",Inter,-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.L{${TOKENS_L}}
.D{${TOKENS_D}}
.nm{color:var(--nomi-ink);font-size:13px;line-height:19px}
.ico{flex:none;display:block}
.mono{font-family:ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,monospace;font-variant-numeric:tabular-nums}
.c40{color:var(--nomi-ink-40)}
.c60{color:var(--nomi-ink-60)}

/* 单屏呈现画板 */
.shot{display:inline-flex;flex-direction:column;align-items:center;padding:24px 36px 32px;gap:14px;width:872px}
.shot-l{background:oklch(0.945 0.004 85)}
.shot-d{background:oklch(0.14 0.005 80)}
.shot-meta{width:800px;display:flex;align-items:center;gap:10px;font-size:12px}
.shot-l .shot-meta{color:oklch(0.38 0.01 80)}
.shot-d .shot-meta{color:oklch(0.75 0.006 85)}
.shot-tag{padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;background:oklch(0.55 0.13 250 / 0.14);color:oklch(0.45 0.13 250)}
.shot-d .shot-tag{background:oklch(0.70 0.13 250 / 0.22);color:oklch(0.82 0.13 250)}
.shot-title{font-weight:600;font-size:13px}
.shot-dim{margin-left:auto;font-size:11px;opacity:.75}

/* 总览画板 (3x2) */
.overview{width:1700px;padding:28px 32px 34px;background:oklch(0.955 0.004 85);color:oklch(0.22 0.01 80)}
.ov-head{display:flex;align-items:flex-start;justify-content:space-between;gap:24px;margin-bottom:22px}
.ov-head h1{margin:0;font-size:20px;line-height:28px;font-weight:600;letter-spacing:-0.01em}
.ov-head p{margin:6px 0 0;font-size:13px;line-height:20px;color:oklch(0.46 0.01 80);max-width:1180px}
.ov-pill{flex:none;padding:6px 12px;border-radius:999px;background:oklch(0.22 0.01 80);color:#fff;font-size:12px;font-weight:600}
.ov-grid{display:grid;grid-template-columns:repeat(3,532px);gap:20px}
.ov-cell{display:flex;flex-direction:column;gap:8px}
.ov-cell-h{display:flex;justify-content:space-between;align-items:center;font-size:12px;font-weight:600;color:oklch(0.32 0.01 80);padding:0 2px}
.ov-scale{width:532px;height:399px;position:relative;overflow:hidden;border-radius:11px}
.ov-scale > .dlg{transform:scale(0.665);transform-origin:top left}

/* 固定 800×600 设置弹窗 */
.dlg{
  position:relative;
  width:800px;
  height:600px;
  display:flex;
  border-radius:16px;
  background:var(--nomi-paper);
  box-shadow:0 0 0 1px var(--nomi-line), var(--nomi-shadow-lg);
  overflow:hidden;
}

/* 左栏 188px */
.snav{
  width:188px;
  height:600px;
  flex:none;
  background:var(--nomi-ink-05);
  border-right:1px solid var(--nomi-line);
  display:flex;
  flex-direction:column;
  padding:16px 10px 14px;
}
.D .snav{background:var(--nomi-chrome)}
.snav-title{
  font-size:14px;
  font-weight:600;
  color:var(--nomi-ink);
  padding:2px 10px 14px;
  letter-spacing:-0.01em;
}
.snav-list{display:flex;flex-direction:column;gap:2px}
.snav-item{
  height:34px;
  padding:0 10px;
  border-radius:7px;
  display:flex;
  align-items:center;
  gap:9px;
  font-size:13px;
  font-weight:450;
  color:var(--nomi-ink-60);
}
.snav-item.on{
  background:var(--nomi-ink);
  color:var(--nomi-paper);
  font-weight:500;
}

/* 右栏 612px */
.spane{
  position:relative;
  width:612px;
  height:600px;
  flex:none;
  display:flex;
  flex-direction:column;
  background:var(--nomi-paper);
}

/* 统一页头 SettingsPageHeader (56px 固定高) */
.sp-head{
  height:56px;
  flex:none;
  padding:0 16px 0 20px;
  border-bottom:1px solid var(--nomi-line-soft);
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:12px;
  background:var(--nomi-paper);
}
.sp-head-l{display:flex;align-items:center;gap:8px;min-width:0;flex:1}
.sp-head-t{min-width:0}
.sp-head-t h2{margin:0;font-size:15px;line-height:20px;font-weight:600;color:var(--nomi-ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sp-head-t p{margin:1px 0 0;font-size:11.5px;line-height:15px;color:var(--nomi-ink-60);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sp-head-r{display:flex;align-items:center;gap:6px;flex:none}
.back-btn{margin-left:-6px}

/* 可滚动正文区 */
.sbody{
  flex:1;
  min-height:0;
  overflow:hidden;
  padding:14px 20px 18px;
  display:flex;
  flex-direction:column;
  gap:14px;
}

/* 统一分组 SettingsGroup */
.sgrp{display:flex;flex-direction:column;gap:6px}
.sgrp-h{
  display:flex;
  align-items:center;
  justify-content:space-between;
  padding:0 2px;
  font-size:11.5px;
  line-height:16px;
  font-weight:600;
  color:var(--nomi-ink-60);
}
.sgrp-r{display:inline-flex;align-items:center;gap:5px;font-weight:500;color:var(--nomi-ink-60)}
.sgrp-card{
  border-radius:10px;
  border:1px solid var(--nomi-line);
  background:var(--nomi-paper);
  overflow:hidden;
}
.D .sgrp-card{background:oklch(0.255 0.007 80)}

/* 统一设置行 SettingsRow（文本优先，零装饰灰框） */
.srow{
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:14px;
  min-height:46px;
  padding:9px 14px;
  border-top:1px solid var(--nomi-line-soft);
}
.srow:first-child{border-top:0}
.srow.muted .srow-t,.srow.muted .srow-s{color:var(--nomi-ink-40)}
.srow.muted .mflogo{opacity:.45}
.srow-l{display:flex;align-items:center;gap:10px;min-width:0;flex:1}
.srow-tx{min-width:0;flex:1}
.srow-t{font-size:13px;line-height:18px;font-weight:500;color:var(--nomi-ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.srow-s{margin-top:1px;font-size:11.5px;line-height:15.5px;color:var(--nomi-ink-60);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.srow-r{display:flex;align-items:center;gap:8px;flex:none}
.chev{color:var(--nomi-ink-40);flex:none}
.rval{font-size:12px;color:var(--nomi-ink-60);white-space:nowrap}
.rval.acc{color:var(--nomi-accent);font-weight:500}

/* Tier A: 真实厂商 PNG 徽标（VendorLogoImage 风格：28×28 白底圆角描边） */
.vlogo{
  width:28px;
  height:28px;
  border-radius:6px;
  border:1px solid var(--nomi-line);
  background:#ffffff;
  overflow:hidden;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  flex:none;
}
.vlogo img{
  width:100%;
  height:100%;
  object-fit:contain;
  display:block;
}

/* Tier A: 真实外部助手 / MCP / 本机引擎 SVG 徽标框（28×28） */
.elogo{
  width:28px;
  height:28px;
  border-radius:6px;
  border:1px solid var(--nomi-line);
  background:var(--nomi-paper);
  display:inline-grid;
  place-items:center;
  flex:none;
  color:var(--nomi-ink);
}
.D .elogo{background:var(--nomi-ink-05)}
.elogo svg{width:17px;height:17px;display:block}
.elogo.mono-svg svg{color:var(--nomi-ink)}

/* Tier A: 模型家族单色品牌标（NomiIdentityIcon 风格：无厚重灰框） */
.mflogo{
  width:20px;
  height:20px;
  display:inline-grid;
  place-items:center;
  flex:none;
  color:var(--nomi-ink-80);
}
.mflogo svg{width:16px;height:16px;display:block}

/* Nomi 官方品牌标 */
.nomi-logo{display:inline-flex;flex:none}
.nomi-logo svg{display:block}

/* 控件原子 */
.seg{
  display:inline-flex;
  align-items:center;
  height:28px;
  padding:2px;
  border-radius:7px;
  background:var(--nomi-ink-05);
  border:1px solid var(--nomi-line-soft);
}
.seg span{
  height:22px;
  padding:0 10px;
  border-radius:5px;
  display:inline-flex;
  align-items:center;
  font-size:12px;
  color:var(--nomi-ink-60);
  white-space:nowrap;
}
.seg .on{
  background:var(--nomi-paper);
  color:var(--nomi-ink);
  font-weight:500;
  box-shadow:var(--nomi-shadow-sm);
}

.sw{
  width:34px;
  height:20px;
  border-radius:999px;
  background:var(--nomi-ink-20);
  padding:2px;
  display:inline-flex;
  align-items:center;
  flex:none;
}
.sw i{
  width:16px;
  height:16px;
  border-radius:999px;
  background:var(--nomi-paper);
  box-shadow:0 1px 2px oklch(0 0 0 / 0.18);
  display:block;
}
.sw.on{background:var(--nomi-ink);justify-content:flex-end}
.D .sw.on{background:var(--nomi-accent)}
.D .sw i{background:#fff}

.wbb{
  display:inline-flex;
  align-items:center;
  justify-content:center;
  gap:5px;
  height:30px;
  padding:0 11px;
  border-radius:7px;
  font-size:12px;
  font-weight:500;
  white-space:nowrap;
  border:1px solid var(--nomi-line);
  background:var(--nomi-paper);
  color:var(--nomi-ink);
}
.wbb.sm{height:26px;padding:0 10px;font-size:11.5px}
.wbb.pri{background:var(--nomi-ink);color:var(--nomi-paper);border-color:var(--nomi-ink)}
.wbi{
  width:28px;
  height:28px;
  border-radius:7px;
  display:inline-grid;
  place-items:center;
  color:var(--nomi-ink-60);
  flex:none;
}
.wbi.btn-active{background:var(--nomi-ink-10);color:var(--nomi-ink)}
.wbi.dis{opacity:.35}

.badge{
  display:inline-flex;
  align-items:center;
  height:20px;
  padding:0 7px;
  border-radius:999px;
  font-size:11px;
  font-weight:500;
  white-space:nowrap;
  flex:none;
}
.badge.ok{background:var(--nomi-success-soft);color:var(--nomi-success-ink)}
.badge.warn{background:var(--nomi-warning-soft);color:var(--nomi-warning-ink)}
.badge.info{background:var(--nomi-info-soft);color:var(--nomi-info-ink)}
.badge.neutral{background:var(--nomi-ink-05);color:var(--nomi-ink-60);border:1px solid var(--nomi-line-soft)}

.dot{width:7px;height:7px;border-radius:999px;flex:none;display:inline-block}
.dot.ok{background:var(--nomi-success)}

.kbd{
  height:26px;
  padding:0 8px;
  border-radius:6px;
  background:var(--nomi-ink-05);
  border:1px solid var(--nomi-line);
  font-family:ui-monospace,"SF Mono",monospace;
  font-size:11.5px;
  color:var(--nomi-ink-80);
  display:inline-flex;
  align-items:center;
}

.nsel{
  height:28px;
  padding:0 8px 0 10px;
  border-radius:7px;
  border:1px solid var(--nomi-line);
  background:var(--nomi-paper);
  font-size:12px;
  color:var(--nomi-ink);
  display:inline-flex;
  align-items:center;
  gap:6px;
  white-space:nowrap;
}
.D .nsel{background:var(--nomi-ink-05)}

/* 模型页 APIMart 账户卡（严格对齐 Main.png 三列积分布局） */
.acard{
  border-radius:10px;
  border:1px solid var(--nomi-line);
  background:var(--nomi-paper);
  overflow:hidden;
  flex:none;
}
.D .acard{background:oklch(0.255 0.007 80)}
.acard-top{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 14px}
.acard-metrics{
  display:grid;
  grid-template-columns:repeat(3,1fr);
  border-top:1px solid var(--nomi-line-soft);
  background:var(--nomi-ink-05);
}
.D .acard-metrics{background:oklch(0.21 0.006 80)}
.ametric{padding:9px 14px 10px;border-right:1px solid var(--nomi-line-soft);display:flex;flex-direction:column;gap:2px}
.ametric:last-child{border-right:0}
.am-k{font-size:11px;color:var(--nomi-ink-60)}
.am-v{font-size:15px;line-height:20px;font-weight:600;color:var(--nomi-ink);font-variant-numeric:tabular-nums;margin-top:1px}
.am-sub{font-size:11px;line-height:15px;color:var(--nomi-ink-60);margin-top:2px;white-space:nowrap}
.am-link{font-style:normal;color:var(--nomi-accent);font-weight:500}

/* ⋯ 弹出菜单 */
.popmenu{
  position:absolute;
  z-index:30;
  padding:4px;
  border-radius:10px;
  background:var(--nomi-paper);
  box-shadow:0 0 0 1px var(--nomi-line), var(--nomi-shadow-lg);
}
.pmi{
  height:30px;
  padding:0 9px;
  border-radius:6px;
  display:flex;
  align-items:center;
  gap:8px;
  font-size:12.5px;
  color:var(--nomi-ink);
}
.pmi .ico{color:var(--nomi-ink-60)}
.pmi.hi{background:var(--nomi-ink-05);font-weight:500}
.pmi.danger{color:var(--nomi-danger-ink)}
.pmi.danger .ico{color:var(--nomi-danger-ink)}
.pmsep{height:1px;background:var(--nomi-line-soft);margin:4px 2px}

/* 紧凑常驻搜索条 */
.searchbar{
  height:34px;
  padding:0 11px;
  border-radius:8px;
  border:1px solid var(--nomi-line);
  background:var(--nomi-ink-05);
  display:flex;
  align-items:center;
  gap:8px;
  font-size:12px;
  color:var(--nomi-ink-40);
  flex:none;
}
.D .searchbar{background:oklch(0.21 0.006 80)}

/* 温和维护提示条 */
.notice{
  display:flex;
  align-items:center;
  gap:8px;
  padding:8px 11px;
  border-radius:8px;
  font-size:11.5px;
  line-height:16px;
  flex:none;
}
.notice.info{background:var(--nomi-info-soft);color:var(--nomi-info-ink)}

/* AI 策略：细分默认模型展开子格 */
.subgrid{
  border-top:1px solid var(--nomi-line-soft);
  background:var(--nomi-ink-05);
  padding:9px 14px;
  display:grid;
  grid-template-columns:1fr 1fr;
  gap:8px 16px;
}
.D .subgrid{background:oklch(0.21 0.006 80)}
.subgrid-row{
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:8px;
  font-size:12px;
  color:var(--nomi-ink-60);
}

.order-pills{display:inline-flex;align-items:center;gap:4px}
.order-pills i{
  font-style:normal;
  height:20px;
  padding:0 6px;
  border-radius:5px;
  background:var(--nomi-ink-05);
  border:1px solid var(--nomi-line-soft);
  font-size:11px;
  color:var(--nomi-ink-80);
  display:inline-flex;
  align-items:center;
}

/* 模型框整理二级页 */
.mb-top{display:flex;align-items:center;justify-content:space-between;gap:10px;flex:none}
.chips{display:inline-flex;align-items:center;gap:4px}
.vchip{
  height:20px;
  padding:0 7px;
  border-radius:999px;
  font-size:11px;
  border:1px solid var(--nomi-line);
  color:var(--nomi-ink-40);
  display:inline-flex;
  align-items:center;
}
.vchip.on{background:var(--nomi-accent-soft);border-color:transparent;color:var(--nomi-ink);font-weight:500}
.row-acts{display:inline-flex;align-items:center;gap:2px}

/* 文件页路径块 */
.path-block{padding:12px 14px;display:flex;flex-direction:column;gap:8px}
.path-label{font-size:12.5px;font-weight:500;color:var(--nomi-ink)}
.path-box{
  padding:8px 10px;
  border-radius:7px;
  background:var(--nomi-ink-05);
  border:1px solid var(--nomi-line-soft);
  font-size:12px;
  color:var(--nomi-ink-80);
  white-space:nowrap;
  overflow:hidden;
  text-overflow:ellipsis;
}
.path-actions{display:flex;align-items:center;gap:8px;margin-top:2px}

/* 关于页品牌卡 */
.brand-card{
  padding:14px;
  border-radius:10px;
  border:1px solid var(--nomi-line);
  background:var(--nomi-paper);
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:14px;
}
.D .brand-card{background:oklch(0.255 0.007 80)}
.brand-name{font-size:16px;line-height:22px;font-weight:600;color:var(--nomi-ink)}
`

const SHOTS = [
  { id: '00-overview-sheet', html: overviewFrame() },
  { id: '01-general-light', html: singleFrame('01-general-light', '通用 · Light（纯文本优先 · 外观与语言置顶）', generalContent('L'), 'L') },
  { id: '02-models-light', html: singleFrame('02-models-light', '模型 · Light（Main.png 三列账户卡 + 真官方 Logo + 更换 Key）', modelsContent('L', { showMenu: true }), 'L') },
  { id: '03-models-other-ways-light', html: singleFrame('03-models-other-ways-light', '模型 › 其他接入方式 · Light（4 分组 · 真 Ollama/ComfyUI Logo · 右对齐 >）', modelsOtherWaysContent('L'), 'L') },
  { id: '04-models-more-builtin-light', html: singleFrame('04-models-more-builtin-light', '模型 › 更多内置平台 · Light（12+ 家真官方 PNG Logo）', modelsMoreBuiltinContent('L'), 'L') },
  { id: '05-ai-policy-light', html: singleFrame('05-ai-policy-light', 'AI 策略 · Light（纯文本优先 · 细分默认模型 + 对话分类）', aiPolicyContent('L'), 'L') },
  { id: '06-ai-model-box-subpage-light', html: singleFrame('06-ai-model-box-subpage-light', 'AI 策略 › 模型框显示与排序 · Light（真模型家族单色 SVG）', aiModelBoxSubpageContent('L'), 'L') },
  { id: '07-automation-mcp-light', html: singleFrame('07-automation-mcp-light', '自动化与权限 · Light（真 Claude Code / Codex / Cursor / MCP Logo）', automationMcpContent('L'), 'L') },
  { id: '08-file-light', html: singleFrame('08-file-light', '文件 · Light（仅真实目录与读写状态 · 零装饰框）', fileContent('L'), 'L') },
  { id: '09-about-light', html: singleFrame('09-about-light', '关于 · Light（真 Nomi Logo · 含上手 4 步 · 无开屏重看）', aboutContent('L'), 'L') },
  { id: '10-models-dark', html: singleFrame('10-models-dark', '模型 · Dark（暗色主题 + 真官方 Logo + Main.png 三列账户卡）', modelsContent('D', { showMenu: false }), 'D') },
  { id: '11-general-dark', html: singleFrame('11-general-dark', '通用 · Dark（暗色主题 · 纯文本优先）', generalContent('D'), 'D') },
]

const fullHtml = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>Nomi 设置重设计 · 方案 S-A v2 高保真设计包</title>
  <style>${CSS}</style>
</head>
<body>
  <div style="display:flex;flex-direction:column;gap:32px;padding:24px;align-items:flex-start">
    ${SHOTS.map((s) => s.html).join('\n')}
  </div>
</body>
</html>`

const htmlPath = path.join(HERE, 'board.html')
fs.writeFileSync(htmlPath, fullHtml, 'utf8')
console.log(`Generated ${htmlPath} (${SHOTS.length} shots, ${iconCache.size} Tabler icons, ${pngCache.size} vendor PNGs, ${lobeCache.size} Lobehub SVGs)`)

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1800, height: 1200 }, deviceScaleFactor: 2 })
await page.goto(`file://${htmlPath}`, { waitUntil: 'networkidle' })

for (const s of SHOTS) {
  const loc = page.locator(`[data-shot="${s.id}"]`)
  const outPreview = path.join(PREVIEW_DIR, `${s.id}.png`)
  await loc.screenshot({ path: outPreview })
  if (DELIVERY_DIR) fs.copyFileSync(outPreview, path.join(DELIVERY_DIR, `${s.id}.png`))
  const box = await loc.boundingBox()
  console.log(`Rendered ${s.id}.png (${Math.round(box.width)}×${Math.round(box.height)} @2x)`)
}

// 校验所有单个弹窗的精确宽高均为 800×600 且所有 img 均成功加载
const check = await page.evaluate(() => {
  const dims = Array.from(document.querySelectorAll('.shot .dlg')).map((el) => {
    const r = el.getBoundingClientRect()
    return { shot: el.closest('[data-shot]')?.getAttribute('data-shot'), w: Math.round(r.width), h: Math.round(r.height) }
  })
  const brokenImgs = Array.from(document.querySelectorAll('img')).filter((img) => !img.complete || img.naturalWidth === 0).map((img) => img.alt)
  return { dims, brokenImgs }
})
for (const d of check.dims) {
  if (d.w !== 800 || d.h !== 600) {
    throw new Error(`Dialog frame mismatch on ${d.shot}: ${d.w}x${d.h}`)
  }
}
if (check.brokenImgs.length > 0) {
  throw new Error(`Broken images detected: ${check.brokenImgs.join(', ')}`)
}
console.log(`Verified all ${check.dims.length} dialog frames are strictly 800×600 (Δheight === 0px) and 0 broken images`)

await browser.close()
