// @vitest-environment jsdom
// 2026-12-27 主动作挪到最右：挪的是位置，打开就按回车，做的事不变。
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'

import ProjectSyncBadge from './ProjectSyncBadge'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const copy = 'a'.repeat(64)
it.each([
  { ids: [], expected: 'recheck' },
  { ids: [copy], expected: copy },
])('打开同步详情按回车，优先开留存副本，无副本才重新检查 ($expected)', async ({ ids, expected }) => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const pressed: string[] = []
  await act(async () => {
    root.render(
      <ProjectSyncBadge
        inspection={{
          status: ids.length ? 'external-change' : 'corrupt-manifest', syncConflictIds: ids, missingAssetCount: 0, manifestExists: true, backupExists: false,
          referencedAssetCount: 3, observedRevision: 1, contentHash: null,
        }}
        rootPath="/project"
        open
        onToggle={() => {}}
        onClose={() => {}}
        onRecheck={() => pressed.push('recheck')}
        onOpenFolder={() => pressed.push('open-folder')}
        onOpenConflict={async id => { pressed.push(id) }}
        recheckFailed={false}
      />,
    )
  })
  expect(document.querySelectorAll('[data-sync-popover] button')).toHaveLength(2 + ids.length)
  await act(async () => { (document.activeElement as HTMLElement).click() })
  expect(pressed).toEqual([expected])
  await act(async () => { root.unmount() })
  host.remove()
})
