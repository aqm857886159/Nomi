// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NomiPreviewHost } from '../../../../design/previewHost'
import type { AgentArtifactMeta } from '../../model/artifactMeta'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import ArtifactBody from './ArtifactBody'

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const makeNode = (id = 'art-1'): GenerationCanvasNode => ({
  id,
  kind: 'agent-artifact',
  title: 'Draft artifact',
  categoryId: 'shots',
  position: { x: 0, y: 0 },
  meta: {},
})

let host: HTMLElement
let root: Root

beforeAll(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})

beforeEach(() => {
  const mq = Object.assign(new EventTarget(), { matches: false })
  vi.stubGlobal('matchMedia', vi.fn(() => mq))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})

function renderArtifact(artifact: AgentArtifactMeta): void {
  act(() => {
    root.render(
      <NomiPreviewHost locale="en">
        <ArtifactBody node={makeNode()} artifact={artifact} width={320} height={240} />
      </NomiPreviewHost>,
    )
  })
}

describe('ArtifactBody 共享文本加载行为（markdown / table / text / html）', () => {
  it('切换地址时首帧即落回骨架屏、不闪旧内容，加载完显示新内容', async () => {
    const first = deferred<Response>()
    const second = deferred<Response>()
    const fetchMock = vi.fn((url: string) => (url.endsWith('/a.md') ? first.promise : second.promise))
    vi.stubGlobal('fetch', fetchMock)

    renderArtifact({ fileType: 'markdown', url: 'nomi-local://asset/p/a.md' })
    expect(host.querySelector('.mantine-Skeleton-root')).not.toBeNull()

    await act(async () => {
      first.resolve({ ok: true, text: async () => 'First markdown body' } as Response)
      await first.promise
    })
    expect(host.textContent).toContain('First markdown body')
    expect(host.querySelector('.mantine-Skeleton-root')).toBeNull()

    renderArtifact({ fileType: 'markdown', url: 'nomi-local://asset/p/b.md' })
    expect(host.querySelector('.mantine-Skeleton-root'), '切换地址时必须立即显示骨架屏').not.toBeNull()
    expect(host.textContent, '切换地址时不能残留旧内容').not.toContain('First markdown body')

    await act(async () => {
      second.resolve({ ok: true, text: async () => 'Second markdown body' } as Response)
      await second.promise
    })
    expect(host.textContent).toContain('Second markdown body')
  })

  it('表格与纯文本取不到时（非 2xx / 抛错）显示空态而非一直卡骨架', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/missing.html')) return { ok: false, status: 404, text: async () => 'not found' } as Response
      throw new Error('network failed')
    }))

    renderArtifact({ fileType: 'table', url: 'nomi-local://asset/p/missing.html' })
    await act(async () => { await Promise.resolve() })
    expect(host.querySelector('.mantine-Skeleton-root')).toBeNull()
    expect(host.textContent).toContain('—')

    renderArtifact({ fileType: 'text', url: 'nomi-local://asset/p/broken.txt' })
    await act(async () => { await Promise.resolve() })
    expect(host.querySelector('.mantine-Skeleton-root')).toBeNull()
    expect(host.querySelector('pre')?.textContent).toBe('')
  })

  it('卸载后旧请求才回包时不再写状态', async () => {
    const pending = deferred<Response>()
    vi.stubGlobal('fetch', vi.fn(() => pending.promise))
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    renderArtifact({ fileType: 'html', url: 'nomi-local://asset/p/slow.html' })
    expect(host.querySelector('.mantine-Skeleton-root')).not.toBeNull()

    act(() => root.unmount())
    await act(async () => {
      pending.resolve({ ok: true, text: async () => '<div>late</div>' } as Response)
      await pending.promise
    })
    expect(host.innerHTML).toBe('')
    expect(errorSpy).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })
})
