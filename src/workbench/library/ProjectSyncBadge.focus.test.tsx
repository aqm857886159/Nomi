// @vitest-environment jsdom
// 2026-12-27 主动作挪到最右：挪的是位置，打开就按回车，做的事不变。
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'

import ProjectSyncBadge from './ProjectSyncBadge'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

it('打开同步详情，键盘停在最右的「重新检查」，不停在它左边的「打开目录」', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const pressed: string[] = []
  await act(async () => {
    root.render(
      <ProjectSyncBadge
        inspection={{
          status: 'corrupt-manifest', missingAssetCount: 0, manifestExists: true, backupExists: false,
          referencedAssetCount: 3, observedRevision: 1, lastWriterId: null, contentHash: null,
        }}
        rootPath="/project"
        open
        onToggle={() => {}}
        onClose={() => {}}
        onRecheck={() => pressed.push('recheck')}
        onOpenFolder={() => pressed.push('open-folder')}
        recheckFailed={false}
      />,
    )
  })
  expect(document.querySelectorAll('[data-sync-popover] button')).toHaveLength(2)
  await act(async () => { (document.activeElement as HTMLElement).click() })
  expect(pressed).toEqual(['recheck'])
  await act(async () => { root.unmount() })
})
