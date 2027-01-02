import { afterEach, describe, expect, it, vi } from 'vitest'
import { announceSettled, settledSnapshot } from './projectCopyNotice'
import { syncCopyProjectId } from './workspaceConflictCopies'

describe('打开冲突副本', () => {
  afterEach(() => { announceSettled(null); vi.unstubAllGlobals() })

  it('和另存一份走同一行：说存成了哪个、盘里放不下几个', async () => {
    vi.stubGlobal('window', { nomiDesktop: { workspace: { syncOpenConflict: async () => ({ id: 'copy', name: '片子 (2)', omitted: 3 }) } } })
    await expect(syncCopyProjectId('source', 'a'.repeat(64))).resolves.toBe('copy')
    expect(settledSnapshot()).toEqual({ key: 'studio.saveCopied', name: '片子 (2)', omitted: 3 })
  })
})
