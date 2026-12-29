// 在线试玩独立页（/try 与 /en/try）：
// 外壳、导览、海报兜底与拦截弹窗归官网；真正可交互的演示工作台运行在同源隔离 iframe（/try-frame/，由 vite.webdemo.config.ts 单独产出）。
// 26 项范围清单与 6 步导览直接读 src/webDemo/features.mjs 和 src/webDemo/tour.ts（单源，零手抄）。
import { demoFeatures } from '../../src/webDemo/features.mjs'
import { tour } from '../../src/webDemo/tour.ts'
import { contentByLocale, homeShot } from './content.mjs'
import { renderBreadcrumbs, renderDownloadBand } from './library/common.mjs'
import { libraryCss } from './library/styles.mjs'
import { buildMetadata } from './metadata.mjs'
import { CALCULATOR_CHECKED } from './prices.mjs'
import { escapeAttr, escapeText, localizedPath, otherLocale, renderDocument } from './shell.mjs'

export const TRY_FRAME_SRC = '/try-frame/'

const zhCN = {
  path: '/try',
  htmlLang: 'zh-CN',
  ogLocale: 'zh_CN',
  meta: {
    title: '在线试玩 Nomi：浏览器里的只读示例工作台｜Nomi',
    description: '在浏览器里免登录试玩 Nomi 示例项目《黄昏拾忆》：浏览剧本、分镜表、画布、时间轴与公开约价预览，不发真实 API 请求、不扣费。',
    imageAlt: 'Nomi 在线试玩示例工作台',
  },
  crumbHome: '首页',
  crumbSelf: '在线试玩',
  eyebrow: 'BROWSER DEMO · NO ACCOUNT · ZERO API CALLS',
  title: '在浏览器里试一遍 Nomi',
  lede: '用示例项目《黄昏拾忆》走完剧本、分镜表、画布、约价预览与时间轴。无需登录，不发真实请求，也不会扣费。',
  tourLabel: '试玩导览步骤',
  previewSend: '试一下发送预估',
  nextStep: '下一步 →',
  posterAlt: 'Nomi 真实画布界面预览：示例项目分镜与节点排布',
  frameTitle: 'Nomi 交互式演示工作台',
  launchLabel: '启动交互工作台',
  statusReady: '交互工作台已就绪：可自由切换 6 步导览，所有操作仅在本地内存运行。',
  statusLoading: '正在加载同源隔离的交互工作台…',
  statusNarrow: '交互工作台需要 1280px 及以上桌面浏览器；当前先展示真实界面预览。',
  statusUnavailable: '当前静态预览未附带交互工作台构建产物（/try-frame/）；下方保留真实界面预览与完整功能范围，下载桌面版可体验全部功能。',
  statusFailed: '交互工作台启动失败，已切回静态界面预览。',
  replayUnavailable: '这一版暂未内嵌录好的 Agent 回放帧，这里不模拟对话。下载桌面版可体验完整的 Agent 提问与花钱确认。',
  scopeLabel: '范围清单',
  scopeTitle: '浏览器里能试什么、哪些只在桌面版',
  scopeCountSuffix: '项',
  dialogClose: '继续试玩',
  dialogDownload: '免费下载桌面版',
  dialogRatePrefix: 'APIMart 公开约价',
  dialogShotPrefix: '镜',
  dialogRateDate: `核对日期 ${CALCULATOR_CHECKED} · 演示环境不会发出请求或扣费`,
  dialogNoPrice: '这个模型没有公开价，演示环境不编数。',
  blockedCopy: {
    generate: {
      title: '这一步会花钱，只在桌面版真实执行',
      body: '浏览器试玩不会发出任何 API 请求，也不会扣费。在桌面版里，点生成前会先展示同样口径的约价并等你确认。',
    },
    export: {
      title: '导出 MP4 只在桌面版提供',
      body: '浏览器试玩里可以拖动时间轴和预览叠化；真正合成并导出本地 MP4 需要桌面版的本地渲染环境。',
    },
    edit: {
      title: '这项重编辑只在桌面版提供',
      body: '裁剪、旋转、切宫格和画板可在浏览器试玩里直接用；抠图、高清、扩图、图层分离和视频拆解需要桌面版。',
    },
    project: {
      title: '新建或切换项目只在桌面版提供',
      body: '浏览器试玩只打开一份只读示例《黄昏拾忆》，改动只停留在当前标签页内存里，不会写入你的硬盘。',
    },
    agent: {
      title: '自由对话只在桌面版提供',
      body: '浏览器试玩不接入真实大模型，也不会执行工具调用。下载桌面版后可接入你自己的 API Key、中转站或外部 MCP。',
    },
    settings: {
      title: '渠道与 Key 设置只在桌面版提供',
      body: '浏览器试玩不需要填 Key，也没有设置宿主。桌面版把 API Key 加密存在系统钥匙串中，不会离开你的电脑。',
    },
  },
}

