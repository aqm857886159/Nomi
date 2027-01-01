// @vitest-environment jsdom
// 目标：拆到一半停下的表，再点一次之前他看得见还剩几镜、多少钱；点下去带回的就是看到的那一份。
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { tagNomiError } from '../../../../../electron/shared/nomiErrorCodes'
import type { DeconstructionQuote } from '../../../../../electron/shared/contracts/spendQuote'
import { resetCatalogStoreForTests } from '../../../../config/modelCatalogCache'
import { seedShotTableCatalog } from './shotTableCatalog.testkit'
import { ShotTableComposer } from './ShotTableComposer'
import { createDeconstructionShotTable } from './shotTableFacts'

const bridge = vi.hoisted(() => ({
  quote: vi.fn<() => Promise<DeconstructionQuote>>(),
  start: vi.fn(async (..._args: unknown[]) => undefined),
}))
vi.mock('./factBridge', () => ({ quoteRemainingShots: bridge.quote, deconstructToShotTable: bridge.start, cancelDeconstruction: () => {} }))
vi.mock('../../../project/projectCanvasReadSurface', async (original) => ({
  ...await original<object>(),
  withProjectAction: (run: (project: unknown) => unknown) => run({ signal: new AbortController().signal }),
}))
vi.mock('../composerAnchor', () => ({ ComposerAnchor: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }))

let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  resetCatalogStoreForTests()
  seedShotTableCatalog(true)
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  resetCatalogStoreForTests()
  document.body.innerHTML = ''
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

// 第二行就是「涨价了要重问，接着点时又断网」：停下的原因换了，要先看到价这件事不能跟着丢。
it.each([
  ['停在涨价上', { status: 'failed' as const, errorMessage: tagNomiError('price-changed', 'price') }],
  ['涨价之后又断网', { status: 'failed' as const, errorMessage: 'ECONNRESET' }],
  ['关过软件', { status: 'interrupted' as const }],
])('%s：按钮写明剩几镜，点下去带回看到的报价', async (_why, source) => {
  bridge.quote.mockResolvedValue({ quoteId: 'seen', shotCount: 3, uncertainShots: 0, uncertainTranscription: false, totals: { subtotals: [], unknownCount: 1, includesLowerBound: false, itemCount: 3 } })
  const base = createDeconstructionShotTable('video-1', '参考片')
  await act(async () => root.render(<MantineProvider>
    <ShotTableComposer nodeId="t" table={{ ...base, source: { ...base.source, ...source } }} visualSize={{ width: 920, height: 372 }}
      sourceAvailable hasRows={false} selectedRowIds={[]} onError={() => {}} />
  </MantineProvider>))
  const button = document.querySelector<HTMLButtonElement>('[data-testid="shot-table-restart-deconstruction"]')!
  expect(button.textContent).toMatch(/3.*·/)
  await act(async () => button.click())
  expect(bridge.start.mock.calls.map((args) => args[3])).toEqual(['seen'])
})
