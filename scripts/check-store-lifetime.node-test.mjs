import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { makeTempDir } from './_test-temp.mjs'

test('project cleanup needs both a callable declaration and registry dispatch in the release function', () => {
  const root = makeTempDir('lifetime')
  const script = 'scripts/check-store-lifetime.mjs'
  mkdirSync(path.join(root, 'scripts'))
  mkdirSync(path.join(root, 'src/workbench/project'), { recursive: true })
  symlinkSync(path.resolve('node_modules'), path.join(root, 'node_modules'), 'junction')
  copyFileSync(script, path.join(root, script))
  const loop = 'for (const item of storeLifetimeRegistry()) item.releaseProject?.()'
  function check(handler, body) {
    writeFileSync(path.join(root, 'src/example.ts'), `
      import { create } from 'zustand'
      const useDemo = create(() => ({ pending: false }))
      declareStoreLifetime({ store: 'useDemo', fields: { pending: 'project' }, releaseProject: ${handler} })
    `)
    writeFileSync(path.join(root, 'src/workbench/project/releaseWorkbenchProjectSession.ts'), `
      import { storeLifetimeRegistry } from './storeLifetime'
      export function releaseWorkbenchProjectRuntimeState() { ${body}\n }
    `)
    return spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8' })
  }
  const release = '() => useDemo.getState().clear()'
  const ok = check(release, loop)
  assert.equal(ok.status, 0, ok.stderr)
  assert.match(check('undefined', loop).stderr, /releaseProject/)
  for (const body of ['// ' + loop, 'storeLifetimeRegistry()', 'function unused() { ' + loop + ' }']) {
    assert.match(check(release, body).stderr, /storeLifetimeRegistry/)
  }
})
