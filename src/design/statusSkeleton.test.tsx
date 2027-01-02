// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NomiPreviewHost } from './previewHost'
import { NomiSkeleton } from './status'
import ArtifactBody from '../workbench/generationCanvas/nodes/artifact/ArtifactBody'
import { useArtifactNodeSlots } from '../workbench/generationCanvas/nodes/artifact/artifactNodeSlots'
import AssetPicker from '../workbench/assets/AssetPicker'
import { EmptyModelCatalogControl } from '../workbench/generationCanvas/nodes/InlineParameterBarParts'
import { BrowserAssetPopoverView } from '../ui/browser/popover/BrowserAssetPopoverView'
import type { GenerationCanvasNode } from '../workbench/generationCanvas/model/generationCanvasTypes'
import type { NomiBrowserAsset } from '../ui/browser/assets/browserAssetData'

vi.mock('../workbench/assets/useAssetPool', () => ({
  useAssetPool: () => ({ assets: [], loading: true }),
}))

const neverResolve = new Promise<never>(() => undefined)

vi.mock('../ui/chunkBoundary', () => ({
  lazyWithChunkBoundary: () =>
    React.lazy(() => neverResolve),
}))

let host: HTMLElement
let root: Root
let reducedMotionQuery: EventTarget & { matches: boolean; addEventListener: EventTarget['addEventListener']; removeEventListener: EventTarget['removeEventListener'] }

function setReducedMotion(matches: boolean): void {
  reducedMotionQuery.matches = matches
  act(() => {
    reducedMotionQuery.dispatchEvent(new Event('change'))
  })
}

beforeAll(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})

