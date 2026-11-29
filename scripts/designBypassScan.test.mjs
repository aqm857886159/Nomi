// 「绕开设计系统原子」三道门岗的自证：每道一个旧案（证能拦）+ 一个正例（证不误伤）。
// 规则、单位与局限见 scripts/lib/designBypassScan.mjs 头注；接进 check:controls（原生 <button>）与 check:icon-semantics（加载圈 / 图标四档）。
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { ICON_TIERS } from '../src/design/iconTiers'
import {
  NATIVE_BUTTON_ATOM_FILES,
  isDesignBypassScanned,
  judgeDesignBypassSection,
  loadDesignBypassBaseline,
  readIconTiers,
  scanDesignBypassFile,
} from './lib/designBypassScan.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const tiers = readIconTiers(fs.readFileSync(new URL('../src/design/iconTiers.ts', import.meta.url), 'utf8'))
const scan = (text, rel = 'src/workbench/x/Fixture.tsx') => scanDesignBypassFile(rel, text, tiers)
const TABLER = "import { IconX, IconLoader2 } from '@tabler/icons-react'\n"

describe('readIconTiers：四档只读 ICON_TIERS，数字只有一份', () => {
  it('读到的就是真常量里的数值', () => {
    expect([...tiers.sizes].sort((a, b) => a - b)).toEqual([...new Set(Object.values(ICON_TIERS).map((t) => t.size))].sort((a, b) => a - b))
    expect([...tiers.strokes].sort((a, b) => a - b)).toEqual([...new Set(Object.values(ICON_TIERS).map((t) => t.stroke))].sort((a, b) => a - b))
  })
  it('读不到就抛，不退回硬编码', () => {
    expect(() => readIconTiers('export const X = 1')).toThrow(/ICON_TIERS/)
  })
})

describe('isDesignBypassScanned：只管生产 src 的 tsx', () => {
  it('生产组件在内', () => expect(isDesignBypassScanned('src/workbench/taskCenter/TaskCenterPanel.tsx')).toBe(true))
  it('测试、设计实验室、非 tsx、src 之外都不在', () => {
    for (const rel of ['src/a/B.test.tsx', 'src/devlab/x/Y.tsx', 'src/a/b.ts', 'electron/x.tsx']) expect(isDesignBypassScanned(rel), rel).toBe(false)
  })
})

describe('nativeButtons：design 原子之外的原生 <button>', () => {
  it('旧案：任务中心里手写的原生按钮会被抓到', () => {
    const found = scan(`export const Row = () => <div><button type="button" className="rounded border px-2" onClick={go}>重试</button></div>`)
    expect(found.nativeButtons).toHaveLength(1)
    expect(found.nativeButtons[0].line).toBe(1)
  })
  it('正例：现成原子 / Mantine 组件 / 大写同名组件不误伤', () => {
    const found = scan(`import { WorkbenchButton, WorkbenchIconButton } from '../../design'
export const Row = () => <><WorkbenchButton onClick={go}>重试</WorkbenchButton><WorkbenchIconButton label="关闭" icon={<X />} /><Button>x</Button></>`)
    expect(found.nativeButtons).toEqual([])
  })
  it('正例：定义原子的文件登记豁免（每条有理由）', () => {
    const found = scan(`export const A = () => <button type="button" />`, 'src/design/actions.tsx')
    expect(found.nativeButtons).toEqual([])
    for (const [rel, reason] of Object.entries(NATIVE_BUTTON_ATOM_FILES)) {
      expect(rel.startsWith('src/design/'), rel).toBe(true)
      expect(reason.length, `${rel} 缺豁免理由`).toBeGreaterThan(8)
    }
  })
  it('原子之外的 design 文件不自动豁免：新原子要登记', () => {
    expect(scan(`export const A = () => <button />`, 'src/design/newAtom.tsx').nativeButtons).toHaveLength(1)
  })
})

