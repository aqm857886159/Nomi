import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildStepDetailLabels, summarizeToolCall } from './toolCallSummary'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { cloneBuiltinCategories, createCustomCategory } from '../../project/projectCategories'
import i18n, { DEFAULT_LOCALE } from '../../../i18n'

// id→标题翻译读 store 节点(A6:杀掉漏给用户的 n1/shot-1 这类机器 id)。测试注入几个有标题的节点。
function seedNodes(nodes: Array<{ id: string; title: string }>): void {
  useGenerationCanvasStore.setState({ nodes: nodes as unknown as never })
}
afterEach(() => {
  seedNodes([])
  useWorkbenchStore.setState({ categories: cloneBuiltinCategories() })
})

describe('summarizeToolCall — 时间线步骤标题(人话,无 toolName 原文)', () => {
  it('各工具翻成人话动词短语', () => {
    seedNodes([{ id: 'n1', title: '镜1' }])
    expect(summarizeToolCall('create_canvas_nodes', { nodes: [1, 2, 3], summary: '海边三镜头' })).toBe('创建 3 个节点：海边三镜头')
    expect(summarizeToolCall('connect_canvas_edges', { edges: [1, 2] })).toBe('连接 2 条引用线')
    expect(summarizeToolCall('set_node_prompt', { nodeId: 'n1' })).toBe('改写「镜1」的提示词')
    expect(summarizeToolCall('delete_canvas_nodes', { nodeIds: ['a'] })).toBe('删除 1 个节点')
    expect(summarizeToolCall('run_generation_batch', { nodeIds: ['a', 'b'] })).toContain('批量生成 2 个节点')
  })

  it('set_node_prompt 查不到节点 → 退回不带 id 的人话(不漏机器串)', () => {
    seedNodes([])
    const summary = summarizeToolCall('set_node_prompt', { nodeId: 'n1' })
    expect(summary).toBe('改写节点提示词')
    expect(summary).not.toContain('n1')
  })

  it('未知工具退回工具名(不崩)', () => {
    expect(summarizeToolCall('mystery', {})).toBe('mystery')
  })
})

describe('buildStepDetailLabels — 回执逐项明细(审计 A16)', () => {
  it('创建节点 → 每节点一行「标题 → 落点分类」(落点回报,A1)', () => {
    const labels = buildStepDetailLabels('create_canvas_nodes', {
      nodes: [
        { kind: 'character', title: '主人公定妆' },
        { kind: 'image', title: '镜头 1 清晨街道' },
        { kind: 'video' },
      ],
    })
    expect(labels).toHaveLength(3)
    expect(labels[0]).toBe('「主人公定妆」→ 角色')
    expect(labels[1]).toBe('「镜头 1 清晨街道」→ 分镜')
    expect(labels[2]).toContain('→ 分镜')
  })

  it('有效自定义 groupCategoryId（含空白 trim）用于明细落点；不存在的 id 回退默认分类', () => {
    useWorkbenchStore.setState({
      categories: [
        ...cloneBuiltinCategories(),
        createCustomCategory({ id: 'cat-6', name: '第二集', order: 6 }),
      ],
    })
    expect(
      buildStepDetailLabels('create_canvas_nodes', {
        groupCategoryId: '  cat-6  ',
        nodes: [
          { kind: 'character', title: '主人公定妆' },
          { kind: 'image', title: '镜头 1' },
        ],
      }),
    ).toEqual([
      '「主人公定妆」→ 第二集',
      '「镜头 1」→ 第二集',
    ])

    expect(
      buildStepDetailLabels('create_canvas_nodes', {
        groupCategoryId: 'does-not-exist',
        nodes: [
          { kind: 'character', title: '主人公定妆' },
          { kind: 'image', title: '镜头 1' },
        ],
      }),
    ).toEqual([
      '「主人公定妆」→ 角色',
      '「镜头 1」→ 分镜',
    ])
  })

  it('连接边 → 按语义分组计数,不灌 id 串', () => {
    const labels = buildStepDetailLabels('connect_canvas_edges', {
      edges: [
        { mode: 'character_ref' },
        { mode: 'character_ref' },
        { mode: 'first_frame' },
      ],
    })
    expect(labels).toHaveLength(1)
    expect(labels[0]).toContain('连接 3 条引用线')
    expect(labels[0]).toContain('角色 2')
    expect(labels[0]).toContain('首帧 1')
  })

  it('其余工具退回一行摘要', () => {
    expect(buildStepDetailLabels('delete_canvas_nodes', { nodeIds: ['a'] })).toEqual(['删除 1 个节点'])
  })
})

// 英文界面回归闸(R15):这套摘要曾整份硬编码中文、直接渲染在 AI 时间线上,英文界面照样出中文。
// 断言两件事——① 切 en 后一个汉字都不许剩;② 单复数是真英语("Create 1 node" 不是 "Create 1 nodes")。
describe('summarizeToolCall — English locale', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en')
  })
  afterAll(async () => {
    await i18n.changeLanguage(DEFAULT_LOCALE)
  })

  it('单复数走 i18next 复数式,不出 "1 nodes"', () => {
    expect(summarizeToolCall('create_canvas_nodes', { nodes: [1] })).toBe('Create 1 node')
    expect(summarizeToolCall('create_canvas_nodes', { nodes: [1, 2] })).toBe('Create 2 nodes')
    expect(summarizeToolCall('connect_canvas_edges', { edges: [1] })).toBe('Connect 1 reference link')
    expect(summarizeToolCall('connect_canvas_edges', { edges: [1, 2] })).toBe('Connect 2 reference links')
  })

  it('内置分类名与连接语义复用既有译名,不另起第二份', () => {
    expect(summarizeToolCall('tidy_canvas', { categoryId: 'cast' })).toContain('Characters')
    expect(buildStepDetailLabels('connect_canvas_edges', { edges: [{ mode: 'first_frame' }] })[0]).toContain('First frame')
  })

  it('自定义分类名读项目 categories（含空白 trim），不直接暴露 raw id', () => {
    useWorkbenchStore.setState({
      categories: [
        ...cloneBuiltinCategories(),
        createCustomCategory({ id: 'cat-6', name: 'Episode 2', order: 6 }),
      ],
    })
    const summary = summarizeToolCall('tidy_canvas', { categoryId: '  cat-6  ' })
    expect(summary).toContain('Episode 2')
    expect(summary).not.toContain('cat-6')
    expect(summarizeToolCall('tidy_canvas', { categoryId: '   ' })).toBe(
      summarizeToolCall('tidy_canvas', {}),
    )
  })
})
