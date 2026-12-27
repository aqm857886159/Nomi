import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import { relatedTests } from './pre-push-related-tests.mjs'

/** 建一个只有这些文件的仓库，按上限 3 挑一次。 */
function select(files, changed) {
  const root = makeTempDir('nomi-related-imports-')
  try {
    for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
    for (const [name, source] of Object.entries(files)) {
      const file = path.join(root, name)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, source)
    }
    execFileSync('git', ['init', '--quiet'], { cwd: root })
    execFileSync('git', ['add', '.'], { cwd: root })
    return relatedTests(changed, { root, maxFiles: 3 })
  } finally {
    vi.unstubAllEnvs()
    cleanupTestTemp(root)
  }
}

it('keeps changed tests and MJS named importers of changed TS ahead of text matches under the cap', () => {
  const selection = select({
    'src/api.ts': 'export const kept = 1',
    'tests/api.ts': 'export const removed = 1',
    'tests/a.test.mjs': "const example = '../src/api'\nimport { removed } from './api.ts'",
    'tests/b.test.mjs': "// import { removed } from '../src/api'",
    'tests/changed.test.ts': 'export {}',
    'tests/y.node-test.mjs': "import { kept as local } from '../src/api.ts'",
    'tests/z.test.mjs': "import {\n  removed as previous,\n} from '../src/api'",
  }, ['src/api.ts', 'tests/changed.test.ts'])
  expect(selection.vitest).toEqual(['tests/changed.test.ts', 'tests/z.test.mjs'])
  expect(selection.node).toEqual(['tests/y.node-test.mjs'])
  expect(selection.truncated).toEqual(['tests/a.test.mjs', 'tests/b.test.mjs'])
})

it('测试里当字符串写着改动文件路径的也选中，旧路径（搬走、删掉）排在引用前面，不被上限截掉', () => {
  const selection = select({
    'src/ui/bar/Bar.tsx': '',
    'src/ui/bar/bar.css': '',
    'src/other/a.test.ts': "import { Bar } from '../ui/bar/Bar'",
    'src/other/b.test.ts': "import { Bar } from '../ui/bar/Bar'",
    'scripts/style.test.mjs': 'fs.readFileSync(`${root}/src/ui/bar/bar.css`)',
    'scripts/tokens.test.mjs': "const FILES = ['ui/bar/OldBar.tsx']", // #2462：名单从 src/ 起写，写着搬走前的路径
    'scripts/unrelated.test.mjs': "const FILES = ['ui/bar/OldBar.tsxx', './bar/bar.css']",
  }, ['src/ui/bar/Bar.tsx', 'src/ui/bar/OldBar.tsx', 'src/ui/bar/bar.css'])
  expect(selection.vitest).toEqual(['scripts/tokens.test.mjs', 'scripts/style.test.mjs', 'src/other/a.test.ts'])
  expect(selection.truncated).toEqual(['src/other/b.test.ts'])
})
