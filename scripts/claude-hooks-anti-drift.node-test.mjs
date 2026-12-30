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

test('钩子只引用现行规则，保留计划目录触发与模型指纹数据', () => {
  const hooks = path.join(repoRoot, 'scripts/claude-hooks')
  const session = path.join(repoRoot, 'scripts/daily-radar-session.mjs')
  const fingerprint = 'docs/research/model-radar/doc-fingerprints.json'
  assert.ok(fs.statSync(path.join(repoRoot, fingerprint)).isFile())
  const files = fs.readdirSync(hooks).filter(name => name.endsWith('.sh')).map(name => path.join(hooks, name))
  for (const file of [...files, session]) {
    const source = fs.readFileSync(file, 'utf8')
    // *.md 描述匹配范围，不能将它当作具体文件。
    assert.doesNotMatch(source, /docs\/plan\/[^\s*]+\.md\b/, path.basename(file))
    const refs = source.match(/docs\/research\/[\w./-]*/g) ?? []
    assert.deepEqual(refs, file === session ? [fingerprint] : [], path.basename(file))
  }
  const trigger = fs.readFileSync(path.join(hooks, 'stack-currency-check.sh'), 'utf8')
  assert.match(trigger, /^hit_plan\s*=\s*["']\/docs\/plan\/["'] in fp and fp\.endswith\(["']\.md["']\)/m)
})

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

function runModelDocHook(filePath, extra = {}, env = {}) {
  const result = spawnSync('bash', [modelDocHook], {
    input: JSON.stringify({ tool_input: { file_path: filePath }, ...extra }),
    env: { ...process.env, ...env },
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout.trim() ? JSON.parse(result.stdout) : null
}

test('model-doc-check.sh：按 session_id + 文件去重，不重复提示', () => {
  const project = makeTempDir('nomi-model-doc-dedupe-')
  const first = runModelDocHook('/repo/electron/shared/modelArchetypes/flux3.ts', { session_id: 's1' }, { CLAUDE_PROJECT_DIR: project })
  assert.match(first?.hookSpecificOutput?.additionalContext ?? '', /R5\.1/)
  const second = runModelDocHook('/repo/electron/shared/modelArchetypes/flux3.ts', { session_id: 's1' }, { CLAUDE_PROJECT_DIR: project })
  assert.equal(second, null)
  const otherFile = runModelDocHook('/repo/electron/shared/modelArchetypes/kling.ts', { session_id: 's1' }, { CLAUDE_PROJECT_DIR: project })
  assert.match(otherFile?.hookSpecificOutput?.additionalContext ?? '', /R5\.1/)
})

test('stack-currency-check.sh：引用 R5.1 / R5.4 而非 R3，并按 session_id + 目标去重', () => {
  const hook = path.join(repoRoot, 'scripts/claude-hooks/stack-currency-check.sh')
  const project = makeTempDir('nomi-stack-dedupe-')
  const call = (fp, sid = 's1') => {
    const r = spawnSync('bash', [hook], {
      input: JSON.stringify({ session_id: sid, tool_input: { file_path: fp } }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: project },
      encoding: 'utf8',
    })
    assert.equal(r.status, 0, r.stderr)
    return r.stdout.trim() ? JSON.parse(r.stdout) : null
  }
  const first = call('/repo/package.json')
  const ctx = first?.hookSpecificOutput?.additionalContext ?? ''
  assert.match(ctx, /R5\.1 \/ R5\.4/)
  assert.doesNotMatch(ctx, /（R3）/)
  assert.equal(call('/repo/package.json'), null)
})

test('daily-radar.sh：worker subagent（agent_id / agent_type / CLAUDE_SUBAGENT）静默跳过', () => {
  const hook = path.join(repoRoot, 'scripts/claude-hooks/daily-radar.sh')
  const r1 = spawnSync('bash', [hook], { input: JSON.stringify({ agent_id: 'a1' }), encoding: 'utf8' })
  assert.equal(r1.status, 0)
  assert.equal(r1.stdout, '')
  const r2 = spawnSync('bash', [hook], { input: '{}', env: { ...process.env, CLAUDE_SUBAGENT: '1' }, encoding: 'utf8' })
  assert.equal(r2.status, 0)
  assert.equal(r2.stdout, '')
})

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

test('图片、音频、文本能力文件都触发模型文档检查', () => {
  for (const file of ['imageCapabilities/model.ts', 'audioCapabilities/model.ts', 'textModelCapabilities.ts']) {
    const hit = runModelDocHook('/repo/electron/shared/' + file)
    assert.match(hit?.hookSpecificOutput?.additionalContext ?? '', /R5\.1/)
  }
})

test('自动压缩保留用户消息，过滤四种现行提醒，手动压缩不写卡', () => {
  const root = makeTempDir('nomi-handoff-')
  const transcript = path.join(root, 'session log.jsonl')
  const card = path.join(root, '.claude/handoff/latest.md')
  const messages = ['【接模型】', '【先查别人】', '【反复修】', '【派工】', '继续上次工作']
  fs.writeFileSync(transcript, messages.map(content => JSON.stringify({ role: 'user', content })).join('\n'))
  for (const trigger of ['manual', 'auto']) {
    const result = spawnSync('bash', [path.join(repoRoot, 'scripts/claude-hooks/handoff-write.sh')], {
      env: { ...process.env, CLAUDE_PROJECT_DIR: root },
      input: JSON.stringify({ trigger, transcript_path: transcript }),
    })
    assert.equal(result.status, 0)
    assert.equal(fs.existsSync(card), trigger === 'auto')
  }
  const text = fs.readFileSync(card, 'utf8')
  assert.match(text, /继续上次工作/)
  assert.doesNotMatch(text, /【/)
})
