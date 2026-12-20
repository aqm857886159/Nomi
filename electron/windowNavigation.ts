import { shell, type BrowserWindow } from 'electron'

type WindowNavigationOptions = { externalLinks: 'open' | 'deny' }

export function installWindowNavigation(
  win: BrowserWindow,
  entryUrl: string,
  { externalLinks }: WindowNavigationOptions,
): void {
  function handleExternalLink(url: string): void {
    if (externalLinks === 'open' && /^https?:\/\//i.test(url)) void shell.openExternal(url)
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    handleExternalLink(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (isAllowedNavigation(url, entryUrl, externalLinks)) return
    event.preventDefault()
    handleExternalLink(url)
  })
}

function isAllowedNavigation(url: string, entryUrl: string, mode: WindowNavigationOptions['externalLinks']): boolean {
  try {
    const actual = new URL(url)
    const expected = new URL(entryUrl)
    if (actual.protocol !== expected.protocol) return false
    // Chrome menu data URLs share an opaque origin. Even the query must match.
    if (actual.protocol === 'data:') return url === entryUrl
    if (actual.protocol === 'file:') return actual.host === expected.host && actual.pathname === expected.pathname
    if (actual.protocol !== 'http:' && actual.protocol !== 'https:') return false
    if (actual.origin !== expected.origin) return false
    if (actual.pathname === expected.pathname) return true
    // Only the hidden ComfyUI SPA can navigate below its configured base path.
    const base = expected.pathname.endsWith('/') ? expected.pathname : expected.pathname + '/'
    return mode === 'deny' && actual.pathname.startsWith(base)
  } catch {
    return false
  }
}
