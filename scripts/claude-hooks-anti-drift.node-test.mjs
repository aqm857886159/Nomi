import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { makeTempDir } from './_test-temp.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const completionHook = path.join(repoRoot, 'scripts/claude-hooks/completion-check.sh')
const modelDocHook = path.join(repoRoot, 'scripts/claude-hooks/model-doc-check.sh')

function runCompletionHook(transcriptLines) {
  const dir = makeTempDir('nomi-completion-hook-')
  const transcriptPath = path.join(dir, 'transcript.jsonl')
  fs.writeFileSync(transcriptPath, `${transcriptLines.map((line) => JSON.stringify(line)).join('\n')}\n`)
  const result = spawnSync('bash', [completionHook], {
    input: JSON.stringify({ transcript_path: transcriptPath }),
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout.trim() ? JSON.parse(result.stdout) : null
}

function runModelDocHook(filePath) {
  const result = spawnSync('bash', [modelDocHook], {
    input: JSON.stringify({ tool_input: { file_path: filePath } }),
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout.trim() ? JSON.parse(result.stdout) : null
}

test('completion-check.sh：改了 .tsx 界面时，仅写「单测覆盖 / E2E 覆盖」不能豁免截图眼见；Read 截图后放行', () => {
  const editTsx = { role: 'assistant', content: [{ type: 'tool_use', name: 'Edit', input: { file_path: 'src/ui/Card.tsx' } }] }
  const claimTestOnly = { role: 'assistant', content: [{ type: 'text', text: '已修复，单测覆盖全绿。' }] }

  const blocked = runCompletionHook([editTsx, claimTestOnly])
  assert.equal(blocked?.decision, 'block')
  assert.match(blocked?.reason ?? '', /\.tsx/)

  const withShot = runCompletionHook([
    editTsx,
    { role: 'assistant', content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'tests/ux/shots/card.png' } }] },
    claimTestOnly,
  ])
  assert.equal(withShot, null)

  // 正例：仅改后端 .ts 且明说单测覆盖 → 放行；或明确声明纯内部重构 → 放行
  const editBackend = { role: 'assistant', content: [{ type: 'tool_use', name: 'Edit', input: { file_path: 'electron/catalog/store.ts' } }] }
  assert.equal(runCompletionHook([editBackend, claimTestOnly]), null)
  assert.equal(runCompletionHook([editTsx, { role: 'assistant', content: [{ type: 'text', text: '已完成纯内部整理，暂缓走查。' }] }]), null)
})

test('model-doc-check.sh：修改 electron/shared/modelArchetypes/ 下原型文件触发 R5.1 提示，基础设施与测试不触发', () => {
  const hit = runModelDocHook('/repo/electron/shared/modelArchetypes/flux3.ts')
  assert.match(hit?.hookSpecificOutput?.additionalContext ?? '', /R5\.1/)

  const missInfra = runModelDocHook('/repo/electron/catalog/catalogStore.ts')
  assert.equal(missInfra, null)

  const missTest = runModelDocHook('/repo/electron/shared/modelArchetypes/builtInCatalog.test.ts')
  assert.equal(missTest, null)
})
