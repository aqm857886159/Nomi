// 「用例 / 钩子不许设比 vitest 全局更短的超时」这条 ESLint 规则的两条保险：
// ① eslint.config.mjs 里的下限与 vitest.config.ts 的 testTimeout / hookTimeout 同值（改一边忘了另一边就红）；
// ② 规则真的接在测试文件上：更短的超时报错，等于全局 / 不传不报。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

import { COLD_IMPORT_BASELINE_PATH, VITEST_TIMEOUT_FLOOR_MS } from '../eslint.config.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

describe('vitest timeout floor', () => {
  it('ESLint 下限与 vitest.config.ts 的全局超时同值', () => {
    const config = fs.readFileSync(path.join(root, 'vitest.config.ts'), 'utf8')
    const read = (key) => Number(config.match(new RegExp(`\\b${key}:\\s*([\\d_]+)`))?.[1]?.replaceAll('_', ''))
    expect(read('testTimeout')).toBe(VITEST_TIMEOUT_FLOOR_MS)
    expect(read('hookTimeout')).toBe(VITEST_TIMEOUT_FLOOR_MS)
  })

  it('测试文件里更短的超时被拦，等于全局或不传不拦', async () => {
    const eslint = new ESLint({ cwd: root })
    const source = [
      "import { beforeAll, it, test } from 'vitest'",
      "it('short', async () => {}, 15_000)",
      "test.each([1])('short each %s', async () => {}, 5000)",
      "it('short option', async () => {}, { timeout: 10_000 })",
      "beforeAll(async () => {}, 20_000)",
      "it('floor', async () => {}, 30_000)",
      "it('default', async () => {})",
      '',
    ].join('\n')
    const [result] = await eslint.lintText(source, { filePath: path.join(root, 'electron', 'timeoutFloorProbe.test.ts') })
    const lines = result.messages.filter((m) => m.ruleId === 'no-restricted-syntax').map((m) => m.line)
    expect(lines).toEqual([2, 3, 4, 5])
  }, 60_000)
})

// 「用例体 / 钩子里不许 await import」这条规则的保险：
// ① 规则真的接在测试文件上（用例 / 钩子里的动态 import 报错；顶层静态 import、vi.mock 工厂、写了理由注释的不报）；
// ② 名单里每条有理由。
// 新冒出来的由 ESLint 守：名单外的测试文件一违规就红。改好了还留在名单里的不红，顺手删掉就行。
describe('test cold import ban', () => {
  it('用例体 / 钩子里的动态 import 被拦；静态 import、vi.mock 工厂、带理由的豁免不拦', async () => {
    const eslint = new ESLint({ cwd: root })
    const source = [
      "import { beforeEach, it, test, vi } from 'vitest'",
      "import { a } from './a'",
      "vi.mock('./b', async () => { const m = await import('./c'); return m })",
      "beforeEach(async () => {",
      "  const { b } = await import('./b')",
      '})',
      "it('x', async () => {",
      "  const { c } = await import('./c')",
      '})',
      "test.each([1])('y', async () => {",
      "  await import('./d')",
      '})',
      "it('restart', async () => {",
      "  // eslint-disable-next-line no-restricted-syntax -- 重启模拟",
      "  await import('./e')",
      '})',
      'void a',
      '',
    ].join('\n')
    const [result] = await eslint.lintText(source, { filePath: path.join(root, 'electron', 'coldImportProbe.test.ts') })
    const lines = result.messages.filter((m) => m.ruleId === 'no-restricted-syntax').map((m) => m.line)
    expect(lines).toEqual([5, 8, 11])
  }, 60_000)

  it('名单里每一条都写了理由', () => {
    const baseline = JSON.parse(fs.readFileSync(path.join(root, COLD_IMPORT_BASELINE_PATH), 'utf8')).files
    for (const reason of Object.values(baseline)) expect(typeof reason === 'string' && reason.length > 0).toBe(true)
  })
})
