import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { describe, expect, it } from 'vitest'

import tailwindConfig from '../tailwind.config.ts'
import { oklchToSrgb, parseOklchLiteral } from './lib/colorMixHue.mjs'
import { trackedFiles } from './lib/gitPaths.mjs'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const SHADOWS = [
  ['timeline/TimelineTransitionPicker.tsx', 'shadow-nomi-lg', '--nomi-shadow-lg'],
  ['preview/EditingLayoutMenu.tsx', 'shadow-workbench-pop', '--workbench-shadow-pop'],
  ['preview/PreviewControlBar.tsx', 'shadow-workbench-pop', '--workbench-shadow-pop'],
  ['preview/TimelinePreview.tsx', 'shadow-workbench-md', '--workbench-shadow-md'],
]

// 用真实消费点喂给 Tailwind 3。只看配置或选择器是否存在，查不出阴影被编成颜色。
const content = SHADOWS.map(([file]) => path.join(ROOT, 'src/workbench', file))
const { root } = await postcss([tailwindcss({ ...tailwindConfig, content })])
  .process('@tailwind base; @tailwind utilities;', { from: undefined })

function declarations(selector) {
  const values = {}
  root.walkRules(selector, (rule) => {
    rule.walkDecls(({ prop, value }) => { values[prop] = value })
  })
  return values
}

describe('工作台阴影', () => {
  it('src 下没有会被 Tailwind 3 识别成阴影颜色的任意值', () => {
    const files = trackedFiles({ cwd: ROOT, roots: ['src'] })
    expect(files.filter((file) => fs.readFileSync(path.join(ROOT, file)).includes('shadow-[var(--'))).toEqual([])
  })

  it.each(SHADOWS)('%s 使用 %s 并生成 box-shadow', (file, utility, token) => {
    expect(fs.readFileSync(path.join(ROOT, 'src/workbench', file), 'utf8')).toContain(utility)
    const rule = declarations(`.${utility}`)
    expect(rule['--tw-shadow']).toBe(`var(${token})`)
    expect(rule['box-shadow']).toContain('var(--tw-shadow)')
  })
})

const light = declarations(':root')
const dark = declarations(':root[data-mantine-color-scheme="dark"]')

function luminance(value) {
  const [r, g, b] = oklchToSrgb(parseOklchLiteral(value)).map((v) =>
    v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
  )
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

describe('编译后的正文字体和文字次动作', () => {
  it('正文字栈首选随应用打包的 Inter Variable', () => {
    expect(light['--nomi-font-sans']).toMatch(/^"Inter Variable",/)
  })

  it('body 直接使用同一份正文字栈', () => {
    expect(declarations('body')['font-family']).toBe('var(--nomi-font-sans)')
  })

  it.each([['light', light], ['dark', dark]])('%s 模式 ink-60 在纸面上的对比度至少为 4.5:1', (_, tokens) => {
    const ink = luminance(tokens['--nomi-ink-60'])
    const paper = luminance(tokens['--nomi-paper'])
    expect((Math.max(ink, paper) + 0.05) / (Math.min(ink, paper) + 0.05)).toBeGreaterThanOrEqual(4.5)
  })
})