describe('loadingSpinners：加载圈应为 NomiLoadingMark', () => {
  it('旧案：IconLoader2 + animate-spin 在同一元素上只算一处', () => {
    const found = scan(`${TABLER}export const A = () => busy ? <IconLoader2 size={16} className="animate-spin motion-reduce:animate-none" /> : null`)
    expect(found.loadingSpinners).toHaveLength(1)
  })
  it('旧案：没有图标、只在 div 上写 animate-spin 也抓得到（含 cn / 模板字符串）', () => {
    expect(scan(`export const A = () => <div className="size-4 animate-spin rounded-full border-2" />`).loadingSpinners).toHaveLength(1)
    expect(scan('export const A = () => <div className={cn("size-4", busy && "animate-spin")} />').loadingSpinners).toHaveLength(1)
    expect(scan('export const A = () => <div className={`size-4 ${busy ? "animate-spin" : ""}`} />').loadingSpinners).toHaveLength(1)
  })
  it('旧案：别名导入与 vendor 入口也认得；不带动画的 IconLoader2 也是手写加载标', () => {
    const aliased = scan(`import { IconLoader2 as Spinner } from '../../vendor/tablerIcons'\nexport const A = () => <Spinner />`)
    expect(aliased.loadingSpinners).toHaveLength(1)
  })
  it('正例：NomiLoadingMark、motion-reduce:animate-none、别的 Tabler 图标不误伤', () => {
    const found = scan(`${TABLER}import { NomiLoadingMark } from '../../design'
export const A = () => <><NomiLoadingMark size={18} /><IconX size={16} className="motion-reduce:animate-none" /></>`)
    expect(found.loadingSpinners).toEqual([])
  })
  it('正例：NomiLoadingMark 的定义处（identity.tsx）豁免', () => {
    expect(scan(`export const M = () => <span className="animate-spin" />`, 'src/design/identity.tsx').loadingSpinners).toEqual([])
  })
})

describe('iconTierDeviations：Tabler 图标手传的 size / stroke 不在四档', () => {
  it('旧案：size / stroke 偏离四档，一个元素算一处并写明哪个值', () => {
    const found = scan(`${TABLER}export const A = () => <button><IconX size={17} stroke={1.7} /></button>`)
    expect(found.iconTierDeviations).toHaveLength(1)
    expect(found.iconTierDeviations[0].detail).toBe('<IconX size=17 stroke=1.7>')
  })
  it('旧案：字符串数字（size="17"）与 vendor 入口同样抓得到', () => {
    const found = scan(`import { IconX } from '../../vendor/tablerIcons'\nexport const A = () => <IconX size="17" />`)
    expect(found.iconTierDeviations).toHaveLength(1)
  })
  it('正例：四档数值、ICON_TIERS 引用、不传数值、非 Tabler 组件的 size 都不误伤', () => {
    const found = scan(`${TABLER}import { Avatar } from 'x'
const tier = { size: 18, stroke: 1.8 }
export const A = () => <><IconX size={13} stroke={1.8} /><IconX size={24} stroke={1.5} /><IconX size={16} stroke={2} />
<IconX size={tier.size} stroke={tier.stroke} /><IconX /><Avatar size={17} /></>`)
    expect(found.iconTierDeviations).toEqual([])
  })
})

describe('judgeDesignBypassSection：只减不增', () => {
  const opts = { label: 'X', hint: 'fix', writeCommand: 'cmd' }
  const hits = (n) => Array.from({ length: n }, (_, i) => ({ line: i + 1, detail: 'd' }))
  it('新增（含基线里没有的文件）即红', () => {
    expect(judgeDesignBypassSection({ 'a.tsx': hits(3) }, { 'a.tsx': 2 }, opts).errors).toHaveLength(1)
    expect(judgeDesignBypassSection({ 'new.tsx': hits(1) }, {}, opts).errors).toHaveLength(1)
  })
  it('持平不报；减少或文件清零给黄牌提示收紧', () => {
    expect(judgeDesignBypassSection({ 'a.tsx': hits(2) }, { 'a.tsx': 2 }, opts)).toEqual({ errors: [], warnings: [] })
    expect(judgeDesignBypassSection({ 'a.tsx': hits(1) }, { 'a.tsx': 2 }, opts).warnings).toHaveLength(1)
    expect(judgeDesignBypassSection({}, { 'gone.tsx': 1 }, opts).warnings).toHaveLength(1)
  })
})

describe('F1 四个已拍板的面恒为 0（取代旧的零容忍文件清单）', () => {
  const F1_FILES = [
    'src/ui/app-shell/shell/ShellTopBar.tsx',
    'src/workbench/taskCenter/TaskCenterButton.tsx',
    'src/workbench/generationCanvas/nodes/NodeFloatingToolbar.tsx',
    'src/workbench/generationCanvas/nodes/NodeGenerationComposer.tsx',
    'src/workbench/generationCanvas/nodes/InlineParameterBar.tsx',
    'src/workbench/assets/AssetReference.tsx',
  ]
  it('图标偏离四档：真文件零命中，且不许进基线', () => {
    const baseline = loadDesignBypassBaseline(root).iconTierDeviations
    for (const rel of F1_FILES) {
      const found = scan(fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'), rel)
      expect(found.iconTierDeviations, `${rel} 出现四档之外的图标尺寸`).toEqual([])
      expect(baseline[rel], `${rel} 不许进图标四档基线（F1 面要恒为 0）`).toBeUndefined()
    }
  })
})
