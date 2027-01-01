import { makeTempDir } from './_test-temp.mjs'
import { gateSpawnOptions } from './lib/gateProcess.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const checker = fileURLToPath(new URL('./check-vocabularies.mjs', import.meta.url))

export function makeFixture(files) {
  const root = makeTempDir('nomi-vocabularies-')
  for (const [relativePath, contents] of Object.entries(files)) {
    const target = path.join(root, relativePath)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, contents)
  }
  return { root }
}

export function runChecker({ root }, base) {
  return spawnSync(process.execPath, [checker], {
    ...gateSpawnOptions(root, { VOCAB_BASE_REF: base }),
    encoding: 'utf8',
  })
}

export function cleanup(fixture) {
  fs.rmSync(fixture.root, { recursive: true, force: true })
}

export function git(root, ...args) {
  const result = spawnSync('git', args, { ...gateSpawnOptions(root, {}), encoding: 'utf8' })
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
  return result.stdout.trim()
}
