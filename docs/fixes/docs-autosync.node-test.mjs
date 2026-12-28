import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, URL } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))

test('no workflow runs the document repair writer or publishes the former docs PR', () => {
  const dir = path.join(root, '.github/workflows')
  const workflows = fs.readdirSync(dir).filter((file) => /\.ya?ml$/i.test(file))
  assert.ok(workflows.includes('quality-gate.yml'))
  for (const file of workflows) {
    assert.doesNotMatch(file, /^docs-autosync\.ya?ml$/i)
    const source = fs.readFileSync(path.join(dir, file), 'utf8')
    assert.doesNotMatch(source, /repair-doc-gates\.mjs|docs\/autosync\b|chore\(docs-gates\): auto-sync/i, file)
  }
})

test('authors can still generate, inspect and verify the delivery ledger locally', () => {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.equal(scripts['gen:ledger'], 'node ./scripts/build-delivery-ledger.mjs')
  assert.equal(scripts['ledger:brief'], 'node ./scripts/build-delivery-ledger.mjs --brief')
  assert.equal(scripts['check:ledger'], 'node --test ./scripts/build-delivery-ledger.node-test.mjs && node ./scripts/build-delivery-ledger.mjs --check')
})
