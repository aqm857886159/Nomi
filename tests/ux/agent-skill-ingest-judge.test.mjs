import { expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { judgeRequestCarriesSkill, judgeReadChineseReference, selfTestJudges } from './agent-skill-ingest-judge.mjs'

const source = readFileSync(new URL('../../skills/seedance-2-prompt-guide/SKILL.md', import.meta.url), 'utf8')
const [, frontmatter, ...sections] = source.split(/^---\s*$/m)
const body = sections.join('\n')
const fromPost = text => judgeRequestCarriesSkill([{ method: 'POST', body: { text } }]).ok

test('the pinned Seedance guide body reaches the model, a menu description alone is insufficient', () => {
  expect(fromPost(body)).toBe(true)
  expect(fromPost(frontmatter)).toBe(false)
  expect(selfTestJudges).not.toThrow()
})

test('the model must actually call read for all the guide references in the current lesson', () => {
  const files = [...new Set([...body.matchAll(/^- `(references\/[\w.-]+\.md)`/gm)].map(match => match[1]))]
  expect(files.length).toBeGreaterThan(1)
  const reads = files.map(path => ({ name: 'read', arguments: { path: `skills/seedance-2-prompt-guide/${path}` } }))
  expect(judgeReadChineseReference(reads).ok).toBe(true)
  expect(judgeReadChineseReference(reads.slice(1)).ok).toBe(false)
  expect(judgeReadChineseReference(reads.map(call => ({ ...call, name: 'search_library' }))).ok).toBe(false)
})
