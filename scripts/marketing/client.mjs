import { EXPIRES_AT_SUFFIX } from './community-qr.mjs'
import { isHandheld, resolveDownloadRequest, selectDownload } from './downloads.mjs'

/**
 * 页面脚本。home 为真时带上首页独有的语言提示条、活演示、弹窗触发器与群码过期计时；
 * hasFilms 为真时带上首页与各功能/价格/技能/提示词页共用的短循环与「看整片」播放逻辑（全站只写这一份）。
 */
export function homepageClientJs(downloadUrls, { home = true, hasFilms = home } = {}) {
  const filmJs = hasFilms ? `  // 短循环与「看整片」：全站共用这一份（首页首屏 + 功能/价格/技能/提示词各单片）。
  // 封面一直在；手机（<760px）、减少动态或省流量只看封面；桌面滚进视口才加载并播无声循环，滚走暂停。
  // 画面外「看整片」链接不开脚本时直达 MP4；开了脚本点它或点画面，就地换成带播放条的有声整片。
  const filmFrames = Array.from(document.querySelectorAll('[data-film-frame]'))
  if (filmFrames.length) {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const allowLoops = !reduceMotion && !navigator.connection?.saveData && window.matchMedia('(min-width: 760px)').matches
    const toggleOf = (frame) => frame.parentElement.querySelector(':scope > [data-loop-toggle]')
    const scrollToFrame = (frame) => {
      const target = frame.closest('section, article') || frame
      target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' })
    }
    // 换看下一段，前一段收回封面，再点从头播。只暂停不够：没下完的片子占着下载通道，连开三段，第四段要等十几秒。
    const closeFilm = (frame, player) => {
      frame.dataset.filmSrc = player.getAttribute('src')
      frame.setAttribute('role', 'button')
      frame.setAttribute('tabindex', '0')
      frame.setAttribute('aria-label', player.getAttribute('aria-label'))
      player.removeAttribute('src')
      player.load()
      player.remove()
    }
    const openFilm = (frame, focusPlayer, { scroll = false } = {}) => {
      const src = frame?.dataset.filmSrc || frame?.querySelector('video.film-video')?.getAttribute('src')
      if (!frame || !src) return
      if (scroll) scrollToFrame(frame)
      for (const other of document.querySelectorAll('video.film-video')) {
        const its = other.closest('[data-film-frame]')
        if (its !== frame) closeFilm(its, other)
      }
      const existing = frame.querySelector('video.film-video')
      if (existing) {
        existing.play().catch(() => {})
        if (focusPlayer) existing.focus()
        return
      }
      const player = document.createElement('video')
      player.className = 'film-video'
      player.src = src
      player.controls = true
      player.playsInline = true
      player.preload = 'auto'
      const posterSrc = frame.querySelector('img')?.getAttribute('src')
      if (posterSrc) player.poster = posterSrc
      player.setAttribute('aria-label', frame.getAttribute('aria-label') || '')
      frame.querySelector('video[data-film-loop]')?.remove()
      toggleOf(frame)?.remove()
      delete frame.dataset.filmSrc
      frame.removeAttribute('role')
      frame.removeAttribute('tabindex')
      frame.removeAttribute('aria-label')
      frame.append(player)
      player.play().catch(() => {})
      if (focusPlayer) player.focus()
    }
    const resolveTarget = (trigger) => {
      const targetId = trigger.dataset.filmTarget
      return targetId ? document.getElementById(targetId) : filmFrames[0]
    }
    document.querySelectorAll('[data-watch-film]').forEach((trigger) => {
      trigger.addEventListener('click', (event) => {
        const frame = resolveTarget(trigger)
        if (!frame) return
        event.preventDefault()
        const rect = frame.getBoundingClientRect()
        const inView = rect.top >= 0 && rect.bottom <= window.innerHeight
        openFilm(frame, true, { scroll: !inView })
      })
    })
    for (const frame of filmFrames) {
      if (!frame.dataset.filmSrc) continue
      frame.addEventListener('click', () => {
        if (!frame.querySelector('video.film-video')) openFilm(frame, true)
      })
      frame.addEventListener('keydown', (event) => {
        if (event.target !== frame || frame.querySelector('video.film-video')) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          openFilm(frame, true)
        }
      })
    }
    for (const reel of document.querySelectorAll('[data-reel]')) {
      const current = () => {
        const index = Array.from(reel.querySelectorAll('input')).findIndex((input) => input.checked)
        return reel.querySelectorAll('[data-reel-slide]')[index]?.querySelector('[data-film-frame]')
      }
      reel.querySelector('[data-reel-sound]')?.addEventListener('click', () => openFilm(current(), true))
      reel.querySelector('[data-reel-pause]')?.addEventListener('click', () => {
        const video = current()?.querySelector('video')
        if (!video) return
        if (video.paused) { delete video.dataset.held; video.play().catch(() => {}) } else { video.dataset.held = '1'; video.pause() }
      })
    }
    const params = new URLSearchParams(window.location.search)
    const firstFrame = filmFrames[0]
    const wantFilm = firstFrame && firstFrame.dataset.filmSrc && (params.get('film') === '1' || window.location.hash === '#film')
    if (wantFilm) {
      requestAnimationFrame(() => scrollToFrame(firstFrame))
      openFilm(firstFrame, false)
    }
    if (allowLoops) {
      const loops = filmFrames.map((frame) => frame.querySelector('video[data-film-loop]')).filter(Boolean)
      const activateLoop = (loop) => {
        if (!loop.isConnected || loop.dataset.held) return
        if (loop.preload !== 'auto') {
          loop.preload = 'auto'
          const toggle = toggleOf(loop.parentElement)
          loop.addEventListener('playing', () => { loop.classList.add('playing'); toggle.hidden = false }, { once: true })
          // 人按了暂停就一直停着，滚走再回来也不自己播
          toggle.addEventListener('click', () => {
            const held = !loop.dataset.held
            if (held) { loop.dataset.held = '1'; loop.pause() } else { delete loop.dataset.held; loop.play().catch(() => {}) }
            toggle.classList.toggle('is-held', held)
            toggle.setAttribute('aria-label', held ? toggle.dataset.play : toggle.dataset.pause)
          })
        }
        loop.play().catch(() => {})
      }
      const startObserving = () => {
        if ('IntersectionObserver' in window) {
          const observer = new IntersectionObserver((entries) => {
            for (const entry of entries) {
              const loop = entry.target
              if (!loop.isConnected) { observer.unobserve(loop); continue }
              if (entry.isIntersecting) activateLoop(loop)
              else loop.pause()
            }
          }, { rootMargin: '120px 0px', threshold: 0.15 })
          loops.forEach((loop) => observer.observe(loop))
        } else {
          loops.forEach(activateLoop)
        }
      }
      if (document.readyState === 'complete') startObserving()
      else window.addEventListener('load', startObserving, { once: true })
    }
  }

` : ''
  const homeOnly = home ? `  // 语言提示条：存过选择就只看选择，没存过才看浏览器语言；从不自动跳转。
  const localeHint = document.querySelector('[data-locale-hint]')
  if (localeHint) {
    let savedLocale = null
    try { savedLocale = localStorage.getItem(localeKey) } catch {}
    const firstLanguage = String((navigator.languages && navigator.languages[0]) || navigator.language || '').toLowerCase()
    // 存过选择就只看选择（存的不是本页语言就提示，是本页语言就不提示）；没存过才看浏览器首选语言
    const preferred = savedLocale || firstLanguage.split('-')[0]
    const target = preferred === 'zh' ? 'zh-CN' : preferred
    const choice = Array.from(document.querySelectorAll('.nav-actions [data-locale-choice]')).find((a) => a.dataset.localeChoice === target)
    localeHint.hidden = !choice || savedLocale === localeHint.dataset.currentLocale
    if (choice && !target.startsWith(localeHint.dataset.hintPrefix)) {
      localeHint.lang = target
      const link = localeHint.querySelector('a')
      link.href = choice.href
      link.dataset.localeChoice = target
      link.textContent = target === 'ja' ? '日本語で見る →' : 'View in English →'
      localeHint.querySelector('button').setAttribute('aria-label', target === 'ja' ? '閉じる' : 'Close')
    }
    localeHint.querySelector('[data-locale-hint-close]')?.addEventListener('click', () => {
      try { localStorage.setItem(localeKey, localeHint.dataset.currentLocale) } catch {}
      localeHint.hidden = true
    })
  }

  // 活演示（03 段列表视图）：只在宽屏挂，省流量模式不挂。整页加载完、框滚进眼前才挂 iframe；准备好了再淡入盖住静图。
  // 滚出视口就让它暂停轨迹，回来再继续。演示里点「下载 Nomi」走页面自己的下载按钮。
  const wantLiveDemos = !navigator.connection?.saveData && window.matchMedia('(min-width: 760px)').matches && 'IntersectionObserver' in window
  const liveSlots = wantLiveDemos ? Array.from(document.querySelectorAll('[data-live-demo]')) : []
  if (liveSlots.length) {
    const frameOf = (slot) => slot.querySelector('iframe.live-demo')
    window.addEventListener('message', (event) => {
      if (event.origin !== location.origin || event.data?.type !== 'nomi-demo') return
      const slot = liveSlots.find((candidate) => frameOf(candidate)?.contentWindow === event.source)
      if (!slot) return
      if (event.data.event === 'ready') frameOf(slot).classList.add('ready')
      if (event.data.event === 'download') document.querySelector('[data-download-nomi]')?.click()
    })
    const liveObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const slot = entry.target
        const frame = frameOf(slot)
        if (entry.isIntersecting && !frame) {
          const iframe = document.createElement('iframe')
          iframe.className = 'live-demo'
          iframe.src = slot.dataset.liveDemo
          iframe.title = slot.dataset.liveDemoTitle || ''
          slot.append(iframe)
        } else {
          frame?.contentWindow?.postMessage({ type: 'nomi-demo', cmd: entry.isIntersecting ? 'resume' : 'pause' }, location.origin)
        }
      }
    }, { threshold: 0.35 })
    const watchLiveDemos = () => liveSlots.forEach((slot) => liveObserver.observe(slot))
    if (document.readyState === 'complete') watchLiveDemos()
    else window.addEventListener('load', watchLiveDemos, { once: true })
  }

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

` : ''
  return `(() => {
  // 来路标记：最先执行，赶在其它脚本和 defer 统计脚本读地址栏之前收进 sessionStorage 并立刻抹掉 ?from=。
  // 不放 Cookie、不写 localStorage、不打日志；sessionStorage 不可用或标记不合法时保持原始下载地址。
  const sourceKey = 'nomi_source'
  const sourcePattern = /^[A-Za-z0-9-]{1,40}$/
  const readSource = () => {
    try {
      const value = sessionStorage.getItem(sourceKey)
      return value && sourcePattern.test(value) ? value : null
    } catch { return null }
  }
  const writeSource = (value) => {
    try { sessionStorage.setItem(sourceKey, value) } catch {}
  }
  {
    const currentUrl = new URL(location.href)
    if (currentUrl.searchParams.has('from')) {
      const incoming = currentUrl.searchParams.get('from') || ''
      if (sourcePattern.test(incoming)) writeSource(incoming)
      currentUrl.searchParams.delete('from')
      try { history.replaceState(null, '', currentUrl.pathname + currentUrl.search + currentUrl.hash) } catch {}
    }
  }
  const downloadUrls = ${JSON.stringify(downloadUrls)}
  const baseDownloadUrls = new Set(Object.values(downloadUrls))
  const withSource = (url) => {
    if (!url || !baseDownloadUrls.has(url)) return url
    const tag = readSource()
    return tag ? url + '/' + tag : url
  }
  const selectDownload = ${selectDownload.toString()}
  const isHandheld = ${isHandheld.toString()}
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

  // 长目录在桌面端独立滚动时，随正文高亮当前小节并把它带回目录可视区（照 Stripe Docs / MDN 做法）；
  // 短目录与手机端（max-height: none）scrollHeight 不超出 clientHeight，不会触发目录滚动。
  const tocNavs = Array.from(document.querySelectorAll('nav.toc:not(.ref-toc)'))
  for (const toc of tocNavs) {
    const items = Array.from(toc.querySelectorAll('a[href^="#"]')).map((link) => {
      const raw = (link.getAttribute('href') || '').slice(1)
      let id = raw
      try { id = decodeURIComponent(raw) } catch {}
      const target = id ? document.getElementById(id) : null
      return target ? { link, target } : null
    }).filter(Boolean)
    if (!items.length) continue
    let activeIndex = -1
    let rafId = 0
    const syncToc = () => {
      rafId = 0
      const headerHeight = document.querySelector('.site-header')?.getBoundingClientRect().height || 64
      const cutoff = headerHeight + 64
      let current = 0
      for (let i = 0; i < items.length; i++) {
        if (items[i].target.getBoundingClientRect().top <= cutoff) current = i
      }
      if (scrollY + innerHeight >= document.documentElement.scrollHeight - 4) {
        for (let i = items.length - 1; i >= 0; i--) {
          if (items[i].target.getBoundingClientRect().top < innerHeight) { current = i; break }
        }
      }
      if (current === activeIndex) return
      activeIndex = current
      items.forEach(({ link }, index) => {
        const hit = index === current
        link.classList.toggle('is-active', hit)
        if (hit) link.setAttribute('aria-current', 'location')
        else link.removeAttribute('aria-current')
      })
      if (toc.scrollHeight > toc.clientHeight + 1) {
        const tocRect = toc.getBoundingClientRect()
        const linkRect = items[current].link.getBoundingClientRect()
        const pad = 24
        if (linkRect.top < tocRect.top + pad) {
          toc.scrollTop -= (tocRect.top + pad) - linkRect.top
        } else if (linkRect.bottom > tocRect.bottom - pad) {
          toc.scrollTop += linkRect.bottom - (tocRect.bottom - pad)
        }
      }
    }
    const schedule = () => {
      if (!rafId) rafId = requestAnimationFrame(syncToc)
    }
    addEventListener('scroll', schedule, { passive: true })
    addEventListener('hashchange', syncToc)
    syncToc()
  }

  // 「复制」：带着整条原文的按这份抄（data-copy-text），没带的抄它指向的那块字。
  // 剪贴板被拒时退回「选中它」，让人自己按复制；指向的是一个链接（卡片）就带人去那一页。
  document.querySelectorAll('[data-copy]').forEach((button) => button.addEventListener('click', async () => {
    const source = document.getElementById(button.dataset.copy)
    if (!source) return
    try {
      await navigator.clipboard.writeText(button.dataset.copyText ?? source.innerText.trim())
      button.dataset.copied = 'true'
      setTimeout(() => { delete button.dataset.copied }, 1600)
    } catch {
      if (source.matches('a[href]')) { location.href = source.href; return }
      const range = document.createRange()
      range.selectNodeContents(source)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
    }
  }))

${filmJs}${homeOnly}  document.querySelectorAll('dialog').forEach((dialog) => {
    dialog.querySelector('.dialog-close')?.addEventListener('click', () => dialog.close())
    dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close() })
    dialog.addEventListener('close', () => {
      if (!document.querySelector('dialog[open]')) document.body.classList.remove('modal-open')
    })
  })

  // 下载只走这一条路。两种安装包都没签名，第一次打开都会被系统拦一下，
  // 所以开下的同时一定把那台电脑的放行办法留在眼前（data-started=mac / windows）；认不出芯片时先让人选。
  const downloadDialog = document.querySelector('#download-dialog')
  const systemOf = (url) => (url === downloadUrls.windowsX64 || (typeof url === 'string' && url.startsWith(downloadUrls.windowsX64 + '/')) ? 'windows' : 'mac')
  const showDownloadDialog = (started) => {
    if (!downloadDialog || typeof downloadDialog.showModal !== 'function') return
    if (started) downloadDialog.setAttribute('data-started', started)
    else downloadDialog.removeAttribute('data-started')
    // 开下之后三个版本收起来，只留一行「换一个版本」；还在选版本时摊开。
    const versions = downloadDialog.querySelector('.download-switch')
    if (versions) versions.open = !started
    if (!downloadDialog.open) downloadDialog.showModal()
    document.body.classList.add('modal-open')
    // 焦点放标题上：默认会落在 × 上，看着像让人关掉。
    downloadDialog.querySelector('#download-title')?.focus()
  }
  // Mac 上两个 Mac 版排前面，Windows 放最后（改的是元素顺序，Tab 顺序跟着走）。
  const handheld = isHandheld({ platform: navigator.platform || '', userAgent: navigator.userAgent || '', touchPoints: navigator.maxTouchPoints || 0 })
  if (handheld) document.documentElement?.setAttribute?.('data-device', 'handheld')
  if (!handheld && /Mac/.test(navigator.platform || '')) {
    document.querySelectorAll('.download-options [data-direct-download][href="' + downloadUrls.windowsX64 + '"]').forEach((option) => option.parentElement?.append(option))
  }
  // 「发到电脑」：系统分享面板，没有就复制链接，再不行就让人长按下面那行网址。面板被人关掉不算失败。
  document.querySelectorAll('[data-send-url]').forEach((button) => button.addEventListener('click', async () => {
    const url = button.getAttribute('data-send-url')
    if (navigator.share) {
      try { await navigator.share({ title: 'Nomi', url }); return } catch (error) { if (error?.name === 'AbortError') return }
    }
    let outcome = 'copied'
    try { await navigator.clipboard.writeText(url) } catch { outcome = 'manual' }
    button.parentElement.setAttribute('data-sent', outcome)
  }))
  const startDownload = (url) => {
    if (!url) return showDownloadDialog()
    const tagged = withSource(url)
    showDownloadDialog(systemOf(tagged))
    location.href = tagged
  }
  downloadDialog?.addEventListener('close', () => downloadDialog.removeAttribute('data-started'))
  downloadDialog?.querySelectorAll('[data-direct-download]').forEach((link) => {
    const tagged = withSource(link.getAttribute('href'))
    if (tagged && tagged !== link.getAttribute('href')) {
      link.href = tagged
      link.setAttribute('href', tagged)
    }
    link.addEventListener('click', () => showDownloadDialog(systemOf(link.getAttribute('href'))))
  })

  const resolvePlatformDownload = async () => {
    const platform = navigator.platform || ''
    const userAgent = navigator.userAgent || ''
    let architecture = ''
    if (navigator.userAgentData?.getHighEntropyValues) {
      try { architecture = (await navigator.userAgentData.getHighEntropyValues(['architecture'])).architecture || '' } catch {}
    }
    return resolveDownloadRequest({ search: location.search, platform, userAgent, architecture, touchPoints: navigator.maxTouchPoints || 0 })
  }
  const applyPlatformDownload = (url) => {
    if (!url) return
    const tagged = withSource(url)
    document.querySelectorAll('[data-download-nomi]').forEach((link) => {
      link.href = tagged
    })
  }
  document.querySelectorAll('[data-download-nomi]').forEach((link) => link.addEventListener('click', async (event) => {
    event.preventDefault()
    startDownload((await resolvePlatformDownload()).url)
  }))
  void resolvePlatformDownload().then((request) => {
    applyPlatformDownload(request.url)
    // 认得出这台电脑：页面上那组安装包里它做大按钮。Mac 认不出芯片：三个照列，并说怎么看。
    if (request.url) {
      document.querySelectorAll('[data-best-first]').forEach((list) => {
        const best = list.querySelector('[data-direct-download][href="' + request.url + '"]')
        if (!best) return
        best.setAttribute('data-best', '')
        list.setAttribute('data-has-best', '')
        list.prepend(best)
      })
    } else if (!request.handheld && /Mac/.test(navigator.platform || '')) {
      document.documentElement?.setAttribute?.('data-chip', 'unknown')
    }
    if (!request.autoDownload) return
    const cleanUrl = new URL(location.href)
    for (const key of ['download', 'source', 'platform', 'arch']) cleanUrl.searchParams.delete(key)
    history.replaceState(null, '', cleanUrl.pathname + cleanUrl.search + cleanUrl.hash)
    startDownload(request.url)
  })
})()`
}
