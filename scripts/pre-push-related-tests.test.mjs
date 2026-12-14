import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import { relatedTests } from './pre-push-related-tests.mjs'

it('keeps changed tests and MJS named importers of changed TS ahead of text matches under the cap', () => {
  const root = makeTempDir('nomi-related-imports-')
  try {
    for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
    const files = {
      'src/api.ts': 'export const kept = 1',
      'tests/api.ts': 'export const removed = 1',
      'tests/a.test.mjs': "const example = '../src/api'\nimport { removed } from './api.ts'",
      'tests/b.test.mjs': "// import { removed } from '../src/api'",
      'tests/changed.test.ts': 'export {}',
      'tests/y.node-test.mjs': "import { kept as local } from '../src/api.ts'",
      'tests/z.test.mjs': "import {\n  removed as previous,\n} from '../src/api'",
    }
    for (const [name, source] of Object.entries(files)) {
      const file = path.join(root, name)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, source)
    }
    execFileSync('git', ['init', '--quiet'], { cwd: root })
    execFileSync('git', ['add', '.'], { cwd: root })
    const selection = relatedTests(['src/api.ts', 'tests/changed.test.ts'], { root, maxFiles: 3 })
    expect(selection.vitest).toEqual(['tests/changed.test.ts', 'tests/z.test.mjs'])
    expect(selection.node).toEqual(['tests/y.node-test.mjs'])
    expect(selection.truncated).toBe(2)
  } finally {
    vi.unstubAllEnvs()
    cleanupTestTemp(root)
  }
})