const english = {
  path: '/en/try',
  htmlLang: 'en',
  ogLocale: 'en_US',
  meta: {
    title: 'Try Nomi Online: Read-Only Sample Workbench | Nomi',
    description: 'Try the Dusk Memory sample project in your browser with no sign-in: explore script, storyboard, canvas, timeline, and price previews with zero API calls.',
    imageAlt: 'Nomi interactive demo workbench',
  },
  crumbHome: 'Home',
  crumbSelf: 'Try online',
  eyebrow: 'BROWSER DEMO · NO ACCOUNT · ZERO API CALLS',
  title: 'Try Nomi in your browser',
  lede: 'Walk through the Dusk Memory sample across script, storyboard, canvas, price preview, and timeline. No sign-in, no API calls, no charges.',
  tourLabel: 'Demo walkthrough steps',
  previewSend: 'Preview estimate',
  nextStep: 'Next →',
  posterAlt: 'Real Nomi canvas preview showing sample shots and node layout',
  frameTitle: 'Nomi interactive demo workbench',
  launchLabel: 'Launch workbench',
  statusReady: 'Interactive workbench ready. Switch through all 6 steps; everything stays in memory.',
  statusLoading: 'Loading isolated same-origin demo workbench…',
  statusNarrow: 'The interactive workbench requires a desktop browser at 1280px or wider. Showing the static canvas preview instead.',
  statusUnavailable: 'This static preview does not bundle the interactive frame (/try-frame/). Download the desktop app for the full workbench.',
  statusFailed: 'The interactive workbench failed to load. Showing the static preview instead.',
  replayUnavailable: 'Recorded Agent playback frames are not bundled in this build, so no simulated chat is shown. Download the desktop app to try real Agent confirmations.',
  scopeLabel: 'What is included',
  scopeTitle: 'What works in the browser vs. desktop only',
  scopeCountSuffix: 'items',
  dialogClose: 'Keep exploring',
  dialogDownload: 'Free download',
  dialogRatePrefix: 'APIMart public estimate',
  dialogShotPrefix: 'Shot',
  dialogRateDate: `Checked ${CALCULATOR_CHECKED} · Demo never sends requests or charges`,
  dialogNoPrice: 'No public price is listed for this model.',
  blockedCopy: {
    generate: {
      title: 'Generation runs only in the desktop app',
      body: 'The browser demo never calls an API or charges you. In the desktop app, the same estimate appears before every shot waits for your approval.',
    },
    export: {
      title: 'MP4 export runs only in the desktop app',
      body: 'Scrub the timeline and preview dissolves right here. Rendering and exporting an MP4 file requires the local desktop runtime.',
    },
    edit: {
      title: 'This edit tool is desktop only',
      body: 'Crop, rotate, grid split, and whiteboard work in the browser demo. Background removal, upscaling, outpainting, layer separation, and shot splitting require the desktop app.',
    },
    project: {
      title: 'Creating or switching projects is desktop only',
      body: 'The browser demo opens one sample project, Dusk Memory, in temporary tab memory and never writes to disk.',
    },
    agent: {
      title: 'Free-form Agent chat is desktop only',
      body: 'The browser demo connects to no live LLM and executes no tools. Use your own API key, relay, or MCP client in the desktop app.',
    },
    settings: {
      title: 'Provider and key settings are desktop only',
      body: 'The browser demo needs no API key and mounts no settings host. The desktop app stores keys encrypted in your OS keychain.',
    },
  },
}

const byLocale = { 'zh-CN': zhCN, en: english }

