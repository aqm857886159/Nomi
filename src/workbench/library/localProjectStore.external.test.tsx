// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { SWRConfig } from 'swr'
import { expect, it, vi } from 'vitest'
import { useLocalProjects } from './localProjectStore'

type Rows = { id: string; name: string }[]
function makeDesktop() {
  let notify: (() => void) | undefined
  const dispose = vi.fn(() => { notify = undefined })
  return {
    list: vi.fn<() => Promise<Rows>>(),
    onChanged: vi.fn((listener: () => void) => { notify = listener; return dispose }),
    changed: () => notify?.(),
    dispose,
  }
}

function Library() {
  const { projects, projectsError } = useLocalProjects()
  return <span>{projectsError ? 'read failed' : projects.map(item => item.name).join(',') || 'empty'}</span>
}

it('refreshes two mounted library readers once per change without a focus event or a stale response winning', async () => {
  const desktop = makeDesktop()
  const onError = vi.fn()
  vi.stubGlobal('nomiDesktop', { projects: { listAsync: desktop.list, onChanged: desktop.onChanged } })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  const root = createRoot(host)
  const change = async () => { await act(async () => { desktop.changed() }) }
  const record = (name: string): Rows => [{ id: 'stable', name }]
  desktop.list.mockResolvedValueOnce([])
  try {
    await act(async () => {
      root.render(<SWRConfig value={{ provider: () => new Map(), onError, shouldRetryOnError: false }}>
        <Library /><Library />
      </SWRConfig>)
    })
    expect(desktop.onChanged).toHaveBeenCalledOnce()
    expect(desktop.onChanged.mock.invocationCallOrder[0]).toBeLessThan(desktop.list.mock.invocationCallOrder[0]!)
    expect(host.textContent).toBe('emptyempty')
    desktop.list.mockResolvedValueOnce(record('first'))
    await change()
    expect(host.textContent).toBe('firstfirst')
    desktop.list.mockResolvedValueOnce(record('renamed'))
    await change()
    expect(host.textContent).toBe('renamedrenamed')
    let finish!: (items: Rows) => void
    desktop.list.mockImplementationOnce(() => new Promise<Rows>(resolve => { finish = resolve }))
    await change()
    desktop.list.mockResolvedValueOnce([])
    await change()
    await act(async () => { finish(record('obsolete')) })
    expect(host.textContent).toBe('emptyempty')
    desktop.list.mockRejectedValueOnce(new Error('EIO'))
    await change()
    expect(host.textContent).toBe('read failedread failed')
    expect(onError).toHaveBeenCalledTimes(1)
    desktop.list.mockResolvedValueOnce(record('back'))
    await change()
    expect(host.textContent).toBe('backback')
    expect(desktop.list).toHaveBeenCalledTimes(7)

    // A fails only after B has already refreshed both readers. The obsolete
    // rejection must not surface as a new error or reach SWR’s error callback.
    let rejectOld!: (reason: Error) => void
    desktop.list.mockImplementationOnce(() => new Promise<Rows>((_, reject) => { rejectOld = reject }))
    await change()
    desktop.list.mockResolvedValueOnce(record('newest'))
    await change()
    expect(host.textContent).toBe('newestnewest')
    await act(async () => { rejectOld(new Error('old EIO')) })
    expect(host.textContent).toBe('newestnewest')
    expect(onError).toHaveBeenCalledTimes(1)
    expect(desktop.list).toHaveBeenCalledTimes(9)
  } finally {
    await act(async () => { root.unmount() })
    vi.unstubAllGlobals()
  }
  expect(desktop.dispose).toHaveBeenCalledOnce()
})
