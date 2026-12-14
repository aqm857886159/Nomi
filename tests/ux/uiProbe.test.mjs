// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { loadingHitSubtree, observeLoadingMutations, PROBE_SRC } from './uiProbe.mjs'

const noLoading = { sawSkeleton: false, sawSpinner: false, sawProgress: false }

afterEach(() => {
  window.__nomiProbe?.readLatency()
  delete window.__nomiProbe
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

// Feed the same DOM changes to the exported helper and the driver's injected observer.
async function expectLoading(mutate, expected) {
  // jsdom has no canvas backend. Only the unrelated contrast probe uses this context.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  window.eval(PROBE_SRC)
  const direct = { ...noLoading }
  const observer = new MutationObserver(muts => observeLoadingMutations(muts, direct))
  observer.observe(document.body, { subtree: true, childList: true, attributes: true })
  try {
    window.__nomiProbe.startLatency()
    mutate()
    await Promise.resolve()
    const latency = window.__nomiProbe.readLatency()
    expect(latency.mutations).toBeGreaterThan(0)
    expect(latency).toMatchObject(expected)
    expect(direct).toEqual(expected)
  } finally {
    observer.disconnect()
  }
}

it('detects a progressbar inside a newly inserted wrapper', async () => {
  const wrapper = document.createElement('div')
  wrapper.innerHTML = '<div role="progressbar"></div>'
  await expectLoading(() => document.body.append(wrapper), { ...noLoading, sawProgress: true })
})

it('detects a skeleton and a spinning SVG deep inside an inserted wrapper', async () => {
  const wrapper = document.createElement('div')
  wrapper.innerHTML = '<div><div><div class="animate-pulse"></div><div><svg class="animate-spin"></svg></div></div></div>'
  await expectLoading(() => document.body.append(wrapper), { ...noLoading, sawSkeleton: true, sawSpinner: true })
})

it('ignores an existing progressbar when a sibling is inserted', async () => {
  const parent = document.body.appendChild(document.createElement('div'))
  parent.innerHTML = '<div role="progressbar"></div>'
  await expectLoading(() => parent.append(document.createElement('span')), noLoading)
})

it('detects a role change on the mutation target itself', async () => {
  const target = document.body.appendChild(document.createElement('div'))
  await expectLoading(() => target.setAttribute('role', 'progressbar'), { ...noLoading, sawProgress: true })
})

it('detects a class change on the mutation target itself', async () => {
  const target = document.body.appendChild(document.createElement('div'))
  await expectLoading(() => { target.className = 'animate-spin' }, { ...noLoading, sawSpinner: true })
})

it('records ordinary project edits without reporting loading feedback', async () => {
  await expectLoading(() => {
    const card = document.body.appendChild(document.createElement('article'))
    card.className = 'project-card'
    card.innerHTML = '<h2>Project</h2><button>Open</button>'
  }, noLoading)
})

it('stops before visiting further descendants or siblings once all three signals are present', () => {
  const fragment = document.createDocumentFragment()
  const first = fragment.appendChild(document.createElement('div'))
  first.className = 'skeleton spinner'
  first.setAttribute('role', 'progressbar')
  const child = first.appendChild(document.createElement('span'))
  const sibling = fragment.appendChild(document.createElement('div'))
  const readChild = vi.spyOn(child, 'getAttribute')
  const readSibling = vi.spyOn(sibling, 'getAttribute')
  const rec = { ...noLoading }
  loadingHitSubtree(fragment, rec)
  expect(rec).toEqual({ sawSkeleton: true, sawSpinner: true, sawProgress: true })
  expect(readChild).not.toHaveBeenCalled()
  expect(readSibling).not.toHaveBeenCalled()
})