const tryCss = `
${libraryCss()}
.try-page { padding-block: 48px 0; }
.try-head { max-width: 52rem; }
.try-head .eyebrow { margin-top: 16px; }
.try-title { margin-top: 10px; font-size: clamp(36px, 4.8vw, 60px); line-height: 1.12; }
.try-tour { margin-top: 32px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 14px; }
.try-steps { display: flex; flex-wrap: wrap; gap: 6px; }
.try-step {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 8px 12px; border-radius: 999px; border: 1px solid var(--line-strong);
  background: var(--paper); color: var(--ink-2); font-family: var(--font-ui); font-size: 13px; font-weight: 500;
  white-space: nowrap; cursor: pointer; transition: border-color 140ms, background-color 140ms, color 140ms;
}
.try-step:hover { border-color: var(--ink-3); color: var(--ink); }
.try-step[aria-current="step"] { background: var(--ink); color: var(--ground); border-color: var(--ink); font-weight: 600; }
.try-step-num { font-family: var(--font-mono); font-size: 12px; opacity: 0.72; }
.try-controls { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.try-stage-wrap { margin-top: 18px; }
.try-stage {
  position: relative; width: 100%; aspect-ratio: 16 / 10; min-height: 540px; max-height: 82vh;
  background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius-lg); overflow: hidden;
  box-shadow: var(--shadow-window);
}
.try-frame { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; background: var(--ground); }
.try-poster { position: relative; width: 100%; height: 100%; display: flex; align-items: flex-end; }
.try-poster img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: top center; }
.try-overlay {
  position: relative; z-index: 1; width: 100%; padding: 56px 28px 28px;
  background: linear-gradient(180deg, rgb(11 11 12 / 0) 0%, rgb(11 11 12 / 0.88) 42%, rgb(11 11 12 / 0.96) 100%);
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px 24px;
}
.try-status { margin: 0; color: var(--ink); font-size: 15px; line-height: 1.55; max-width: 44rem; }
.try-overlay-actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.try-replay-banner {
  margin-top: 12px; padding: 14px 18px; border-radius: var(--radius);
  background: var(--accent-soft); border: 1px solid var(--line-strong); color: var(--ink); font-size: 15px; line-height: 1.6;
}
.try-scope { margin-top: 84px; padding-block: 72px 84px; border-top: 1px solid var(--line-soft); }
.try-scope h2 { margin-top: 10px; font-size: clamp(28px, 3.6vw, 44px); }
.try-grid { margin-top: 32px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; }
@media (max-width: 860px) { .try-grid { grid-template-columns: 1fr; } }
.try-card {
  background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius-lg); padding: 24px 26px;
}
.try-card-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding-bottom: 14px; border-bottom: 1px solid var(--line-soft); }
.try-card-head h3 { margin: 0; font-size: 19px; line-height: 1.35; }
.try-card-count { font-family: var(--font-mono); font-size: 13px; color: var(--ink-3); white-space: nowrap; }
.try-card ul { margin: 16px 0 0; padding: 0; list-style: none; display: grid; gap: 10px; }
.try-card li { position: relative; padding-left: 16px; color: var(--ink-2); font-size: 15px; line-height: 1.55; }
.try-card li::before { content: ""; position: absolute; left: 0; top: 0.62em; width: 5px; height: 5px; border-radius: 999px; background: var(--line-strong); }
.try-card-direct li::before { background: var(--accent); }
.try-dialog-body { padding: 20px 24px 24px; display: grid; gap: 16px; }
.try-dialog-copy { margin: 0; font-size: 15px; line-height: 1.65; color: var(--ink-2); }
.try-quote { padding: 14px 16px; border-radius: var(--radius); background: var(--paper); border: 1px solid var(--line-strong); display: grid; gap: 4px; }
.try-quote-amount { margin: 0; font-family: var(--font-mono); font-size: 28px; line-height: 1.15; color: var(--ink); }
.try-quote-meta { margin: 0; font-size: 15px; line-height: 1.5; color: var(--ink-2); }
.try-dialog-actions { display: flex; flex-wrap: wrap; gap: 10px; justify-content: flex-end; }
#try-blocked-dialog { width: min(520px, calc(100vw - 32px)); max-width: 520px; }
@media (max-width: 760px) {
  .try-page { padding-top: 28px; }
  .try-stage { min-height: 400px; aspect-ratio: 4 / 3; }
  .try-overlay { padding: 48px 18px 18px; }
  .try-scope { margin-top: 56px; padding-block: 56px; }
}
`

