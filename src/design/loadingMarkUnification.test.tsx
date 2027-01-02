// @vitest-environment jsdom
import fs from 'node:fs'
import path from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { NomiPreviewHost } from './previewHost'
import { ToolStatusIcon } from '../workbench/ai/v4/AgentPanelV4Icons'
import { StoryboardWritingProgress } from '../workbench/creation/storyboard/StoryboardWritingPreview'
import { BrowserAssetTile } from '../ui/browser/popover/BrowserAssetPopoverParts'
import { GeneratingOverlay } from '../workbench/generationCanvas/nodes/render/CardCommon'
import type { NomiBrowserAsset } from '../ui/browser/assets/browserAssetData'

const UNIFIED_SPINNER_FILES = [
  'src/ui/browser/popover/BrowserAssetPopoverParts.tsx',
  'src/workbench/ai/pointer/GenerationReceiptPointers.tsx',
  'src/workbench/ai/pointer/NodePointer.tsx',
  'src/workbench/ai/v4/AgentPanelV4Icons.tsx',
  'src/workbench/ai/v4/AgentPanelV4SpendBar.tsx',
  'src/workbench/assets/AssetPreviewDialog.tsx',
  'src/workbench/creation/storyboard/StoryboardWritingPreview.tsx',
  'src/workbench/generationCanvas/nodes/director/panels/dialogs/ActionSelectModal.tsx',
  'src/workbench/generationCanvas/nodes/director/panels/topbar/ProduceButton.tsx',
  'src/workbench/generationCanvas/nodes/render/CardCommon.tsx',
  'src/workbench/generationCanvas/nodes/versionCards/NodeVersionCards.tsx',
] as const

describe('全软件加载转圈收口到 NomiLoadingMark（第一批 11 个文件）', () => {
  it('11 个文件不再出现 IconLoader2、StatusSpinner 或手写 animate-spin，统一引入 NomiLoadingMark', () => {
    for (const rel of UNIFIED_SPINNER_FILES) {
      const source = fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
      expect(source, `${rel} 不应再使用 IconLoader2`).not.toContain('IconLoader2')
      expect(source, `${rel} 不应再使用 StatusSpinner`).not.toContain('StatusSpinner')
      expect(source, `${rel} 不应再手写 animate-spin`).not.toContain('animate-spin')
      expect(source, `${rel} 应改用 NomiLoadingMark`).toContain('NomiLoadingMark')
    }
  })

  it('ToolStatusIcon 运行中渲染 NomiLoadingMark（带 motion-reduce:animate-none）', () => {
    const html = renderToStaticMarkup(
      <NomiPreviewHost>
        <ToolStatusIcon status="input-streaming" />
      </NomiPreviewHost>,
    )
    expect(html).toContain('nomi-loading-mark')
    expect(html).toContain('motion-reduce:animate-none')
  })

  it('StoryboardWritingProgress 渲染 NomiLoadingMark', () => {
    const html = renderToStaticMarkup(
      <NomiPreviewHost>
        <StoryboardWritingProgress writing={{ shots: [{ index: 1, title: 'S1' } as never], cards: [] }} />
      </NomiPreviewHost>,
    )
    expect(html).toContain('nomi-loading-mark')
  })

  it('BrowserAssetTile 列表与网格加载态都渲染 NomiLoadingMark', () => {
    const asset = {
      id: 'a1',
      title: 'Clip',
      type: 'image',
      status: 'loading',
      url: 'https://example.com/a.png',
    } as NomiBrowserAsset
    for (const viewMode of ['list', 'grid'] as const) {
      const html = renderToStaticMarkup(
        <NomiPreviewHost>
          <BrowserAssetTile
            asset={asset}
            selected={false}
            compact={false}
            viewMode={viewMode}
            setNodeRef={() => undefined}
            onClick={() => undefined}
            onContextMenu={() => undefined}
            onDragStart={() => undefined}
          />
        </NomiPreviewHost>,
      )
      expect(html, `viewMode=${viewMode}`).toContain('nomi-loading-mark')
    }
  })

  it('GeneratingOverlay 无明确百分比时使用 NomiLoadingMark，有百分比时保留进度环', () => {
    const indeterminate = renderToStaticMarkup(
      <NomiPreviewHost>
        <GeneratingOverlay message="Processing" />
      </NomiPreviewHost>,
    )
    expect(indeterminate).toContain('nomi-loading-mark')

    const determinate = renderToStaticMarkup(
      <NomiPreviewHost>
        <GeneratingOverlay percent={42} message="Processing" />
      </NomiPreviewHost>,
    )
    expect(determinate).toContain('<circle')
    expect(determinate).not.toContain('animate-spin')
  })
})
