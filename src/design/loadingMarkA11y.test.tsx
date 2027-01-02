// @vitest-environment jsdom
import fs from 'node:fs'
import path from 'node:path'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import { NomiPreviewHost } from './previewHost'
import { NomiLoadingMark } from './identity'
import { DesignButton, IconActionButton, WorkbenchButton } from './actions'
import { ToolStatusIcon } from '../workbench/ai/v4/AgentPanelV4Icons'
import { V4SpendBar } from '../workbench/ai/v4/AgentPanelV4SpendBar'
import { StoryboardWritingProgress } from '../workbench/creation/storyboard/StoryboardWritingPreview'
import { BrowserAssetTile } from '../ui/browser/popover/BrowserAssetPopoverParts'
import { GeneratingOverlay, RemoveBackgroundPendingPlaceholder } from '../workbench/generationCanvas/nodes/render/CardCommon'
import { TimelineGenerationFeedback } from '../workbench/timeline/TimelineGenerationFeedback'
import type { NomiBrowserAsset } from '../ui/browser/assets/browserAssetData'

/** 模拟读屏遍历一棵 DOM 树：跳过 aria-hidden="true" 分支，收集非隐藏元素的 aria-label 与可见文字。 */
function collectScreenReaderTokens(html: string): {
  tokens: string[]
  nestedStatusCount: number
  marks: HTMLElement[]
} {
  const container = document.createElement('div')
  container.innerHTML = html
  const tokens: string[] = []
  const visit = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent?.trim()
      if (text) tokens.push(text)
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as HTMLElement
    if (el.tagName === 'STYLE' || el.tagName === 'SCRIPT') return
    if (el.getAttribute('aria-hidden') === 'true') return
    const ariaLabel = el.getAttribute('aria-label')?.trim()
    if (ariaLabel) {
      tokens.push(ariaLabel)
      return
    }
    for (const child of el.childNodes) visit(child)
  }
  visit(container)
  return {
    tokens,
    nestedStatusCount: container.querySelectorAll('[role="status"] [role="status"]').length,
    marks: [...container.querySelectorAll<HTMLElement>('.nomi-loading-mark')],
  }
}

function assertDecorativeMark(html: string): ReturnType<typeof collectScreenReaderTokens> {
  const result = collectScreenReaderTokens(html)
  expect(result.marks.length).toBeGreaterThanOrEqual(1)
  expect(result.nestedStatusCount, '不能出现 role="status" 套 role="status"').toBe(0)
  for (const mark of result.marks) {
    expect(mark.getAttribute('aria-hidden')).toBe('true')
    expect(mark.getAttribute('role')).toBeNull()
    expect(mark.getAttribute('aria-label')).toBeNull()
    expect(mark.getAttribute('aria-busy')).toBeNull()
  }
  return result
}

type LoadingMarkUsage = {
  line: number
  decorative: boolean
  hasLabel: boolean
}

