import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { PendingGenerationPlaceholder } from './CardCommon'
import { NodeEmptyStateProvider } from './NodeEmptyStateProvider'
vi.mock('react-i18next', () => ({ initReactI18next: { type: '3rdParty', init: () => {} }, useTranslation: () => ({ t: (key: string) => key }) }))

const node = (kind: GenerationCanvasNode['kind']): GenerationCanvasNode => ({ id: kind, kind, title: kind, position: { x: 0, y: 0 }, categoryId: 'shots', prompt: 'PRIVATE FULL PROMPT', meta: {} })
const html = ({ selected, ...props }: Record<string, unknown>) => renderToStaticMarkup(
  React.createElement(NodeEmptyStateProvider, { engaged: Boolean(selected), children: React.createElement(PendingGenerationPlaceholder, props as never) }),
)

describe('pending media action', () => {
  // 依据：2026-10-12 用户拍板「浏览态只留图标」，取代 10-08 拍板 ③「浏览态也显示试试」；下面被翻转的断言（selected: false → 无「试试」）是有意的。
  it.each(['image', 'video', 'model3d', 'keyframe', 'shot', 'output'] as const)('browsing an empty %s keeps only its type icon', (kind) => {
    const out = html({ node: node(kind), selected: false })
    expect(out).toContain('data-empty-tier="icon"')
    expect(out).not.toContain('data-node-try')
    expect(out).not.toContain('nodeEmpty.')
    expect(out).not.toContain('nodeTry.status')
  })

  it.each(['image', 'video', 'model3d'] as const)('%s does not duplicate author content', (kind) => {
    expect(html({ node: node(kind), selected: true })).not.toContain('PRIVATE FULL PROMPT')
  })

  // 2026-10-08 拍板 ③：「试试」替换那一句操作说明（不叠加）——旧说明键不再出现。
  it.each(['image', 'video'] as const)('an empty %s card shows 「试试」 instead of the instruction sentence', (kind) => {
    const out = html({ node: node(kind), selected: true })
    expect(out).toContain(`data-node-try="${kind}"`)
    expect(out).toContain(`nodeTry.${kind}.`)
    expect(out).not.toContain(`nodeEmpty.${kind}.description`)
    expect(out).not.toContain(`nodeEmpty.${kind}.title`)
  })

  it('3D model cards have no recipes yet and keep their sentence', () => {
    expect(html({ node: node('model3d'), selected: true })).toContain('nodeEmpty.model3d.description')
  })

  it.each([false, true])('a card waiting for its upstream still says so (selected=%s)', (selected) => {
    expect(html({ node: node('video'), selected, waitingUpstream: true })).toContain('nodeEmpty.waiting')
  })

  it('派生出来、提示词已填好的节点：中间写「提示词已填好」；没这个标记的空节点显示「试试」', () => {
    const ready = html({ node: node('image'), selected: false, derivedReady: true })
    expect(ready).toContain('nodeEmpty.derivedReady.title')
    expect(ready).toContain('nodeEmpty.derivedReady.description')
    expect(ready).not.toContain('data-node-try')
    const plain = html({ node: node('image'), selected: false })
    expect(plain).not.toContain('data-node-try')
    expect(plain).not.toContain('derivedReady')
  })

  it('派生出来但提示词是空的（图层分离：留空即自动拆）：不说「提示词已填好」，只留「选中它，点 ↑ 才开始生成」', () => {
    const empty = html({ node: { ...node('image'), prompt: '' }, selected: false, derivedReady: true })
    expect(empty).not.toContain('nodeEmpty.derivedReady.title')
    expect(empty).toContain('nodeEmpty.derivedReady.description')
  })
})

// 用户 10-08：「节点上那个什么试试以及那个大 icon 设计有点丑…排版都不对齐」→ Claude Design 拍板稿 EmptyStates：
// 去斜线底纹；图标深色放 36px 浅灰圆底；类型名加粗、状态小字；「试试」是纯文字按钮用「·」隔开、不套胶囊框；内容从同一高度往下排。
describe('empty node layout (Claude Design EmptyStates)', () => {
  it.each(['image', 'video'] as const)('%s: icon disc, bold kind name, status line, plain-text actions joined by dots', (kind) => {
    const out = html({ node: node(kind), selected: true })
    expect(out).not.toContain('bg-nomi-ink text-nomi-paper')
    expect(out).toContain('size-12')
    expect(out).toContain('bg-nomi-ink-05')
    expect(out).toContain(`canvas.nodeKinds.${kind}`)
    expect(out).toContain(`nodeTry.status.${kind}`)
    // 2026-10-10 用户拍板 B：块顶由卡高定（视觉中心 45%，离顶 ≥44），不再顶对齐。
    expect(out).toContain('data-empty-tier="full"')
    expect(out).not.toContain('justify-center py')
    // 两项以上才用「·」隔开；图片节点 2026-11-12 起只剩「参考图生图」一项（「文字生图」点了没反应，删掉），没有分隔点。
    if (kind === 'video') expect(out).toContain('>·<')
    else expect(out).not.toContain('>·<')
    // 动作行永远单行（结构上不许折行：nowrap；文案按最小节点宽度写短，走查量每种节点两种语言下都是单行）。
    expect(out).toContain('flex-nowrap')
    expect(out).not.toContain('flex-wrap')
    // 不套胶囊框：动作按钮没有边框 / 圆角胶囊 / 底色，悬停才出浅底。
    expect(out).not.toContain('rounded-full bg-nomi-paper')
    expect(out).not.toContain('border-nomi-line')
    expect(out).toContain('hover:bg-nomi-ink-05')
    expect(out).not.toContain('>generationCommon.nodeTry.label<')
  })

  it('no striped hatch under an empty card', async () => {
    const { previewBackgroundClass } = await import('./previewBackground')
    expect(String(previewBackgroundClass(false, false))).not.toContain('repeating-linear-gradient')
  })
})

// 2026-10-10 独立验收（V-ratio）：档位必须和渲染用的是同一个有效高度。
// 240×103 的空卡实际渲染高度被钳到 MIN_NODE_HEIGHT=120，应按 120 判「紧凑」，不能按存的 103 判「只留第一行」。
describe('empty state tier uses the rendered (clamped) height', () => {
  it('240×103 空图片节点：按有效高度 120 判紧凑', () => {
    const small = { ...node('image'), size: { width: 240, height: 103 } } as GenerationCanvasNode
    expect(html({ node: small, selected: true })).toContain('data-empty-tier="compact"')
  })
})

describe('节点卡内零 backdrop-blur（P0 GPU 回读消除）', () => {
  it('CardCommon / SceneCardNode / PanoramaViewer 不含 backdrop-blur-', () => {
    const here = path.dirname(fileURLToPath(import.meta.url))
    for (const rel of ['./CardCommon.tsx', './SceneCardNode.tsx', '../PanoramaViewer.tsx']) {
      const content = fs.readFileSync(path.join(here, rel), 'utf8')
      expect(content, rel).not.toContain('backdrop-blur-')
    }
  })
})
