import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { judgeRequestCarriesSkill, judgeReadChineseReference, selfTestJudges } from './agent-skill-ingest-judge.mjs'

const source = readFileSync(new URL('../../skills/seedance-2-prompt-guide/SKILL.md', import.meta.url), 'utf8')
const [, frontmatter, ...sections] = source.split(/^---\s*$/m)
const body = sections.join('\n')
const fromPost = text => judgeRequestCarriesSkill([{ method: 'POST', body: { text } }]).ok

test('the pinned Seedance guide body reaches the model, a menu description alone is insufficient', () => {
  assert.equal(fromPost(body), true)
  assert.equal(fromPost(frontmatter), false)
  assert.doesNotThrow(selfTestJudges)
})

test('the model must actually call read for all the guide references in the current lesson', () => {
  const files = [...new Set([...body.matchAll(/^- `(references\/[\w.-]+\.md)`/gm)].map(match => match[1]))]
  assert.ok(files.length > 1)
  const reads = files.map(path => ({ name: 'read', arguments: { path: `skills/seedance-2-prompt-guide/${path}` } }))
  assert.equal(judgeReadChineseReference(reads).ok, true)
  assert.equal(judgeReadChineseReference(reads.slice(1)).ok, false)
  assert.equal(judgeReadChineseReference(reads.map(call => ({ ...call, name: 'search_library' }))).ok, false)
})
