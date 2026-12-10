import { afterEach, describe, expect, it, vi } from 'vitest'
import { withGenerationEtaStats } from './spendConfirm'

describe('withGenerationEtaStats cache safety', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('does not cache [] when bridge is missing or reply omits stats, then caches once stats arrive', async () => {
    const baseContext = { projectId: 'proj-eta-cache-1', vendorKey: 'relay', modelKey: 'seedance-2' }

    vi.stubGlobal('window', {})
    const absent = await withGenerationEtaStats(baseContext)
    expect(absent.etaStats).toEqual([])

    const probe = vi.fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({
        stats: [{ key: 'relay|seedance-2|video', vendorKey: 'relay', modelKey: 'seedance-2', kind: 'video', sampleCount: 3, p50Seconds: 20, p90Seconds: 45 }],
      })
    vi.stubGlobal('window', { nomiDesktop: { events: { generationEtaStats: probe } } })

    const missingStats = await withGenerationEtaStats(baseContext)
    expect(missingStats.etaStats).toEqual([])
    expect(probe).toHaveBeenCalledTimes(1)

    const populated = await withGenerationEtaStats(baseContext)
    expect(populated.etaStats).toHaveLength(1)
    expect(probe).toHaveBeenCalledTimes(2)

    const cached = await withGenerationEtaStats(baseContext)
    expect(cached.etaStats).toHaveLength(1)
    expect(probe).toHaveBeenCalledTimes(2)
  })
})
