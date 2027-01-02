// 点下载之后发生什么：跑页面里真正下发的那段脚本（homepageClientJs），配一份最小的假页面。
// 两条要同时成立：安装包确实开始下；开下时那台电脑「第一次打开」的放行办法看得见。
import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { homepageClientJs } from './client.mjs'
import { downloadUrls } from './downloads.mjs'

const flush = () => new Promise((resolve) => setImmediate(resolve))

function element(attributes = {}) {
  const listeners = {}
  return {
    attributes: { ...attributes },
    open: false,
    href: attributes.href,
    addEventListener(type, listener) { (listeners[type] ||= []).push(listener) },
    async emit(type) { for (const listener of listeners[type] ?? []) await listener({ preventDefault() {}, target: this }) },
    getAttribute(name) { return this.attributes[name] ?? null },
    setAttribute(name, value) { this.attributes[name] = value },
    removeAttribute(name) { delete this.attributes[name] },
    querySelector: () => null,
    querySelectorAll: () => [],
    showModal() { this.open = true },
    close() { this.open = false; void this.emit('close') },
  }
}

async function visit({ platform, userAgent, architecture, touchPoints = 0, search = '', hash = '', sessionStorage = undefined }) {
  const button = element({ href: '#download-options' })
  const options = Object.values(downloadUrls).map((href) => element({ href }))
  const dialog = element()
  dialog.querySelectorAll = (selector) => (selector === '[data-direct-download]' ? options : [])
  const list = { order: [...options], append(option) { this.order.splice(this.order.indexOf(option), 1); this.order.push(option) } }
  for (const option of options) option.parentElement = list
  const versions = element()
  versions.open = true
  const title = element()
  title.focus = () => { title.focused = true }
  dialog.querySelector = (selector) => {
    if (selector === '.download-switch') return versions
    if (selector === '#download-title') return title
    const href = selector.match(/\[href="([^"]+)"\]/)?.[1]
    return href ? options.find((option) => option.href === href) : null
  }
  const requested = []
  const replaced = []
  const location = {
    search,
    hash,
    set href(url) { requested.push(url) },
    get href() { return `https://nomiaqm.com/features${search}${hash}` },
  }
  const root = element()
  const document = {
    documentElement: root,
    body: { classList: { add() {}, remove() {} } },
    addEventListener() {},
    querySelector: (selector) => (selector === '#download-dialog' ? dialog : null),
    querySelectorAll: (selector) => (selector.startsWith('.download-options [data-direct-download]') ? [dialog.querySelector(selector)].filter(Boolean) : selector === '[data-download-nomi]' ? [button] : selector === 'dialog' ? [dialog] : []),
  }
  const navigator = {
    platform,
    userAgent,
    maxTouchPoints: touchPoints,
    ...(architecture && { userAgentData: { getHighEntropyValues: async () => ({ architecture }) } }),
  }
  const history = { replaceState(_state, _title, url) { replaced.push(url) } }
  vm.runInNewContext(homepageClientJs(downloadUrls, { home: false }), { document, navigator, location, history, URL, URLSearchParams, ...(sessionStorage ? { sessionStorage } : {}) })
  await flush()
  return { button, root, dialog, options, requested, replaced, versions, title, order: () => list.order.map((option) => option.href), stepsFor: () => (dialog.open ? dialog.attributes['data-started'] : undefined) }
}

