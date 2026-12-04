import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { nomiEntryBadgeText, nomiEntryLook, nomiEntryShortcutPrefix, nomiEntryTooltip, type NomiEntryLook } from './nomiEntryLook'

const look = (over: Partial<Parameters<typeof nomiEntryLook>[0]> = {}): NomiEntryLook => nomiEntryLook({ face: 'idle', pendingCount: 0, unreadCount: 0, open: false, roomy: true, ...over })

describe('nomiEntryLook（Option 2A D7：顶栏开关 toggle + 收起胶囊 6 姿态映射）', () => {
  it('六种姿态 × 有无未读 / 待确认：全表', () => {
    const table = (['idle', 'running', 'done', 'failed', 'needs-confirm'] as const).flatMap((face) => [0, 3].map((unreadCount) => {
      const { status, dot, badge, shape } = look({ face, unreadCount })
      return `${face}+${unreadCount} → ${status} / ${dot ?? '-'} / ${badge ?? '-'} / ${shape}`
    }))
    expect(table).toEqual([
      'idle+0 → idle / - / - / toggle',
      'idle+3 → unread / unread / - / toggle',
      'running+0 → running / - / - / toggle',
      'running+3 → running / unread / - / toggle',
      'done+0 → done / - / - / toggle',
      'done+3 → done / unread / - / toggle',
      'failed+0 → failed / failed / - / toggle',
      'failed+3 → failed / failed / - / toggle',
      'needs-confirm+0 → needs-confirm / - / - / toggle',
      'needs-confirm+3 → needs-confirm / unread / - / toggle',
    ])
  })

  it('面板还没发布过（null）当空闲；只要有待确认即优先映成 needs-confirm 姿态与 warning 点（含 running 并存态）', () => {
    expect(look({ face: null }).status).toBe('idle')
    expect(look({ face: 'idle', pendingCount: 2 })).toMatchObject({ status: 'needs-confirm', dot: 'needs-confirm', badge: null, shape: 'toggle' })
    expect(look({ face: 'needs-confirm', pendingCount: 1 })).toMatchObject({ status: 'needs-confirm', dot: 'needs-confirm', badge: null, shape: 'toggle' })
    expect(look({ face: 'running', pendingCount: 2 })).toMatchObject({ status: 'needs-confirm', dot: 'needs-confirm', badge: null, shape: 'toggle' })
  })

  it('B3：角标上限函数仍封顶 9+', () => {
    expect(nomiEntryBadgeText(1)).toBe('1')
    expect(nomiEntryBadgeText(9)).toBe('9')
    expect(nomiEntryBadgeText(10)).toBe('9+')
    expect(nomiEntryBadgeText(120)).toBe('9+')
  })

  it('B5：在做 + 等你确认 2 → 单一优先级 needs-confirm > running，顶栏开关只出 warning 点、不塞角标', () => {
    const value = look({ face: 'running', pendingCount: 2, roomy: false })
    expect(value).toMatchObject({ status: 'needs-confirm', badge: null, dot: 'needs-confirm', shape: 'toggle' })
  })

  it('B6：没成 + 等你确认 1 → 姿态映为 needs-confirm，开关只出一颗 warning 点', () => {
    expect(look({ face: 'failed', pendingCount: 1, roomy: false })).toMatchObject({ status: 'needs-confirm', badge: null, dot: 'needs-confirm', shape: 'toggle' })
  })

  it('D7：顶栏开关无论开合或宽窄始终为 toggle；面板开着不出点', () => {
    expect(look({ pendingCount: 2, roomy: true })).toMatchObject({ shape: 'toggle', badge: null, dot: 'needs-confirm' })
    expect(look({ pendingCount: 2, roomy: false })).toMatchObject({ shape: 'toggle', badge: null, dot: 'needs-confirm' })
    expect(look({ pendingCount: 2, roomy: true, open: true })).toMatchObject({ shape: 'toggle', badge: null, dot: null })
    expect(look({ pendingCount: 2, roomy: false, open: true })).toMatchObject({ shape: 'toggle', badge: null, dot: null })
    expect(look({ face: 'failed', unreadCount: 3, open: true })).toMatchObject({ status: 'failed', shape: 'toggle', badge: null, dot: null })
    expect(look({ pendingCount: 0, roomy: true }).shape).toBe('toggle')
  })

  it('悬停那句：开头随开合换，未读只在没有待确认时说', () => {
    const labels = { open: 'OPEN', collapse: 'COLLAPSE', pending: (n: number) => `PENDING-${n}`, status: 'STATUS', unread: (n: number) => `UNREAD-${n}` }
    expect(nomiEntryTooltip(look({ unreadCount: 3 }), { pendingCount: 0, unreadCount: 3, open: false }, labels)).toBe('OPEN · STATUS · UNREAD-3')
    expect(nomiEntryTooltip(look({ pendingCount: 2 }), { pendingCount: 2, unreadCount: 5, open: false }, labels)).toBe('OPEN · STATUS')
    expect(nomiEntryTooltip(look({ pendingCount: 2, open: true }), { pendingCount: 2, unreadCount: 0, open: true }, labels)).toBe('COLLAPSE · STATUS')
    expect(nomiEntryTooltip(look({ pendingCount: 2, roomy: false }), { pendingCount: 2, unreadCount: 0, open: false }, labels)).toBe('OPEN · STATUS')
  })

  it('G1：快捷键前缀 Mac ⌘、Windows Ctrl+', () => {
    expect(nomiEntryShortcutPrefix('MacIntel')).toBe('⌘')
    expect(nomiEntryShortcutPrefix('Win32')).toBe('Ctrl+')
    expect(nomiEntryShortcutPrefix('Linux x86_64')).toBe('Ctrl+')
  })
})

describe('入口不跟鼠标（★7：没有整窗 pointermove 监听）', () => {
  it('入口相关文件里没有 pointermove / mousemove 监听', () => {
    for (const file of ['nomiEntryLook.ts', 'ShellNomiEntry.tsx']) {
      const source = fs.readFileSync(path.join(__dirname, file), 'utf8')
      expect(source, file).not.toMatch(/addEventListener\(\s*['"](pointermove|mousemove)['"]/)
    }
    expect(fs.existsSync(path.join(__dirname, 'useAgentBallEyeFollow.ts'))).toBe(false)
  })
})

// I1「没有球」的结构判据（对照表 I1、设计卡 ★9 第一行）：走查里量 `[data-agent-ball]` = 0 是空话——锚点删掉以后它永远是 0，
// check:walkthroughs 的「锚点已无人渲染」门岗也不许那样写。这里量源码：主分支上 AgentBallFace.tsx 还在、还渲染 data-agent-ball，红；
// 删干净才绿。别的形状的浮动叫回按钮由走查的「被压住的格子」按每个可点控件查（I1 后半）。
describe('没有球（I1 结构判据）', () => {
  const srcRoot = path.resolve(__dirname, '../../..')
  const walkSrc = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return walkSrc(full)
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name) ? [full] : []
  })
  const stripComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

  it('src 生产代码里没有人渲染 data-agent-ball，小球组件文件不在', () => {
    const renderers = walkSrc(srcRoot)
      .filter((file) => stripComments(fs.readFileSync(file, 'utf8')).includes('data-agent-ball'))
      .map((file) => path.relative(srcRoot, file).split(path.sep).join('/'))
    expect(renderers).toEqual([])
    expect(fs.existsSync(path.join(__dirname, 'AgentBallFace.tsx'))).toBe(false)
  })
})