export function tryClientJs(locale) {
  const page = byLocale[locale]
  const cfg = {
    locale,
    frameSrc: TRY_FRAME_SRC,
    frameTitle: page.frameTitle,
    statusReady: page.statusReady,
    statusLoading: page.statusLoading,
    statusNarrow: page.statusNarrow,
    statusUnavailable: page.statusUnavailable,
    statusFailed: page.statusFailed,
    replayUnavailable: page.replayUnavailable,
    dialogRatePrefix: page.dialogRatePrefix,
    dialogShotPrefix: page.dialogShotPrefix,
    dialogRateDate: page.dialogRateDate,
    dialogNoPrice: page.dialogNoPrice,
    blockedCopy: page.blockedCopy,
    steps: tour.map((step) => step.id),
  }
  return `(() => {
  const stage = document.querySelector('[data-try-stage]')
  if (!stage) return
  const cfg = ${JSON.stringify(cfg)}
  const stepButtons = Array.from(document.querySelectorAll('[data-try-step]'))
  const sendBtn = document.querySelector('[data-try-send]')
  const nextBtn = document.querySelector('[data-try-next]')
  const launchBtn = document.querySelector('[data-try-launch]')
  const statusEl = stage.querySelector('[data-try-status]')
  const posterEl = stage.querySelector('[data-try-poster]')
  const replayBanner = document.querySelector('[data-try-replay-banner]')
  const dialog = document.getElementById('try-blocked-dialog')
  const dialogTitle = document.getElementById('try-blocked-title')
  const dialogBody = dialog?.querySelector('[data-try-blocked-body]')
  const dialogQuote = dialog?.querySelector('[data-try-blocked-quote]')
  const dialogDownload = dialog?.querySelector('[data-try-blocked-download]')
  const dialogClose = dialog?.querySelector('[data-try-blocked-close]')
  const downloadDialog = document.getElementById('download-dialog')
  let activeStep = cfg.steps[0]
  let iframe = null
  let frameReady = false
  let probing = false

  const isMobile = () => /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)
  const canHostFrame = () => window.innerWidth >= 1280 && !isMobile()
  const setStatus = (text) => { if (statusEl) statusEl.textContent = text }

  const setActiveStep = (stepId) => {
    if (!cfg.steps.includes(stepId)) return
    activeStep = stepId
    for (const btn of stepButtons) {
      const active = btn.getAttribute('data-try-step') === stepId
      if (active) btn.setAttribute('aria-current', 'step')
      else btn.removeAttribute('aria-current')
    }
    if (sendBtn) sendBtn.hidden = stepId !== 'price'
    if (replayBanner && stepId !== 'agent') replayBanner.hidden = true
  }

  const sendCommand = (command, step) => {
    if (!iframe || !iframe.contentWindow || !frameReady) return false
    iframe.contentWindow.postMessage(
      step ? { type: 'nomi-try', command, step } : { type: 'nomi-try', command },
      window.location.origin,
    )
    return true
  }

  const showPoster = (message, showLaunch) => {
    if (iframe) { iframe.remove(); iframe = null }
    frameReady = false
    if (posterEl) posterEl.hidden = false
    if (launchBtn) launchBtn.hidden = !showLaunch
    setStatus(message)
  }

  const openBlocked = (detail) => {
    if (!dialog || typeof dialog.showModal !== 'function') return
    const action = detail && typeof detail.action === 'string' && cfg.blockedCopy[detail.action] ? detail.action : 'generate'
    const copy = cfg.blockedCopy[action]
    if (dialogTitle) dialogTitle.textContent = copy.title
    if (dialogBody) dialogBody.textContent = copy.body
    if (dialogQuote) {
      dialogQuote.textContent = ''
      if (action === 'generate') {
        const box = document.createElement('div')
        box.className = 'try-quote'
        const quote = detail && detail.price && detail.price.quote
        if (quote && typeof quote.usd === 'number' && Number.isFinite(quote.usd)) {
          const amount = document.createElement('p')
          amount.className = 'try-quote-amount'
          amount.textContent = '$' + quote.usd.toFixed(quote.usd < 0.01 ? 4 : 2)
          const meta = document.createElement('p')
          meta.className = 'try-quote-meta'
          const shot = typeof detail.shot === 'number' ? (cfg.dialogShotPrefix + ' ' + detail.shot + ' · ') : ''
          const secs = detail.price.seconds ? (detail.price.seconds + 's · ') : ''
          meta.textContent = shot + secs + cfg.dialogRatePrefix
          const dateLine = document.createElement('p')
          dateLine.className = 'try-quote-meta'
          dateLine.textContent = cfg.dialogRateDate
          box.append(amount, meta, dateLine)
        } else {
          const meta = document.createElement('p')
          meta.className = 'try-quote-meta'
          meta.textContent = (detail && detail.unavailable) || cfg.dialogNoPrice
          box.append(meta)
        }
        dialogQuote.append(box)
        dialogQuote.hidden = false
      } else {
        dialogQuote.hidden = true
      }
    }
    if (!dialog.open) {
      dialog.showModal()
      document.body.classList.add('modal-open')
    }
  }

  const mountFrame = async () => {
    if (probing || iframe) return
    if (!canHostFrame()) {
      showPoster(cfg.statusNarrow, false)
      return
    }
    probing = true
    setStatus(cfg.statusLoading)
    const frameUrl = new URL(cfg.frameSrc, window.location.href)
    frameUrl.searchParams.set('lang', cfg.locale)
    try {
      const probe = await fetch(frameUrl.href, { method: 'HEAD', credentials: 'omit', redirect: 'error' })
      const type = probe.headers.get('content-type') || ''
      if (!probe.ok || !type.includes('text/html')) {
        showPoster(cfg.statusUnavailable, true)
        return
      }
    } catch {
      showPoster(cfg.statusUnavailable, true)
      return
    } finally {
      probing = false
    }
    const frame = document.createElement('iframe')
    frame.className = 'try-frame'
    frame.src = frameUrl.href
    frame.title = cfg.frameTitle
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin')
    frame.setAttribute('allow', 'clipboard-write')
    iframe = frame
    frameReady = false
    stage.append(frame)
  }

  window.addEventListener('message', (event) => {
    if (!iframe || event.origin !== window.location.origin || event.source !== iframe.contentWindow) return
    const data = event.data
    if (!data || data.type !== 'nomi-try') return
    if (data.event === 'ready') {
      frameReady = true
      if (posterEl) posterEl.hidden = true
      if (launchBtn) launchBtn.hidden = true
      setStatus(cfg.statusReady)
      if (activeStep !== cfg.steps[0]) sendCommand('go', activeStep)
    } else if (data.event === 'poster') {
      showPoster(cfg.statusNarrow, false)
    } else if (data.event === 'failed') {
      showPoster(cfg.statusFailed, true)
    } else if (data.event === 'step' && typeof data.detail === 'string') {
      setActiveStep(data.detail)
    } else if (data.event === 'replay' && data.detail && data.detail.available === false) {
      if (replayBanner) {
        replayBanner.textContent = cfg.replayUnavailable
        replayBanner.hidden = false
      }
    } else if (data.event === 'blocked') {
      openBlocked(data.detail)
    }
  })

  for (const btn of stepButtons) {
    btn.addEventListener('click', () => {
      const stepId = btn.getAttribute('data-try-step')
      if (!stepId) return
      setActiveStep(stepId)
      sendCommand('go', stepId)
    })
  }
  nextBtn?.addEventListener('click', () => {
    if (!sendCommand('next')) {
      const idx = cfg.steps.indexOf(activeStep)
      setActiveStep(cfg.steps[(idx + 1) % cfg.steps.length])
    }
  })
  sendBtn?.addEventListener('click', () => {
    if (!sendCommand('send')) openBlocked({ action: 'generate' })
  })
  launchBtn?.addEventListener('click', () => { void mountFrame() })
  dialogDownload?.addEventListener('click', () => {
    dialog?.close()
    if (downloadDialog && typeof downloadDialog.showModal === 'function') {
      downloadDialog.showModal()
      document.body.classList.add('modal-open')
    }
  })
  dialogClose?.addEventListener('click', () => dialog?.close())

  setActiveStep(cfg.steps[0])
  if (canHostFrame()) void mountFrame()
  else showPoster(cfg.statusNarrow, false)
})()`
}