const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0 Safari/537.36'
const mac = (architecture) => ({ platform: 'MacIntel', userAgent: MAC_UA, architecture })
const windows = { platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0', architecture: 'x86' }

for (const [name, identity, url] of [['苹果芯片 Chrome', mac('arm'), downloadUrls.macArm64], ['英特尔 Mac Chrome', mac('x86'), downloadUrls.macX64]]) {
  test(`${name}：点下载，安装包开下且三步看得见`, async () => {
    const page = await visit(identity)
    await page.button.emit('click')
    assert.deepEqual(page.requested, [url])
    assert.equal(page.stepsFor(), 'mac')
  })
  test(`${name}：打开 ?download=1，安装包开下且三步看得见`, async () => {
    const page = await visit({ ...identity, search: '?download=1' })
    assert.deepEqual(page.requested, [url])
    assert.equal(page.stepsFor(), 'mac')
  })
}

test('认不出芯片的 Mac（Safari）：先让人选；点 Mac 安装包后弹窗不关、三步留在眼前', async () => {
  const page = await visit(mac(''))
  await page.button.emit('click')
  assert.ok(page.dialog.open && !page.stepsFor(), '还没开下，先选版本')
  assert.deepEqual(page.requested, [])
  await page.options.find((option) => option.getAttribute('href') === downloadUrls.macArm64).emit('click')
  assert.equal(page.stepsFor(), 'mac')
})

test('弹窗里点 Windows 安装包：弹窗不关，换成 Windows 的放行办法', async () => {
  const page = await visit(mac(''))
  await page.button.emit('click')
  await page.options.find((option) => option.getAttribute('href') === downloadUrls.windowsX64).emit('click')
  assert.equal(page.stepsFor(), 'windows')
})

for (const search of ['', '?download=1']) {
  test(`Windows ${search || '点按钮'}：安装包开下，Windows 的放行办法看得见`, async () => {
    const page = await visit({ ...windows, search })
    if (!search) await page.button.emit('click')
    assert.deepEqual(page.requested, [downloadUrls.windowsX64])
    assert.equal(page.stepsFor(), 'windows')
  })
}

const phones = [
  ['iPhone', { platform: 'iPhone', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148', touchPoints: 5 }],
  ['安卓', { platform: 'Linux armv81', userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) Chrome/126.0 Mobile Safari/537.36', touchPoints: 5 }],
  ['自称 Mac 的 iPad', { platform: 'MacIntel', userAgent: MAC_UA, touchPoints: 5 }],
]
for (const [name, identity] of phones) {
  for (const search of ['', '?download=1', '?download=1&platform=mac&arch=arm64']) {
    test(`${name} ${search || '点下载'}：一个安装包都不开下`, async () => {
      const page = await visit({ ...identity, search })
      if (!search) await page.button.emit('click')
      assert.deepEqual(page.requested, [])
      assert.equal(page.root.attributes['data-device'], 'handheld')
      assert.equal(page.dialog.open, true)
      assert.equal(page.stepsFor(), undefined)
    })
  }
}

test('开下之后：三个版本收起来、焦点在标题；还在选版本时摊开', async () => {
  const started = await visit(mac('arm'))
  await started.button.emit('click')
  assert.equal(started.versions.open, false)
  assert.ok(started.title.focused)
  const choosing = await visit(mac(''))
  await choosing.button.emit('click')
  assert.equal(choosing.versions.open, true)
})

test('Mac 上两个 Mac 版排前面、Windows 放最后；Windows 上顺序不动', async () => {
  const { macArm64, macX64, windowsX64 } = downloadUrls
  assert.deepEqual((await visit(mac('arm'))).order(), [macArm64, macX64, windowsX64])
  assert.deepEqual((await visit(windows)).order(), Object.values(downloadUrls))
})

function memoryStorage() {
  const data = new Map()
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)) },
  }
}

test('带 ?from=<标记> 进页：写入 sessionStorage、清掉地址栏尾巴、下载按钮与弹窗链接均带标记', async () => {
  const storage = memoryStorage()
  const page = await visit({ ...mac('arm'), search: '?from=site-check', hash: '#top', sessionStorage: storage })
  assert.equal(storage.getItem('nomi_source'), 'site-check')
  assert.deepEqual(page.replaced, ['/features#top'])
  assert.equal(page.button.href, `${downloadUrls.macArm64}/site-check`)
  assert.deepEqual(page.order(), [
    `${downloadUrls.macArm64}/site-check`,
    `${downloadUrls.macX64}/site-check`,
    `${downloadUrls.windowsX64}/site-check`,
  ])
  await page.button.emit('click')
  assert.deepEqual(page.requested, [`${downloadUrls.macArm64}/site-check`])
  assert.equal(page.stepsFor(), 'mac')

  // Windows 带标记时也正确识别为 Windows 放行指引
  const winPage = await visit({ ...windows, sessionStorage: storage })
  await winPage.button.emit('click')
  assert.deepEqual(winPage.requested, [`${downloadUrls.windowsX64}/site-check`])
  assert.equal(winPage.stepsFor(), 'windows')
})

test('sessionStorage 不可用或标记非法时：不报错，地址栏仍清干净，下载地址保持原样', async () => {
  const brokenStorage = {
    getItem() { throw new Error('blocked') },
    setItem() { throw new Error('blocked') },
  }
  const blocked = await visit({ ...mac('arm'), search: '?from=site-check', sessionStorage: brokenStorage })
  assert.deepEqual(blocked.replaced, ['/features'])
  assert.equal(blocked.button.href, downloadUrls.macArm64)
  await blocked.button.emit('click')
  assert.deepEqual(blocked.requested, [downloadUrls.macArm64])

  const storage = memoryStorage()
  const invalid = await visit({ ...mac('arm'), search: '?from=%E4%B8%AD%E6%96%87', sessionStorage: storage })
  assert.equal(storage.getItem('nomi_source'), null)
  assert.deepEqual(invalid.replaced, ['/features'])
  assert.equal(invalid.button.href, downloadUrls.macArm64)
})
