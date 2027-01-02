// 门岗自证：手抄的输入框选择器、自己问组字、文字框里直接比 Enter，三种写法都必须红；经主人必绿。
import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

import { TEXT_ENTRY_SELECTORS } from './text-entry-owner.mjs'

const linter = new ESLint({
  overrideConfigFile: true,
  overrideConfig: {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: { 'no-restricted-syntax': ['error', ...TEXT_ENTRY_SELECTORS] },
  },
})
const hits = async (source) => (await linter.lintText(source, { filePath: 'probe.tsx' }))[0].messages.length

describe('键打给谁只有一个主人', () => {
  it.each([
    "target.closest('input, textarea, select')",
    'target.isContentEditable',
    'if (event.nativeEvent.isComposing) commit()',
    'if (event.keyCode === 229) commit()',
    "const a = <input onKeyDown={(e) => { if (e.key === 'Enter') commit() }} />",
  ])('必红：%s', async (source) => { expect(await hits(source)).toBeGreaterThan(0) })

  it.each([
    'isShortcutTextTarget(target)',
    'if (isImeComposing(event)) return',
    "const a = <input onKeyDown={(e) => { if (textEntryKey(e) === 'submit') commit() }} />",
    "const a = <div onKeyDown={(e) => { if (e.key === 'Enter') open() }} />",
  ])('必绿：%s', async (source) => { expect(await hits(source)).toBe(0) })
})
