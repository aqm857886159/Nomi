import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { GENERATION_NODE_PLUGIN_BY_KIND } from '../nodes/registry'
import {
  CANVAS_ADD_SECTIONS,
  canvasAddIntents,
  canvasFullAddSections,
  canvasMoreAddSections,
  canvasResidentAddIntents,
  compactResident,
  canvasToolbarNodeKinds,
} from './canvasToolbarModel'

/** 派生节点：agent / 分镜流程 / 导入的产物，用户不会「先建一个空的」。加号里不许出现它们。 */
const DERIVED_KINDS = ['character', 'scene', 'keyframe', 'shot', 'output', 'asset'] as const

describe('canvas add-intent model（2026-09-10 拍板：文本回常驻 → 6 常驻 + 更多）', () => {
  it('常驻恰好 6 个，顺序是 图片/视频/声音/文字/剪辑/导入', () => {
    expect(canvasResidentAddIntents().map((intent) => intent.id)).toEqual([
      'image',
      'video',
      'audio',
      'text',
      'clip',
      'import-file',
    ])
  })

  it('「更多」里恰好 4 个（空间·草图），一段带名字', () => {
    const sections = canvasMoreAddSections()
    expect(sections.flatMap((section) => section.intents).map((intent) => intent.id)).toEqual([
      'director',
      'model3d',
      'panorama',
      'whiteboard',
    ])
    expect(sections.map((section) => [section.id, section.labelKey])).toEqual([
      ['space', 'canvas.addSections.space'],
    ])
  })

  it('右键菜单列全三段，每段都有名字，顺序与左缘一致', () => {
    const sections = canvasFullAddSections()
    expect(sections.map((section) => [section.id, section.labelKey])).toEqual([
      ['generate', 'canvas.addSections.generate'],
      ['import', 'canvas.addSections.import'],
      ['space', 'canvas.addSections.space'],
    ])
    expect(sections.flatMap((section) => section.intents).map((intent) => intent.id)).toEqual([
      'image',
      'video',
      'audio',
      'text',
      'clip',
      'import-file',
      'director',
      'model3d',
      'panorama',
      'whiteboard',
    ])
    // 段名齐了才算「分段有名字」——空 labelKey 会在界面上渲染成一条没头没脑的分隔。
    for (const section of sections) expect(section.labelKey).not.toBe('')
  })

  it('每个意图只出现一次（常驻与更多不重复、两个菜单不分叉）', () => {
    const ids = canvasAddIntents().map((intent) => intent.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toHaveLength(10)
    const kinds = canvasToolbarNodeKinds()
    expect(new Set(kinds).size).toBe(kinds.length)
    expect(kinds).toHaveLength(9)
  })

  it('表里每一种节点都是 quickAdd 的（剪辑仍在其中）', () => {
    for (const kind of canvasToolbarNodeKinds()) {
      expect(GENERATION_NODE_PLUGIN_BY_KIND[kind].quickAdd, `${kind} 必须可手动新建`).not.toBe(false)
    }
    expect(GENERATION_NODE_PLUGIN_BY_KIND.clip.quickAdd).toBe(true)
  })

  it('派生种类一个都不进菜单', () => {
    const ids = new Set<string>(canvasAddIntents().map((intent) => intent.id))
    for (const kind of DERIVED_KINDS) expect(ids.has(kind), `${kind} 是派生节点，不该出现在加号里`).toBe(false)
  })

  it('导入是唯一一个不建生成节点的意图', () => {
    const everyIntent = CANVAS_ADD_SECTIONS.flatMap((section) => [...section.intents])
    const nonNode = everyIntent.filter((intent) => intent.kind === null)
    expect(nonNode.map((intent) => intent.id)).toEqual(['import-file'])
  })
})

describe('「+」菜单：点开、一个菜单两个入口（2026-10-08 Claude Design 拍板稿 EmptyStates）', () => {
  const toolbar = fs.readFileSync(new URL('./CanvasToolbar.tsx', import.meta.url), 'utf8')
  const emptyState = fs.readFileSync(new URL('./CanvasEmptyState.tsx', import.meta.url), 'utf8')

  it('底部加节点条最后一颗「+」点开（不再悬停展开：hover 计时器与间隙桥整套删了，P1 不留两套）', () => {
    expect(toolbar).toContain('trigger={<TooltipTrigger asChild>')
    expect(toolbar).not.toContain('moreAnchorRef')
    expect(toolbar).not.toContain('MORE_MENU_HOVER_DELAY_MS')
    expect(toolbar).not.toContain('data-canvas-more-hover-bridge')
    expect(toolbar).not.toContain('openTimerRef')
  })

  it('窄画布把常驻区移出的入口放进更多，既不重复也不找回主动隐藏的工具', () => {
    const preference = { schemaVersion: 1 as const, hiddenIntentIds: ['clip'], orderedIntentIds: ['audio', 'text'] }
    const visible = canvasResidentAddIntents(preference).filter(compactResident)
    const more = canvasMoreAddSections(preference, true).flatMap(section => section.intents)
    expect(more.map(intent => intent.id)).toEqual(['audio', 'text', 'director', 'model3d', 'panorama', 'whiteboard'])
    expect([...visible, ...more].map(intent => intent.id).sort())
      .toEqual(canvasFullAddSections(preference).flatMap(section => section.intents.map(intent => intent.id)).sort())
  })

  it('空画布与有卡画布共用一条底栏和一个更多菜单', () => {
    expect(toolbar).toContain('<CanvasMoreAddMenu')
    expect(emptyState).toContain('<CanvasToolbar empty')
    expect(emptyState).not.toContain('<CanvasMoreAddMenu')
    // 菜单内容只来自 canvasMoreAddSections（= 「空间」一组），不在别处另列一份。
    const menu = toolbar.slice(toolbar.indexOf('function CanvasMoreAddMenu'), toolbar.indexOf('type NodeAddMenuProps'))
    expect(menu).toContain('canvasMoreAddSections(preference, compact)')
    expect(emptyState).not.toContain('canvasMoreAddSections')
  })
})
