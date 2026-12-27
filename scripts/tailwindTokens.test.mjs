import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import loadConfig from 'tailwindcss/loadConfig.js'
import ts from 'typescript'
import * as vitest from 'vitest'

import { oklchToSrgb, parseOklchLiteral } from './lib/colorMixHue.mjs'
import { trackedFiles } from './lib/gitPaths.mjs'
import { i18nKeyOf, jsxAttrsOf, jsxTagOf } from './lib/jsxControls.mjs'

const { describe, it } = process.env.NODE_TEST_CONTEXT ? await import('node:test') : vitest
const { expect } = vitest
const ROOT = fileURLToPath(new URL('../', import.meta.url))
const tailwindConfig = loadConfig(path.join(ROOT, 'tailwind.config.ts'))
const SHADOWS = [
  ['timeline/TimelineTransitionPicker.tsx', 'shadow-nomi-lg', '--nomi-shadow-lg'],
  ['preview/EditingLayoutMenu.tsx', 'shadow-workbench-pop', '--workbench-shadow-pop'],
  ['preview/PreviewControlBar.tsx', 'shadow-workbench-pop', '--workbench-shadow-pop'],
  ['preview/TimelinePreview.tsx', 'shadow-workbench-md', '--workbench-shadow-md'],
]
const TEXT_ACTIONS = [
  ['ui/app-shell/UpdateDialog.tsx', 'updateReminder.dialog.reopenDownload'],
  ['ui/community/FeedbackButton.tsx', 'generationCommon.error.feedback'],
  ['ui/community/FeedbackReportCard.tsx', 'feedbackReport.view'],
  ['workbench/generationCanvas/nodes/NodePromptAssistNotice.tsx', 'creationAi.noTextModel.settings'],
  ['workbench/library/WorkflowLibraryContent.tsx', 'libraries.workflow.deleteAria'],
]

// 用真实消费点喂给 Tailwind 3。只看配置或选择器是否存在，查不出阴影被编成颜色。
const content = [
  ...SHADOWS.map(([file]) => path.join(ROOT, 'src/workbench', file)),
  path.join(ROOT, 'src/design/actions.tsx'),
]
const { root } = await postcss([tailwindcss({ ...tailwindConfig, content })])
  .process('@tailwind base; @tailwind utilities;', { from: undefined })

function declarations(selector) {
  const values = {}
  root.walkRules(selector, (rule) => {
    rule.walkDecls(({ prop, value }) => { values[prop] = value })
  })
  return values
}

const base = declarations(':root')
const themes = ['light', 'dark'].map((mode) => [
  mode, { ...base, ...declarations(`:root[data-mantine-color-scheme="${mode}"]`) },
])

function resolveShadow(tokens, token, seen = new Set()) {
  expect(seen.has(token), `阴影变量循环引用 ${token}`).toBe(false)
  seen.add(token)
  const value = tokens[token]
  expect(value, token).toBeTruthy()
  const alias = /^var\((--[\w-]+)\)$/.exec(value)
  return alias ? resolveShadow(tokens, alias[1], seen) : value
}

describe('工作台阴影', () => {
  it('src 下没有会被 Tailwind 3 识别成阴影颜色的任意值', () => {
    const files = trackedFiles({ cwd: ROOT, roots: ['src'] })
    expect(files.filter((file) => fs.readFileSync(path.join(ROOT, file)).includes('shadow-[var(--'))).toEqual([])
  })

  for (const [file, utility, token] of SHADOWS) {
    it(`${file} 使用 ${utility} 并生成 box-shadow`, () => {
      expect(fs.readFileSync(path.join(ROOT, 'src/workbench', file), 'utf8')).toContain(utility)
      const rule = declarations(`.${utility}`)
      expect(rule['--tw-shadow']).toBe(`var(${token})`)
      expect(rule['box-shadow']).toContain('var(--tw-shadow)')
    })
  }

  for (const [mode, tokens] of themes) {
    for (const token of new Set(SHADOWS.map(([, , token]) => token))) {
      it(`${mode} 模式 ${token} 的每层阴影都有偏移、模糊和颜色`, () => {
        const shadow = resolveShadow(tokens, token)
        expect(shadow).not.toBe('none')
        for (const layer of postcss.list.comma(shadow)) {
          const [x, y, blur, color] = postcss.list.space(layer)
          expect(x).toMatch(/^(?:0|-?\d+px)$/)
          expect(y).toMatch(/^(?:0|-?\d+px)$/)
          expect(blur).toMatch(/^[1-9]\d*px$/)
          expect(parseOklchLiteral(color)).not.toBeNull()
        }
      })
    }
  }
})

// 同一文件里有其他按钮。用可见文案或 aria-label 锁定动作，再检查它自己的标签和属性。
function actionsForKey(file, key) {
  const text = fs.readFileSync(path.join(ROOT, 'src', file), 'utf8')
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const actions = []
  function visit(node) {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const attr = (name) => jsxAttrsOf(node).properties.find((p) =>
        ts.isJsxAttribute(p) && p.name.getText() === name,
      )?.initializer
      if (i18nKeyOf(attr('aria-label')) === key || node.children?.some((child) => i18nKeyOf(child) === key)) {
        actions.push({ tag: jsxTagOf(node), variant: attr('variant')?.text, className: attr('className')?.getText() ?? '' })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return actions
}

function luminance(value) {
  const [r, g, b] = oklchToSrgb(parseOklchLiteral(value)).map((v) =>
    v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
  )
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

describe('编译后的正文字体和文字次动作', () => {
  it('正文字栈首选随应用打包的 Inter Variable', () => {
    expect(base['--nomi-font-sans']).toMatch(/^"Inter Variable",/)
  })

  it('body 直接使用同一份正文字栈', () => {
    expect(declarations('body')['font-family']).toBe('var(--nomi-font-sans)')
  })

  for (const [file, key] of TEXT_ACTIONS) {
    it(`${file} 的 ${key} 使用 WorkbenchButton 的 text 变体`, () => {
      const actions = actionsForKey(file, key)
      expect(actions).toHaveLength(1)
      expect(actions[0]).toMatchObject({ tag: 'WorkbenchButton', variant: 'text' })
      expect(actions[0].className).not.toMatch(/\b(?:border-0|bg-transparent)\b/)
    })
  }

  it('text-nomi-ink-60 编译后的文字颜色引用 ink-60', () => {
    expect(declarations('.text-nomi-ink-60').color).toContain('var(--nomi-ink-60)')
  })

  for (const [mode, tokens] of themes) {
    it(`${mode} 模式 ink-60 在纸面上的对比度至少为 4.5:1`, () => {
      const ink = luminance(tokens['--nomi-ink-60'])
      const paper = luminance(tokens['--nomi-paper'])
      expect((Math.max(ink, paper) + 0.05) / (Math.min(ink, paper) + 0.05)).toBeGreaterThanOrEqual(4.5)
    })
  }
})