beforeEach(() => {
  reducedMotionQuery = Object.assign(new EventTarget(), { matches: false })
  vi.stubGlobal('matchMedia', vi.fn(() => reducedMotionQuery))
  vi.stubGlobal('fetch', vi.fn(() => neverResolve))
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

function renderInHost(element: React.ReactElement, colorScheme: 'light' | 'dark' = 'light'): void {
  act(() => {
    root.render(<NomiPreviewHost colorScheme={colorScheme}>{element}</NomiPreviewHost>)
  })
}

function assertMantineSkeletonReducedMotion(container: HTMLElement, expectedMinCount = 1): void {
  const skeletons = [...container.querySelectorAll<HTMLElement>('.mantine-Skeleton-root')]
  expect(skeletons.length, '必须用基于 Mantine Skeleton 的 NomiSkeleton').toBeGreaterThanOrEqual(expectedMinCount)
  expect(container.querySelector('.animate-pulse'), '不应再手写裸 animate-pulse').toBeNull()

  for (const el of skeletons) {
    expect(el.getAttribute('data-animate')).toBe('true')
  }

  setReducedMotion(true)
  for (const el of container.querySelectorAll<HTMLElement>('.mantine-Skeleton-root')) {
    expect(el.hasAttribute('data-animate'), '开启减弱动态效果后骨架屏不能闪烁').toBe(false)
  }

  setReducedMotion(false)
  for (const el of container.querySelectorAll<HTMLElement>('.mantine-Skeleton-root')) {
    expect(el.getAttribute('data-animate')).toBe('true')
  }
}

const artifactNode = (fileType: 'markdown' | 'table' | 'text' | 'html' | 'glb'): GenerationCanvasNode => ({
  id: `artifact-${fileType}`,
  kind: 'agent-artifact',
  title: 'Test Artifact',
  categoryId: 'shots',
  position: { x: 0, y: 0 },
  meta: { artifact: { fileType, url: `nomi-local://asset/p/${fileType}` } },
})

function ArtifactSlotsHarness({ node }: { node: GenerationCanvasNode }) {
  const slots = useArtifactNodeSlots(node, {
    reportFeedback: vi.fn(),
    selected: false,
    isMultiSelectActive: false,
    readOnly: false,
  })
  return <>{slots.body}</>
}

describe('NomiSkeleton (Mantine Skeleton) 与全部 8 处骨架屏减弱动态效果', () => {
  it('NomiSkeleton 浅色与深色都走 --nomi-ink-10，且 ::before 透明不盖卡片底色（改回 Mantine 默认色会红）', () => {
    for (const colorScheme of ['light', 'dark'] as const) {
      for (const element of [<NomiSkeleton key="single" />, <NomiSkeleton key="multi" lines={2} />]) {
        renderInHost(element, colorScheme)
        const skeletons = [...host.querySelectorAll<HTMLElement>('.mantine-Skeleton-root')]
        expect(skeletons.length, `colorScheme=${colorScheme}`).toBeGreaterThanOrEqual(1)
        for (const el of skeletons) {
          expect(el.getAttribute('data-visible'), `colorScheme=${colorScheme}`).toBe('true')
          const classes = el.className.split(/\s+/)
          expect(
            classes.some((cls) => /(?:^|:)after:bg-nomi-ink-10$/.test(cls)),
            `colorScheme=${colorScheme}: 骨架屏 ::after 必须走 --nomi-ink-10，不能落回 Mantine gray-3 / dark-4`,
          ).toBe(true)
          expect(
            classes.some((cls) => /(?:^|:)before:bg-transparent$/.test(cls)),
            `colorScheme=${colorScheme}: 骨架屏 ::before 必须透明，不能拿 --mantine-color-body 盖住卡片底色`,
          ).toBe(true)
        }
      }
    }
  })

  it('NomiSkeleton 单行与多行都走 Mantine Skeleton，且随 prefers-reduced-motion 开关停闪', () => {
    renderInHost(<NomiSkeleton />)
    assertMantineSkeletonReducedMotion(host, 1)

    renderInHost(<NomiSkeleton lines={3} />)
    assertMantineSkeletonReducedMotion(host, 3)
  })

  it.each(['markdown', 'table', 'text', 'html', 'glb'] as const)(
    'ArtifactBody (%s) 走 NomiSkeleton 且减弱动态效果不闪',
    (fileType) => {
      const node = artifactNode(fileType)
      renderInHost(
        <ArtifactBody
          node={node}
          artifact={{ fileType, url: `nomi-local://asset/p/${fileType}` }}
          width={320}
          height={240}
        />,
      )
      assertMantineSkeletonReducedMotion(host, 1)
    },
  )

  it('artifactNodeSlots 懒加载占位走 NomiSkeleton 且减弱动态效果不闪', () => {
    renderInHost(<ArtifactSlotsHarness node={artifactNode('markdown')} />)
    assertMantineSkeletonReducedMotion(host, 1)
  })

  it('AssetPicker 加载占位（5 格）走 NomiSkeleton 且减弱动态效果不闪', () => {
    renderInHost(<AssetPicker projectId="p1" onPick={vi.fn()} onUpload={vi.fn()} />)
    assertMantineSkeletonReducedMotion(host, 5)
  })

  it('InlineParameterBarParts 模型加载胶囊走 NomiSkeleton 且减弱动态效果不闪', () => {
    renderInHost(
      <EmptyModelCatalogControl
        status="loading"
        hideModel={false}
        wrap={false}
        options={[]}
        onModelPick={vi.fn()}
      />,
    )
    expect(host.querySelector('[data-model-chip-loading="true"]')).not.toBeNull()
    assertMantineSkeletonReducedMotion(host, 1)
  })

  it('BrowserAssetPopoverView 捕捞中条目是下载态，渲染 NomiLoadingMark(11px) 而非骨架屏', () => {
    const downloading: NomiBrowserAsset = {
      id: 'cap-1',
      title: 'Sample clip',
      type: 'image',
      source: 'my',
      status: 'loading',
    }

    renderInHost(
      <BrowserAssetPopoverView
        rootRef={React.createRef()}
        contained
        placement="absolute"
        surface="contained"
        popoverOpen
        setPopoverOpen={vi.fn()}
        windowRect={{ left: 0, top: 0, width: 360, height: 480 }}
        hostOrigin={null}
        isWindowInteracting={false}
        dockMode={null}
        handleWindowDragEnter={vi.fn()}
        handleWindowDragOver={vi.fn()}
        handleWindowDragLeave={vi.fn()}
        handleWindowDrop={vi.fn()}
        splitDocked={false}
        edgeDocked={false}
        dropActive={false}
        handleHeaderPointerDown={vi.fn()}
        compactToolbar={false}
        promptExtractionSettingsOpen={false}
        setPromptExtractionSettingsOpen={vi.fn()}
        canDock={false}
        activeBounds={null}
        toggleDockMode={vi.fn()}
        query=""
        setQuery={vi.fn()}
        listMode={false}
        setViewMode={vi.fn()}
        sortAscending={false}
        setSortAscending={vi.fn()}
        filterButtonRef={React.createRef()}
        filtersOpen={false}
        filterActive={false}
        setFiltersOpen={vi.fn()}
        activeTab="all"
        filterCounts={new Map()}
        filterPopoverRef={{ current: null }}
        selectFilterTab={vi.fn()}
        showAllFilters={vi.fn()}
        gridRef={React.createRef()}
        handleGridPointerDown={vi.fn()}
        handleGridPointerMove={vi.fn()}
        handleGridPointerUp={vi.fn()}
        filteredAssets={[]}
        emptyStateCopy={{ title: 'Empty', description: 'No assets' }}
        selectedIds={new Set()}
        setAssetNode={vi.fn()}
        selectAsset={vi.fn()}
        openAssetContextMenu={vi.fn()}
        handleTileDragStart={vi.fn()}
        gridCompact={false}
        viewMode="grid"
        marquee={null}
        promptExtractionSettings={{
          template: '',
          defaultTemplate: '',
          customized: false,
          loading: false,
          saving: false,
          error: '',
        } as unknown as React.ComponentProps<typeof BrowserAssetPopoverView>['promptExtractionSettings']}
        promptExtractionSettingsProjectAvailable={false}
        savePromptExtractionSettings={vi.fn()}
        activeResizeEdges={[]}
        startResize={vi.fn()}
        assetContextMenu={null}
        assetContextMenuRef={React.createRef()}
        canImportSelectedAssetsToCanvas={false}
        importSelectedAssetsToCanvas={vi.fn()}
        deleteSelectedAssets={vi.fn()}
        showCanvasImportAction={false}
        canvasImportedFeedback={false}
        canvasImportSelectedCount={0}
        actionFeedback=""
        captureTransients={[downloading]}
      />,
    )
    const mark = host.querySelector<HTMLElement>('.nomi-loading-mark')
    expect(mark, '捕捞进行中行必须使用 NomiLoadingMark').not.toBeNull()
    expect(mark?.style.width).toBe('11px')
    expect(mark?.style.height).toBe('11px')
    expect(host.querySelector('.mantine-Skeleton-root'), '下载态不应渲染骨架屏').toBeNull()
    expect(host.querySelector('.animate-pulse'), '不应残留裸 animate-pulse').toBeNull()
  })
})
