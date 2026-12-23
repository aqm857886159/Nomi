import { EventEmitter } from 'node:events'
import { shell, type BrowserWindow } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installWindowNavigation } from './windowNavigation'

vi.mock('electron', () => ({ shell: { openExternal: vi.fn() } }))

function windowAt(entryUrl: string, externalLinks: 'open' | 'deny', allowSubpaths?: boolean) {
  const setWindowOpenHandler = vi.fn<(handler: (details: { url: string }) => { action: string }) => void>()
  const webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler })
  const win = { webContents } as unknown as BrowserWindow
  installWindowNavigation(win, entryUrl, { externalLinks, allowSubpaths })
  return {
    navigate(url: string, event = 'will-navigate') {
      const preventDefault = vi.fn()
      webContents.emit(event, { url, preventDefault }, url)
      return preventDefault
    },
    popup: (url: string) => setWindowOpenHandler.mock.calls[0][0]({ url }),
  }
}

const external = 'https://evil.example/'

describe('BrowserWindow navigation', () => {
  beforeEach(() => vi.clearAllMocks())

  it('allows only the exact chrome menu data URL, even when origins or pathnames match', () => {
    const entry = 'data:text/html;charset=utf-8,%3Cbutton%3E'
    const { navigate } = windowAt(entry, 'open')
    expect(navigate(entry)).not.toHaveBeenCalled()
    expect(navigate(entry + '?changed')).toHaveBeenCalledOnce()
    expect(navigate('data:text/html,other')).toHaveBeenCalledOnce()
    expect(shell.openExternal).not.toHaveBeenCalled()
    expect(navigate(external)).toHaveBeenCalledOnce()
    expect(shell.openExternal).toHaveBeenCalledWith(external)
  })

  it('keeps the overlay on its renderer path and opens blocked web links externally', () => {
    const entry = 'http://127.0.0.1:5273/?nomiOverlay=browserAsset#/browser-asset-overlay'
    const { navigate } = windowAt(entry, 'open')
    expect(navigate(entry)).not.toHaveBeenCalled()
    expect(navigate('http://127.0.0.1:5273/#/other')).not.toHaveBeenCalled()
    expect(shell.openExternal).not.toHaveBeenCalled()
    expect(navigate('http://127.0.0.1:5273/other')).toHaveBeenCalledOnce()
    expect(navigate(external)).toHaveBeenCalledOnce()
    expect(shell.openExternal).toHaveBeenCalledTimes(2)
    expect(shell.openExternal).toHaveBeenLastCalledWith(external)
  })

  it.each(['will-navigate', 'will-redirect'])('requires explicit subpath access on %s', (event) => {
    const base = 'https://studio.example/app'
    const route = base + '/workflows'
    expect(windowAt(base, 'deny').navigate(route, event)).toHaveBeenCalledOnce()
    const { navigate } = windowAt(base, 'deny', true)
    expect(navigate(route, event)).not.toHaveBeenCalled()
    expect(navigate(base + '-evil', event)).toHaveBeenCalledOnce()
    expect(navigate(external + 'app/workflows', event)).toHaveBeenCalledOnce()
    expect(shell.openExternal).not.toHaveBeenCalled()
  })

  it.each(['http://127.0.0.1:8188', 'https://studio.example/comfy'])(
    'lets ComfyUI use routes under %s and silently blocks other origins and popups',
    (base) => {
      const { navigate, popup } = windowAt(base, 'deny', true)
      expect(navigate(base)).not.toHaveBeenCalled()
      expect(navigate(base + '/')).not.toHaveBeenCalled()
      expect(navigate(base + '/workflows/1?edit=true')).not.toHaveBeenCalled()
      expect(navigate(external)).toHaveBeenCalledOnce()
      expect(navigate('http://127.0.0.1:8189/')).toHaveBeenCalledOnce()
      expect(navigate('https://studio.example/comfy-other')).toHaveBeenCalledOnce()
      expect(popup(external)).toEqual({ action: 'deny' })
      expect(shell.openExternal).not.toHaveBeenCalled()
    },
  )

  it('matches the packaged entry by file pathname and keeps main window popup behavior', () => {
    const { navigate, popup } = windowAt('file:///app/index.html', 'open')
    expect(navigate('file:///app/index.html?project=1#/editor')).not.toHaveBeenCalled()
    expect(navigate('file://evil.example/app/index.html')).toHaveBeenCalledOnce()
    expect(navigate('file:///other/index.html')).toHaveBeenCalledOnce()
    expect(navigate('data:text/html,other')).toHaveBeenCalledOnce()
    expect(navigate('invalid')).toHaveBeenCalledOnce()
    expect(popup('file:///app/index.html')).toEqual({ action: 'deny' })
    expect(shell.openExternal).not.toHaveBeenCalled()
    expect(popup(external)).toEqual({ action: 'deny' })
    expect(shell.openExternal).toHaveBeenCalledWith(external)
  })
})
