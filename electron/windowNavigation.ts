import { shell, type BrowserWindow } from 'electron'

type WindowNavigationOptions = { externalLinks: 'open' | 'deny'; allowSubpaths?: boolean }

export function installWindowNavigation(
  win: BrowserWindow,
  entryUrl: string,
  { externalLinks, allowSubpaths }: WindowNavigationOptions,
): void {
  function handleExternalLink(url: string): void {
    if (externalLinks === 'open' && /^https?:\/\//i.test(url)) void shell.openExternal(url)
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    handleExternalLink(url)
    return { action: 'deny' }
  })
  function guard(details: Electron.Event<{ url: string }>): void {
    if (isAllowedNavigation(details.url, entryUrl, allowSubpaths)) return
    details.preventDefault()
    handleExternalLink(details.url)
  }
  win.webContents.on('will-navigate', guard)
  win.webContents.on('will-redirect', guard)
}

function isAllowedNavigation(url: string, entryUrl: string, allowSubpaths = false): boolean {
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
    return allowSubpaths && actual.pathname.startsWith(base)
  } catch {
    return false
  }
}