function scanLoadingMarkJsx(relFile: string): LoadingMarkUsage[] {
  const abs = path.join(process.cwd(), relFile)
  const source = ts.createSourceFile(abs, fs.readFileSync(abs, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const usages: LoadingMarkUsage[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      if (node.tagName.getText(source) === 'NomiLoadingMark') {
        let decorative = false
        let hasLabel = false
        for (const attr of node.attributes.properties) {
          if (!ts.isJsxAttribute(attr)) continue
          const name = attr.name.getText(source)
          if (name === 'decorative') {
            decorative = !attr.initializer
              || (ts.isJsxExpression(attr.initializer) && attr.initializer.expression?.getText(source) === 'true')
          }
          if (name === 'label') hasLabel = true
        }
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
        usages.push({ line, decorative, hasLabel })
      }
    }
    node.forEachChild(visit)
  }
  visit(source)
  return usages
}

/** 旁边已有文字（或所在控件已有带加载语义的标签/状态）的调用点：全部必须传 decorative，避免读屏重复念。 */
const DECORATIVE_SITES: readonly { file: string; count: number; forbidLabel?: boolean }[] = [
  // 本批点名 9 处 + 浏览器下载条
  { file: 'src/workbench/ai/pointer/GenerationReceiptPointers.tsx', count: 1 },
  { file: 'src/workbench/ai/pointer/NodePointer.tsx', count: 1 },
  { file: 'src/workbench/creation/storyboard/StoryboardWritingPreview.tsx', count: 1 },
  { file: 'src/workbench/generationCanvas/nodes/director/panels/dialogs/ActionSelectModal.tsx', count: 1 },
  { file: 'src/workbench/generationCanvas/nodes/director/panels/topbar/ProduceButton.tsx', count: 1 },
  { file: 'src/workbench/generationCanvas/nodes/versionCards/NodeVersionCards.tsx', count: 1 },
  { file: 'src/workbench/ai/v4/AgentPanelV4SpendBar.tsx', count: 2 },
  { file: 'src/workbench/generationCanvas/nodes/render/CardCommon.tsx', count: 1 },
  { file: 'src/workbench/ai/v4/AgentPanelV4Icons.tsx', count: 1 },
  { file: 'src/ui/browser/popover/BrowserAssetPopoverView.tsx', count: 1 },
  // 既有全仓排查：旁边已有字或所在按钮自带加载文案/状态
  { file: 'src/ui/browser/popover/BrowserAssetPopoverParts.tsx', count: 2, forbidLabel: true },
  { file: 'src/ui/app-shell/shell/ShellExportButton.tsx', count: 1 },
  { file: 'src/ui/onboarding/AssistedIntegrationProgress.tsx', count: 1 },
  { file: 'src/ui/onboarding/AdapterTaskWorkspace.tsx', count: 1 },
  { file: 'src/ui/onboarding/ModelAdapterStatusSection.tsx', count: 1 },
  { file: 'src/ui/onboarding/AdapterVerificationScreen.tsx', count: 2 },
  { file: 'src/design/actions.tsx', count: 3 },
  { file: 'src/workbench/settings/AboutSection.tsx', count: 1, forbidLabel: true },
  { file: 'src/workbench/generationCanvas/nodes/NodePromptOptimizer.tsx', count: 1 },
  { file: 'src/workbench/generationCanvas/nodes/whiteboard/WhiteboardEditingToolbar.tsx', count: 1 },
  { file: 'src/workbench/generationCanvas/nodes/render/TextDocumentNode.tsx', count: 1, forbidLabel: true },
  { file: 'src/workbench/generationCanvas/nodes/NodeGenerationComposer.tsx', count: 1, forbidLabel: true },
  { file: 'src/workbench/generationCanvas/nodes/shotTable/ReadingTable.tsx', count: 1 },
  { file: 'src/workbench/generationCanvas/quickActions/ImageQuickActionsToolbar.tsx', count: 1 },
  { file: 'src/workbench/generationCanvas/quickActions/ImageStageActionRow.tsx', count: 1 },
  { file: 'src/workbench/generationCanvas/spend/AnchorCheckpointCard.tsx', count: 1 },
  { file: 'src/workbench/generationCanvas/regionEdit/RegionEditStrip.tsx', count: 1 },
  { file: 'src/workbench/promptLibrary/PromptLibraryPanel.tsx', count: 1 },
  { file: 'src/workbench/skillLibrary/SkillLibraryPanel.tsx', count: 1 },
  { file: 'src/workbench/creation/storyboard/shotRow/ShotFrameStrip.tsx', count: 1, forbidLabel: true },
  { file: 'src/workbench/production/ProductionRunTaskCard.tsx', count: 1 },
  { file: 'src/workbench/assets/AssetLibraryPanel.tsx', count: 1, forbidLabel: true },
  { file: 'src/workbench/assets/AssetPicker.tsx', count: 1, forbidLabel: true },
  { file: 'src/workbench/timeline/TimelineShotGap.tsx', count: 1 },
  { file: 'src/workbench/timeline/TimelineGenerationFeedback.tsx', count: 1 },
  { file: 'src/workbench/taskCenter/TaskCenterPanel.tsx', count: 1 },
]

/** 旁边没有文字的独立转圈（或无加载文案的纯图标按钮）：照旧保留 role="status" 与无障碍名。 */
const STANDALONE_SITES: readonly { file: string; count: number }[] = [
  { file: 'src/NomiRouterApp.tsx', count: 1 },
  { file: 'src/workbench/NomiStudioApp.tsx', count: 1 },
  { file: 'src/workbench/WorkbenchShell.tsx', count: 1 },
  { file: 'src/ui/onboarding/ModelSettingsHome.tsx', count: 1 },
  { file: 'src/workbench/assets/AssetPreviewDialog.tsx', count: 2 },
  { file: 'src/workbench/creation/aiRewrite/AiRewriteBar.tsx', count: 1 },
  { file: 'src/workbench/generation/list/GenerationListParts.tsx', count: 1 },
  { file: 'src/workbench/generationCanvas/nodes/NodeVideoControls.tsx', count: 1 },
]

describe('NomiLoadingMark 读屏与 decorative 语义（旁边有字只念一次，无字照旧带名字）', () => {
  it('NomiLoadingMark 默认带 role="status" 与名字；decorative 为真时 aria-hidden 且不带 role/名字', () => {
    const standalone = renderToStaticMarkup(
      <NomiPreviewHost locale="en">
        <NomiLoadingMark size={18} label="Fetching workspace" />
      </NomiPreviewHost>,
    )
    const standaloneInfo = collectScreenReaderTokens(standalone)
    expect(standaloneInfo.marks).toHaveLength(1)
    expect(standaloneInfo.marks[0].getAttribute('role')).toBe('status')
    expect(standaloneInfo.marks[0].getAttribute('aria-label')).toBe('Fetching workspace')
    expect(standaloneInfo.marks[0].getAttribute('aria-busy')).toBe('true')
    expect(standaloneInfo.marks[0].getAttribute('aria-hidden')).toBeNull()
    expect(standaloneInfo.tokens).toEqual(['Fetching workspace'])

    const deco = renderToStaticMarkup(
      <NomiPreviewHost locale="en">
        <NomiLoadingMark size={18} decorative />
      </NomiPreviewHost>,
    )
    const decoInfo = assertDecorativeMark(deco)
    expect(decoInfo.tokens).toEqual([])
  })

  it('StoryboardWritingProgress 外层已有 role="status" 与进度字，不再状态套状态或重复念加载中', () => {
    const html = renderToStaticMarkup(
      <NomiPreviewHost locale="en">
        <StoryboardWritingProgress writing={{ shots: [{ index: 2, title: 'S2' } as never], cards: [] }} />
      </NomiPreviewHost>,
    )
    const info = assertDecorativeMark(html)
    expect(info.tokens).toHaveLength(1)
  })

  it('ToolStatusIcon 运行中图标为装饰态，不向行尾额外注入状态朗读', () => {
    const html = renderToStaticMarkup(
      <NomiPreviewHost locale="en">
        <ToolStatusIcon status="input-streaming" />
      </NomiPreviewHost>,
    )
    const info = assertDecorativeMark(html)
    expect(info.tokens).toEqual([])
  })

  it('GeneratingOverlay 与 RemoveBackgroundPendingPlaceholder 无百分比时转圈为装饰态，状态文案只念一次', () => {
    const html = renderToStaticMarkup(
      <NomiPreviewHost locale="en">
        <GeneratingOverlay message="Rendering pass" onCancel={() => undefined} />
      </NomiPreviewHost>,
    )
    const info = assertDecorativeMark(html)
    expect(info.tokens.filter((token) => token === 'Rendering pass')).toHaveLength(1)
    expect(info.tokens.filter((token) => /loading/i.test(token))).toHaveLength(0)

    const pending = renderToStaticMarkup(
      <NomiPreviewHost locale="en">
        <RemoveBackgroundPendingPlaceholder title="Poster" />
      </NomiPreviewHost>,
    )
    assertDecorativeMark(pending)
  })

  it('V4SpendBar 标题前与无标题进度行转圈都为装饰态，进度提示只念一次', () => {
    const labels = { confirm: 'Send', reject: 'Cancel', cancel: 'Back', confirmReject: 'Stop' }
    const withTitle = renderToStaticMarkup(
      <NomiPreviewHost locale="en">
        <V4SpendBar
          data={{
            id: 'slot-1',
            kind: 'spend',
            title: 'Batch render',
            params: [],
            progress: { hint: 'Sending 1 of 3' },
          }}
          labels={labels}
          onPlanToggle={() => undefined}
        />
      </NomiPreviewHost>,
    )
    const withTitleInfo = assertDecorativeMark(withTitle)
    expect(withTitleInfo.tokens.filter((token) => token === 'Sending 1 of 3')).toHaveLength(1)

    const withoutTitle = renderToStaticMarkup(
      <NomiPreviewHost locale="en">
        <V4SpendBar
          data={{
            id: 'slot-2',
            kind: 'spend',
            title: '',
            params: [],
            progress: { hint: 'Sending 2 of 3' },
          }}
          labels={labels}
          onPlanToggle={() => undefined}
        />
      </NomiPreviewHost>,
    )
    const withoutTitleInfo = assertDecorativeMark(withoutTitle)
    expect(withoutTitleInfo.tokens.filter((token) => token === 'Sending 2 of 3')).toHaveLength(1)
  })

  it('BrowserAssetTile 列表与网格下载态转圈均为装饰态，副标题只念一次', () => {
    const asset: NomiBrowserAsset = {
      id: 'a1',
      title: 'Clip One',
      type: 'image',
      source: 'my',
      status: 'loading',
    }
    for (const viewMode of ['list', 'grid'] as const) {
      const html = renderToStaticMarkup(
        <NomiPreviewHost locale="en">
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
      assertDecorativeMark(html)
    }
  })

  it('TimelineGenerationFeedback 已有可见或 sr-only 文案，转圈为装饰态只念一次', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })))
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    try {
      act(() => {
        root.render(
          <NomiPreviewHost locale="en">
            <TimelineGenerationFeedback text="Synthesizing frame" width={200} height={36} top={0} left={0} />
          </NomiPreviewHost>,
        )
      })
      const info = assertDecorativeMark(host.innerHTML)
      expect(info.tokens).toEqual(['Synthesizing frame'])
    } finally {
      act(() => root.unmount())
      host.remove()
      vi.unstubAllGlobals()
    }
  })

  it('DesignButton / WorkbenchButton / IconActionButton 内部转圈均为装饰态，不重复读屏', () => {
    const designBtn = renderToStaticMarkup(
      <NomiPreviewHost locale="en">
        <DesignButton loading>Submit batch</DesignButton>
      </NomiPreviewHost>,
    )
    assertDecorativeMark(designBtn)

    const wbBtn = renderToStaticMarkup(
      <NomiPreviewHost locale="en">
        <WorkbenchButton loading>Run task</WorkbenchButton>
      </NomiPreviewHost>,
    )
    const wbInfo = assertDecorativeMark(wbBtn)
    expect(wbInfo.tokens).toEqual(['Run task'])

    const iconBtn = renderToStaticMarkup(
      <NomiPreviewHost locale="en">
        <IconActionButton loading icon={<span />} aria-label="Refresh list" />
      </NomiPreviewHost>,
    )
    const iconInfo = assertDecorativeMark(iconBtn)
    expect(iconInfo.tokens).toEqual(['Refresh list'])
  })

  it.each(DECORATIVE_SITES)(
    '有字旁转圈使用 decorative：$file（$count 处）',
    ({ file, count, forbidLabel }) => {
      const usages = scanLoadingMarkJsx(file)
      expect(usages, `${file} 的 NomiLoadingMark 数量变动，请同步核对读屏语义`).toHaveLength(count)
      for (const usage of usages) {
        expect(usage.decorative, `${file}:${usage.line} 旁边已有文字，必须传 decorative`).toBe(true)
        if (forbidLabel) {
          expect(usage.hasLabel, `${file}:${usage.line} 已设为 decorative，不应保留冗余 label`).toBe(false)
        }
      }
    },
  )

  it.each(STANDALONE_SITES)(
    '无字独立转圈保留无障碍名：$file（$count 处）',
    ({ file, count }) => {
      const usages = scanLoadingMarkJsx(file)
      expect(usages, `${file} 的 NomiLoadingMark 数量变动，请同步核对读屏语义`).toHaveLength(count)
      for (const usage of usages) {
        expect(usage.decorative, `${file}:${usage.line} 旁边没有加载文字，不应设为 decorative`).toBe(false)
      }
    },
  )

  it('全仓生产代码中的每一处 <NomiLoadingMark> 都已纳入有字/无字分类清单', () => {
    const known = new Set([...DECORATIVE_SITES.map((s) => s.file), ...STANDALONE_SITES.map((s) => s.file)])
    const found: string[] = []
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          walk(full)
          continue
        }
        if (!entry.name.endsWith('.tsx') || entry.name.endsWith('.test.tsx') || entry.name.endsWith('.spec.tsx')) continue
        const rel = path.relative(process.cwd(), full).split(path.sep).join('/')
        if (rel === 'src/design/identity.tsx' || rel.startsWith('src/devlab/')) continue
        const text = fs.readFileSync(full, 'utf8')
        if (text.includes('<NomiLoadingMark') && scanLoadingMarkJsx(rel).length > 0) found.push(rel)
      }
    }
    walk(path.join(process.cwd(), 'src'))
    const unclassified = found.filter((rel) => !known.has(rel))
    expect(unclassified, '新增的 NomiLoadingMark 必须明确判断是有字旁(decorative)还是无字独立').toEqual([])
  })
})
