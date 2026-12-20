import type { createTour } from './tour'

// Installed once, in the dedicated demo frame, before importing any renderer stores.
function volatileStorage(): Storage {
  const entries = new Map<string, string>()
  return {
    get length() { return entries.size },
    key: index => Array.from(entries.keys())[index] ?? null,
    getItem: key => entries.get(String(key)) ?? null,
    setItem: (key, value) => { entries.set(String(key), String(value)) },
    removeItem: key => { entries.delete(String(key)) },
    clear: () => entries.clear(),
  }
}

export function isolateFrame(host: Window & typeof globalThis) {
  if ('nomiDesktop' in host) throw new Error('Demo requires a fresh browser frame')
  for (const name of ['localStorage', 'sessionStorage']) {
    Object.defineProperty(host, name, { value: volatileStorage() })
  }

  // CSP also covers subresources, workers and redirects. The demo only needs local reads.
  const read = (method: string, input: string | URL) => {
    const url = new URL(input, host.location.href)
    if (!/^(GET|HEAD)$/i.test(method) || url.origin !== host.location.origin ||
        !['https:', 'http:', 'blob:'].includes(url.protocol)) {
      throw new TypeError('Demo permits same-origin reads only')
    }
    return url.href
  }
  const fetch = host.fetch.bind(host)
  host.fetch = async (input, init) => {
    const request = new host.Request(input, init)
    read(request.method, request.url)
    return fetch(request, { redirect: 'error', credentials: 'omit' })
  }
  const xhr = host.XMLHttpRequest.prototype
  const open = xhr.open
  xhr.open = function (this: XMLHttpRequest, method: string, url: string | URL, async = true, user?: string | null, password?: string | null) {
    open.call(this, method, read(method, url), async, user, password)
  }
  host.navigator.sendBeacon = () => false
  host.WebSocket = new Proxy(host.WebSocket, {
    construct() { throw new TypeError('Sockets are disabled in the demo') },
  })
  host.open = () => null
}

export function canMount(width: number, mobile: boolean) {
  return width >= 1280 && !mobile
}

export function connectControls(host: Window, tour: ReturnType<typeof createTour>) {
  host.addEventListener('message', ({ origin, source, data }) => {
    if (origin !== host.location.origin || source !== host.parent || data?.type !== 'nomi-try') return
    if (data.command === 'go') tour.go(data.step)
    if (data.command === 'next') tour.next()
    if (data.command === 'send') tour.send()
  })
}
