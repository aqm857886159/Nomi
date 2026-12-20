import { EXPIRES_AT_SUFFIX } from './community-qr.mjs'
import { resolveDownloadRequest, selectDownload } from './downloads.mjs'

/**
 * 页面脚本。home 为真时才带上首页独有的两段：宣传片位、「点一下打开弹窗」的触发器
 * （其它页没有这两样东西，带上就是死代码——评审指出）。
 */
export function homepageClientJs(downloadUrls, { home = true, demoPrices = [], locale = 'zh-CN' } = {}) {
  const homeOnly = home ? `  // 语言建议条：浏览器首选语言属于另一种语言、：存过选择时只看选择（存的不是本页语言就显示），没存过才看浏览器首选语言；点链接（由 data-locale-choice 记下）或关闭都把选择写进 localStorage，
  // 选了本页语言之后不再出现。永远不自动跳转——爬虫以任何语言渲染首页都停在本页（2026-12-20 拍板）。
  const localeHint = document.querySelector('[data-locale-hint]')
  if (localeHint) {
    let savedLocale = null
    try { savedLocale = localStorage.getItem(localeKey) } catch {}
    const firstLanguage = String((navigator.languages && navigator.languages[0]) || navigator.language || '').toLowerCase()
    // 存过选择就只看选择（存的不是本页语言就提示，是本页语言就不提示）；没存过才看浏览器首选语言
    localeHint.hidden = savedLocale ? savedLocale === localeHint.dataset.currentLocale : !firstLanguage.startsWith(localeHint.dataset.hintPrefix)
    localeHint.querySelector('[data-locale-hint-close]')?.addEventListener('click', () => {
      try { localStorage.setItem(localeKey, localeHint.dataset.currentLocale) } catch {}
      localeHint.hidden = true
    })
  }

  // 宣传片位：海报一直在（它是首屏最大的那张图）。循环底片等整页加载完才开始下、播起来再淡入；
  // 减少动效偏好或省流量模式下不播。播放键不开脚本时就是一个指向片子文件的链接，开了脚本就地换成播放器。
  const filmFrame = document.querySelector('[data-film-frame]')
  const filmLoop = filmFrame?.querySelector('video[data-film-loop]')
  const filmPlay = filmFrame?.querySelector('[data-film-play]')
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  // 活演示只在宽屏挂（手机上 16:9 的框只有两百来像素高，画布点不动）；省流量模式不挂。挂了就不再下循环底片。
  const liveDemoSrc = filmFrame?.dataset.liveDemo
  const wantLiveDemo = Boolean(liveDemoSrc) && !navigator.connection?.saveData && window.matchMedia('(min-width: 760px)').matches && 'IntersectionObserver' in window
  const openFilm = (focusPlayer) => {
    if (!filmFrame || !filmPlay || filmFrame.querySelector('video.film-video')) return
    filmFrame.querySelector('iframe.film-live')?.remove()
    const player = document.createElement('video')
    player.className = 'film-video'
    player.src = filmPlay.getAttribute('href')
    player.controls = true
    player.playsInline = true
    player.preload = 'auto'
    const posterSrc = filmFrame.querySelector('img')?.getAttribute('src')
    if (posterSrc) player.poster = posterSrc
    player.setAttribute('aria-label', filmPlay.getAttribute('aria-label') || '')
    filmLoop?.remove()
    filmPlay.remove()
    filmFrame.append(player)
    player.play().catch(() => {})
    if (focusPlayer) player.focus()
  }
  const params = new URLSearchParams(window.location.search)
  const wantFilm = params.get('film') === '1' || window.location.hash === '#film'
  if (filmFrame && filmPlay && wantFilm) {
    const scrollTarget = document.getElementById('film') || filmFrame
    requestAnimationFrame(() => scrollTarget.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' }))
    openFilm(false)
  } else if (filmLoop && !wantLiveDemo && !reduceMotion && !navigator.connection?.saveData) {
    const startLoop = () => {
      filmLoop.preload = 'auto'
      filmLoop.addEventListener('playing', () => filmLoop.classList.add('playing'), { once: true })
      filmLoop.play().catch(() => {})
    }
    if (document.readyState === 'complete') startLoop()
    else window.addEventListener('load', startLoop, { once: true })
  }
  filmPlay?.addEventListener('click', (event) => {
    event.preventDefault()
    openFilm(true)
  })

  // 宣传片位的活演示：整页加载完、框滚进眼前才挂 iframe（海报一直是首屏那张图）；准备好了再淡入盖住海报。
  // 滚出视口就让它暂停轨迹，回来再继续；演示里点「下载 Nomi」走页面自己的下载按钮。
  if (filmFrame && wantLiveDemo && !wantFilm) {
    let liveFrame = null
    const tellDemo = (cmd) => liveFrame?.contentWindow?.postMessage({ type: 'nomi-demo', cmd }, location.origin)
    window.addEventListener('message', (event) => {
      if (event.origin !== location.origin || !liveFrame || event.source !== liveFrame.contentWindow || event.data?.type !== 'nomi-demo') return
      if (event.data.event === 'ready') {
        liveFrame.classList.add('ready')
        filmLoop?.remove()
        filmPlay?.remove()
      }
      if (event.data.event === 'download') document.querySelector('[data-download-nomi]')?.click()
    })
    const liveObserver = new IntersectionObserver((entries) => {
      const visible = entries.some((entry) => entry.isIntersecting)
      if (visible && !liveFrame && !filmFrame.querySelector('video.film-video')) {
        liveFrame = document.createElement('iframe')
        liveFrame.className = 'film-live'
        liveFrame.src = liveDemoSrc
        liveFrame.title = filmFrame.dataset.liveDemoTitle || ''
        filmFrame.append(liveFrame)
      } else {
        tellDemo(visible ? 'resume' : 'pause')
      }
    }, { threshold: 0.35 })
    const watchLiveDemo = () => liveObserver.observe(filmFrame)
    if (document.readyState === 'complete') watchLiveDemo()
    else window.addEventListener('load', watchLiveDemo, { once: true })
  }
  document.querySelectorAll('[data-open-dialog]').forEach((trigger) => trigger.addEventListener('click', (event) => {
    const dialog = document.querySelector('#' + trigger.dataset.openDialog)
    if (!dialog || typeof dialog.showModal !== 'function') return
    event.preventDefault()
    dialog.showModal()
    document.body.classList.add('modal-open')
  }))

  // 群码到期当天 00:00（北京时间）自动换成只剩维护者码卡；构建时已过期的页面本来就是这个状态（同一个 data-expired 标记）。
  const qrRow = document.querySelector('[data-community-qr]')
  const qrExpires = qrRow?.querySelector('[data-group-qr]')?.dataset.expires
  if (qrRow && qrExpires) {
    const expireAt = Date.parse(qrExpires + ${JSON.stringify(EXPIRES_AT_SUFFIX)})
    const lapseIfDue = () => { if (Date.now() >= expireAt) qrRow.dataset.expired = 'true' }
    lapseIfDue()
    // 页面开着跨过到期点也要换；setTimeout 上限约 24.8 天，超出就不排（下次打开页面会再算）。
    const wait = expireAt - Date.now()
    if (wait > 0 && wait < 2 ** 31 - 1) setTimeout(lapseIfDue, wait)
  }

  // 首页 03 段可交互画布演示：点选或拖动节点看提示词、切换模型、实时算每镜约价胶囊，点生成引导在 Nomi 中打开。
  const demoCanvas = document.querySelector('[data-demo-canvas]')
  if (demoCanvas) {
    const priceById = new Map(${JSON.stringify(demoPrices)}.map((item) => [item.id, item]))
    const zh = ${JSON.stringify(locale === 'zh-CN')}
    const demoNodes = Array.from(demoCanvas.querySelectorAll('[data-demo-node]'))
    const promptEl = demoCanvas.querySelector('[data-demo-prompt]')
    const modeEl = demoCanvas.querySelector('[data-demo-mode]')
    const modelSelect = demoCanvas.querySelector('[data-demo-model]')
    const capsuleEl = demoCanvas.querySelector('[data-demo-capsule]')
    const openNomiEl = demoCanvas.querySelector('[data-demo-open-nomi]')
    const selectedModels = new Map(demoNodes.map((node) => [node.dataset.nodeId, node.dataset.defaultModel]))
    let activeNode = demoNodes[0] || null

    const formatEstimate = (modelId, durationSeconds) => {
      const price = priceById.get(modelId)
      if (!price) return ''
      const rate = Number(String(price.apimart).replace(/[^0-9.]/g, ''))
      if (!Number.isFinite(rate)) return price.apimart
      if (price.unit === 'second') {
        const secs = Math.max(1, Number(durationSeconds) || 5)
        const total = (rate * secs).toFixed(4).replace(/0+$/, '').replace(/\\.$/, '')
        return zh ? ('预估 $' + total + '（' + secs + 's）') : ('Est. $' + total + ' (' + secs + 's)')
      }
      if (price.unit === 'image') {
        return zh ? ('预估 ' + price.apimart + ' / 张') : ('Est. ' + price.apimart + ' / image')
      }
      return zh ? ('预估 ' + price.apimart + ' / 百万 token') : ('Est. ' + price.apimart + ' / 1M tokens')
    }

    const syncDemoInspector = () => {
      if (!activeNode) return
      const nodeId = activeNode.dataset.nodeId
      const modelId = selectedModels.get(nodeId) || activeNode.dataset.defaultModel
      for (const node of demoNodes) {
        const selected = node === activeNode
        node.classList.toggle('active', selected)
        node.setAttribute('aria-pressed', String(selected))
      }
      if (promptEl) promptEl.textContent = activeNode.dataset.prompt || ''
      if (modeEl) modeEl.textContent = activeNode.dataset.mode || ''
      if (modelSelect && modelId) modelSelect.value = modelId
      if (capsuleEl && modelId) capsuleEl.textContent = formatEstimate(modelId, activeNode.dataset.duration)
    }

    demoNodes.forEach((node) => {
      let dragState = null
      const offset = { x: 0, y: 0 }
      node.dataset.dx = '0'
      node.dataset.dy = '0'
      node.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 && event.pointerType === 'mouse') return
        const dx = Number(node.dataset.dx) || 0
        const dy = Number(node.dataset.dy) || 0
        dragState = { id: event.pointerId, startX: event.clientX, startY: event.clientY, baseX: dx, baseY: dy, moved: false }
        node.setPointerCapture?.(event.pointerId)
      })
      node.addEventListener('pointermove', (event) => {
        if (!dragState || dragState.id !== event.pointerId) return
        const deltaX = event.clientX - dragState.startX
        const deltaY = event.clientY - dragState.startY
        if (!dragState.moved && Math.hypot(deltaX, deltaY) > 5) dragState.moved = true
        if (!dragState.moved) return
        offset.x = Math.max(-48, Math.min(48, dragState.baseX + deltaX))
        offset.y = Math.max(-24, Math.min(24, dragState.baseY + deltaY))
        node.dataset.dx = String(offset.x)
        node.dataset.dy = String(offset.y)
        node.style.transform = 'translate3d(' + offset.x + 'px,' + offset.y + 'px,0)'
      })
      const finishDrag = (event) => {
        if (!dragState || dragState.id !== event.pointerId) return
        dragState = null
        activeNode = node
        syncDemoInspector()
      }
      node.addEventListener('pointerup', finishDrag)
      node.addEventListener('pointercancel', finishDrag)
      node.addEventListener('click', () => {
        activeNode = node
        syncDemoInspector()
      })
    })

    modelSelect?.addEventListener('change', () => {
      if (!activeNode) return
      selectedModels.set(activeNode.dataset.nodeId, modelSelect.value)
      syncDemoInspector()
    })
    demoCanvas.querySelector('[data-demo-reset]')?.addEventListener('click', () => {
      demoNodes.forEach((node) => {
        node.dataset.dx = '0'
        node.dataset.dy = '0'
        node.style.transform = ''
      })
      activeNode = demoNodes[0] || null
      if (openNomiEl) openNomiEl.hidden = true
      syncDemoInspector()
    })
    demoCanvas.querySelector('[data-demo-generate]')?.addEventListener('click', () => {
      if (openNomiEl) openNomiEl.hidden = !openNomiEl.hidden
    })
    syncDemoInspector()
  }
` : ''
  return `(() => {
  const downloadUrls = ${JSON.stringify(downloadUrls)}
  const selectDownload = ${selectDownload.toString()}
  const resolveDownloadRequest = ${resolveDownloadRequest.toString()}
  const localeKey = 'nomi_locale'
  document.querySelectorAll('[data-locale-choice]').forEach((link) => {
    if (location.hash) {
      const destination = new URL(link.href, location.href)
      destination.hash = location.hash
      link.href = destination.pathname + destination.search + destination.hash
    }
    link.addEventListener('click', () => {
      try { localStorage.setItem(localeKey, link.dataset.localeChoice) } catch {}
    })
  })

  const menuToggle = document.querySelector('.menu-toggle')
  const navLinks = document.querySelector('#nav-links')
  const closeMenu = () => {
    navLinks?.classList.remove('open')
    menuToggle?.setAttribute('aria-expanded', 'false')
  }
  menuToggle?.addEventListener('click', () => {
    const open = navLinks?.classList.toggle('open') || false
    menuToggle.setAttribute('aria-expanded', String(open))
  })
  navLinks?.querySelectorAll('a').forEach((link) => link.addEventListener('click', closeMenu))
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && navLinks?.classList.contains('open')) {
      closeMenu()
      menuToggle?.focus()
    }
  })

  // 库页面的「复制」：复制按钮指向的那块提示词原文；剪贴板被拒时退回「选中它」，让人自己按复制。
  document.querySelectorAll('[data-copy]').forEach((button) => button.addEventListener('click', async () => {
    const source = document.getElementById(button.dataset.copy)
    if (!source) return
    try {
      await navigator.clipboard.writeText(source.innerText.trim())
      button.dataset.copied = 'true'
      setTimeout(() => { delete button.dataset.copied }, 1600)
    } catch {
      const range = document.createRange()
      range.selectNodeContents(source)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
    }
  }))

${homeOnly}  document.querySelectorAll('dialog').forEach((dialog) => {
    dialog.querySelector('.dialog-close')?.addEventListener('click', () => dialog.close())
    dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close() })
    dialog.addEventListener('close', () => {
      if (!document.querySelector('dialog[open]')) document.body.classList.remove('modal-open')
    })
  })

  const downloadDialog = document.querySelector('#download-dialog')
  const showDownloadOptions = () => {
    if (!downloadDialog || typeof downloadDialog.showModal !== 'function') return
    downloadDialog.showModal()
    document.body.classList.add('modal-open')
  }
  downloadDialog?.querySelectorAll('[data-direct-download]').forEach((link) => link.addEventListener('click', () => {
    downloadDialog.close()
  }))

  const resolvePlatformDownload = async () => {
    const platform = navigator.platform || ''
    const userAgent = navigator.userAgent || ''
    let architecture = ''
    if (navigator.userAgentData?.getHighEntropyValues) {
      try { architecture = (await navigator.userAgentData.getHighEntropyValues(['architecture'])).architecture || '' } catch {}
    }
    return resolveDownloadRequest({ search: location.search, platform, userAgent, architecture })
  }
  const applyPlatformDownload = (url) => {
    if (!url) return
    document.querySelectorAll('[data-download-nomi]').forEach((link) => {
      link.href = url
    })
  }
  document.querySelectorAll('[data-download-nomi]').forEach((link) => link.addEventListener('click', async (event) => {
    event.preventDefault()
    const request = await resolvePlatformDownload()
    if (request.url) location.href = request.url
    else showDownloadOptions()
  }))
  void resolvePlatformDownload().then((request) => {
    applyPlatformDownload(request.url)
    if (!request.autoDownload) return
    const cleanUrl = new URL(location.href)
    for (const key of ['download', 'source', 'platform', 'arch']) cleanUrl.searchParams.delete(key)
    history.replaceState(null, '', cleanUrl.pathname + cleanUrl.search + cleanUrl.hash)
    if (request.url) location.href = request.url
    else showDownloadOptions()
  })
})()`
}