export function renderTryPage(locale, runtimeFacts) {
  const page = byLocale[locale]
  const content = contentByLocale[locale]
  const poster = homeShot('canvas', locale)
  const crumbs = [{ name: page.crumbHome, path: '/' }, { name: page.crumbSelf, path: '/try' }]
  const groups = demoFeatures(locale)
  const stepButtons = tour.map((step, index) => {
    const active = index === 0 ? ' aria-current="step"' : ''
    const num = String(index + 1).padStart(2, '0')
    return `<button type="button" class="try-step" data-try-step="${escapeAttr(step.id)}"${active}><span class="try-step-num">${num}</span><span>${escapeText(step[locale])}</span></button>`
  }).join('\n')

  const cards = groups.map((group) => {
    const cls = group.id === 'direct' ? 'try-card try-card-direct' : 'try-card'
    const items = group.items.map((item) => `<li>${escapeText(item.label)}</li>`).join('\n')
    const countLabel = locale === 'zh-CN' ? `${group.items.length} ${page.scopeCountSuffix}` : `${group.items.length} ${page.scopeCountSuffix}`
    return `<article class="${cls}" data-try-group="${escapeAttr(group.id)}">
  <div class="try-card-head">
    <h3>${escapeText(group.title)}</h3>
    <span class="try-card-count count">${escapeText(countLabel)}</span>
  </div>
  <ul>
${items}
  </ul>
</article>`
  }).join('\n')

  const main = `<article class="try-page">
  <div class="wrap">
    <header class="try-head">
      ${renderBreadcrumbs(crumbs, locale)}
      <p class="eyebrow">${escapeText(page.eyebrow)}</p>
      <h1 class="display try-title">${escapeText(page.title)}</h1>
      <p class="lede">${escapeText(page.lede)}</p>
    </header>
    <div class="try-tour">
      <nav class="try-steps" aria-label="${escapeAttr(page.tourLabel)}">
        ${stepButtons}
      </nav>
      <div class="try-controls">
        <button type="button" class="button quiet small" data-try-send hidden>${escapeText(page.previewSend)}</button>
        <button type="button" class="button primary small" data-try-next>${escapeText(page.nextStep)}</button>
      </div>
    </div>
    <div class="try-stage-wrap">
      <div class="try-stage" data-try-stage data-try-frame-src="${escapeAttr(TRY_FRAME_SRC)}" data-locale="${escapeAttr(locale)}">
        <div class="try-poster" data-try-poster>
          <img src="${escapeAttr(poster.src)}" alt="${escapeAttr(page.posterAlt)}" width="${poster.width}" height="${poster.height}" fetchpriority="high" />
          <div class="try-overlay">
            <p class="try-status" data-try-status aria-live="polite">${escapeText(page.statusUnavailable)}</p>
            <div class="try-overlay-actions">
              <button type="button" class="button quiet small" data-try-launch hidden>${escapeText(page.launchLabel)}</button>
              <a class="button primary small" data-download-nomi href="#download-options">${escapeText(content.nav.download)}</a>
            </div>
          </div>
        </div>
      </div>
      <p class="try-replay-banner" data-try-replay-banner role="status" hidden></p>
    </div>
  </div>
  <section class="try-scope" aria-labelledby="try-scope-title">
    <div class="wrap">
      <p class="eyebrow">${escapeText(page.scopeLabel)}</p>
      <h2 id="try-scope-title">${escapeText(page.scopeTitle)}</h2>
      <div class="try-grid">
        ${cards}
      </div>
    </div>
  </section>
  ${renderDownloadBand(locale)}
</article>
<dialog id="try-blocked-dialog" aria-labelledby="try-blocked-title">
  <div class="dialog-head"><strong id="try-blocked-title">${escapeText(page.blockedCopy.generate.title)}</strong><button class="dialog-close" type="button" aria-label="${escapeAttr(content.a11y.close)}">×</button></div>
  <div class="try-dialog-body">
    <p class="try-dialog-copy" data-try-blocked-body>${escapeText(page.blockedCopy.generate.body)}</p>
    <div data-try-blocked-quote hidden></div>
    <div class="try-dialog-actions">
      <button type="button" class="button quiet small" data-try-blocked-download>${escapeText(page.dialogDownload)}</button>
      <button type="button" class="button primary small" data-try-blocked-close>${escapeText(page.dialogClose)}</button>
    </div>
  </div>
</dialog>`

  const metadata = buildMetadata(locale, {
    ...page,
    alternates: { 'zh-CN': '/try', en: '/en/try' },
    breadcrumbs: crumbs.map((c) => ({ name: c.name, path: localizedPath(locale, c.path) })),
  }, runtimeFacts)

  return renderDocument({
    locale,
    pageKey: 'try',
    runtimeFacts,
    metadata,
    css: tryCss,
    main,
    alternateHref: localizedPath(otherLocale(locale), '/try'),
    extraScripts: [tryClientJs(locale)],
  })
}

export function tryPages() {
  return [{
    output: { 'zh-CN': 'marketing/try.html', en: 'marketing/en/try.html' },
    render: (locale, runtimeFacts) => renderTryPage(locale, runtimeFacts),
  }]
}
