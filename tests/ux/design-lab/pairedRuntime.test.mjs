import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'vitest'
import { makeTempDir } from '../../../scripts/_test-temp.mjs'
import { preparedLab, runtimePaths } from './pairedRuntime.mjs'

function write(root, file, value) {
  const target = path.join(root, file)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, value)
}

test('pack only the requested pnpm links and their dependency closure', () => {
  const root = fs.realpathSync(makeTempDir('lab-pnpm-'))
  const module = name => path.join(root, 'node_modules/.pnpm', name, 'node_modules')
  const link = (target, file) => {
    fs.mkdirSync(target, { recursive: true })
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.symlinkSync(target, file, process.platform === 'win32' ? 'junction' : 'dir')
  }
  const runner = path.join(module('runner'), 'runner')
  link(runner, path.join(root, 'node_modules/runner'))
  link(path.join(module('engine'), '@app/engine'), path.join(module('runner'), '@app/engine'))
  link(runner, path.join(module('engine'), 'runner'))
  write(root, 'node_modules/.pnpm/unrelated/index.js', 'not requested')
  assert.deepEqual(runtimePaths(root, ['runner']), [
    'node_modules/.pnpm/engine', 'node_modules/.pnpm/runner', 'node_modules/runner',
  ])
  link(path.join(root, 'outside'), path.join(module('runner'), 'escape'))
  assert.throws(() => runtimePaths(root, ['runner']), /isolated pnpm/)
})

test('a shared bundle must match its source, lock and archive bytes', () => {
  const root = makeTempDir('lab-package-')
  const source = path.join(root, 'build'), target = path.join(root, 'capture')
  const sha = 'a'.repeat(40)
  const file = '.tmp/design-lab-bundle/design-lab.html'
  write(source, file, '<p>唯一一份</p>')
  write(source, 'pnpm-lock.yaml', 'same')
  const stage = preparedLab(root)
  stage.saveBundle(source, sha)
  const capture = preparedLab(root, JSON.parse(JSON.stringify(stage.hashes)))
  write(target, 'pnpm-lock.yaml', 'changed')
  assert.throws(() => capture.restoreBundle(target, sha), /Unverified lab artifact/)
  write(target, 'pnpm-lock.yaml', 'same')
  assert.throws(() => capture.restoreBundle(target, 'b'.repeat(40)), /Unverified lab artifact/)
  assert.throws(() => capture.restoreBundle(target, '../escape'), /full lab revision/)
  capture.restoreBundle(target, sha)
  assert.equal(fs.readFileSync(path.join(target, file), 'utf8'), '<p>唯一一份</p>')
  const archive = path.join(root, 'outputs/lab-prepared', Object.keys(stage.hashes)[0])
  fs.appendFileSync(archive, 'altered')
  assert.throws(() => capture.restoreBundle(target, sha), /Unverified lab artifact/)
  fs.unlinkSync(archive)
  assert.throws(() => capture.restoreBundle(target, sha), /ENOENT/)
})
