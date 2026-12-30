// @vitest-environment jsdom
// 目标：拆解坏了的那几小时里，创作者看得见「暂时停用」、点不出新的拆解；正在拆的那次照样取消得了；修好不用重开软件。
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { resetCatalogStoreForTests } from '../../../../config/modelCatalogCache'
import { seedShotTableCatalog } from './shotTableCatalog.testkit'
import i18n from '../../../../i18n'
import { SHOT_TABLE_ROW_METRICS } from './shotTableRowMetrics'
import { ShotTableComposer } from './ShotTableComposer'
import { ShotTableGrid } from './ShotTableGrid'
import { createDeconstructionShotTable } from './shotTableFacts'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
vi.mock('../composerAnchor', () => ({ ComposerAnchor: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }))

let paused: string[] = []
let announce = () => {}
let root: ReturnType<typeof createRoot>
const retried = vi.fn()
const sentence = () => i18n.t('common.featurePaused')
const button = (id: string) => document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)
const retry = () => [...document.querySelectorAll('button')].find((item) => item.textContent === i18n.t('shotTable.retry'))!

async function show(source: Record<string, unknown>): Promise<void> {
  const base = createDeconstructionShotTable('video-1', '参考片')
  const table = { ...base, source: { ...base.source, ...source } }
  const row = { id: 'r1', index: 1, visionFailed: true, failureReason: '超时', cells: {} }
  await act(async () => root.render(
    <MantineProvider>
      <ShotTableComposer nodeId="t" table={table} visualSize={{ width: 920, height: 372 }} sourceAvailable hasRows={false} selectedRowIds={[]} onError={() => {}} />
      <ShotTableGrid rows={[row as never]} compact={false} rowMetrics={SHOT_TABLE_ROW_METRICS.standard} selectedIds={[]} factColumns={[]} onRetry={retried} />
    </MantineProvider>))
}
const pause = (names: string[]) => act(async () => { paused = names; announce() })

beforeEach(() => {
  paused = []
  resetCatalogStoreForTests()
  seedShotTableCatalog(true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  Object.assign(window, { nomiDesktop: { pausedFeatures: { snapshot: async () => paused, onChanged: (callback: () => void) => { announce = callback; return () => {} } } } })
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  resetCatalogStoreForTests()
  document.body.innerHTML = ''
  Reflect.deleteProperty(window, 'nomiDesktop')
  vi.unstubAllGlobals()
})

it('停用：拆解、改用云端、单镜重试都还在、灰着，原地说那一句；放回来又都能点', async () => {
  await show({ status: 'failed', failureKind: 'local-speech', errorMessage: 'x' })
  const all = () => [button('shot-table-restart-deconstruction')!, button('shot-table-retry-cloud')!, retry()]
  expect(all().map((item) => item.disabled)).toEqual([false, false, false])
  expect(document.body.textContent).not.toContain(sentence())

  await pause(['deconstruct'])
  expect(all().map((item) => item.disabled)).toEqual([true, true, true])
  expect(button('shot-table-paused')!.textContent).toBe(sentence())
  retry().click()
  expect(retried).not.toHaveBeenCalled()

  await pause(['jianying'])
  expect(all().map((item) => item.disabled)).toEqual([false, false, false])
  expect(document.body.textContent).not.toContain(sentence())
  retry().click()
  expect(retried).toHaveBeenCalledWith('r1')
})

it('正在拆的时候停用：「取消拆解」照样能点', async () => {
  await show({ status: 'running' })
  await pause(['deconstruct'])
  expect(button('shot-table-cancel-deconstruction')!.disabled).toBe(false)
})
