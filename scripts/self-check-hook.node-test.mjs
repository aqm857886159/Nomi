#!/usr/bin/env node
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
// 每轮注入（self-check.sh）的行为测试：命中才说、一次一条且不超过两行、同一会话不重说、指向的文件真实存在。
//
// 为什么要测：关键词块静默失效（比如 hook 读不到用户消息）时，一切照常退出 0、只是什么也没注入——和旧版
// 只读未文档化的 CLAUDE_USER_PROMPT 环境变量的情形一模一样。所以这里真起 hook、喂官方形状的 stdin JSON。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const HOOK = path.join(repo, 'scripts', 'claude-hooks', 'self-check.sh')
const emptyProject = makeTempDir('nomi-selfcheck-')

const call = (prompt, project = emptyProject, extra = {}) => spawnSync('bash', [HOOK], {
  input: Buffer.from(JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt, ...extra }), 'utf8'),
  env: { ...process.env, CLAUDE_PROJECT_DIR: project, CLAUDE_USER_PROMPT: '' },
  encoding: 'utf8',
})
const inject = (prompt) => call(prompt).stdout
const CASES = [
  ['src/workbench/foo.tsx 又坏了，第 3 轮', '【反复修】'],
  ['派工改 src/workbench/foo.tsx', '【派工】'],
  ['接入模型时按官方能力列全', '【接模型】'],
  ['想引入一个新框架 SDK', '【先查别人】'],
  ['改 electron/agentLane/ 里的会话恢复', '【先查别人】'],
  ['这个又坏了，再修一轮', '【反复修】'],
  ['已经是第五轮了还是不对', '【反复修】'],
  ['派工给子 agent 做', '【派工】'],
]

describe('命中才说，一次一条，不超过两行', () => {
  for (const [prompt, expected] of CASES) {
    test(`「${prompt}」→ ${expected}`, () => {
      const out = inject(prompt)
      assert.ok(out.startsWith(expected), out)
      assert.equal(out.trimEnd().split('\n').length <= 2, true, out)
    })
  }
  test('根目录不触发依赖调研', () => assert.equal(inject('改 src/workbench/foo.tsx'), ''))
  test('同时命中几类也只给一条', () => {
    const out = inject('接入模型用新框架 SDK，派工给子 agent，已经第 3 轮')
    assert.equal((out.match(/【/g) ?? []).length, 1, out)
  })
  test('中性消息、开工页已经写着的话题、泛词都不说', () => {
    for (const prompt of ['你好，今天天气怎么样', '有个 bug 要修', '准备合并这个 PR', '这个设计重做一下', '这是第 2 轮', 'check src', 'description']) assert.equal(inject(prompt), '', prompt)
  })
  test('指向的文件都在仓库里', () => {
    for (const [prompt] of CASES) {
      for (const [, rel] of inject(prompt).matchAll(/((?:docs|scripts)\/[\w./-]+\.(?:md|json|mjs))/g)) assert.ok(fs.existsSync(path.join(repo, rel)), rel)
    }
  })
})

describe('自动化信封与坏输入静默', () => {
  test('空 / 坏 JSON 退出 0 不说话', () => {
    for (const input of ['', '{not json']) {
      const res = spawnSync('bash', [HOOK], { input: Buffer.from(input), env: { ...process.env, CLAUDE_PROJECT_DIR: emptyProject, CLAUDE_USER_PROMPT: '' }, encoding: 'utf8' })
      assert.equal(res.status, 0, input)
      assert.equal(res.stdout, '', input)
    }
  })
  test('固定外层信封跳过；像人话的照常提醒', () => {
    assert.equal(inject('<task-notification>派工完成</task-notification>'), '')
    assert.equal(inject('[Message] timestamp=2026-12-24T00:00:00Z 派工'), '')
    assert.match(inject('请检查 <task-notification> 解析，再派工'), /【派工】/)
  })
})

describe('同一会话不重说；命中记到本机统计', () => {
  test('说过的不再说，别的照说；换会话重新说', () => {
    const project = makeTempDir('nomi-selfcheck-dedupe-')
    const s1 = { session_id: 's1' }
    assert.match(call('派工', project, s1).stdout, /【派工】/)
    assert.equal(call('再派工', project, s1).stdout, '')
    assert.match(call('派工时接入模型', project, s1).stdout, /【接模型】/)
    assert.match(call('派工', project, { session_id: 's2' }).stdout, /【派工】/)
    const lines = fs.readFileSync(path.join(project, '.claude', 'self-check-hits.log'), 'utf8').trim().split('\n')
    assert.deepEqual(lines.map((line) => line.split('|')[1]), ['dispatch', 'model-integration', 'dispatch'])
    cleanupTestTemp(project)
  })
  test('核心依赖区目录从 framework-boundaries.json 读', () => {
    const project = makeTempDir('nomi-selfcheck-fb-')
    fs.mkdirSync(path.join(project, 'docs', 'engineering'), { recursive: true })
    fs.writeFileSync(path.join(project, 'docs', 'engineering', 'framework-boundaries.json'), JSON.stringify({
      frameworks: [{ id: 'f', capabilities: [{ id: 'c', scope: ['electron/customSdk/', 'electron/customSdk/sub/'] }] }],
    }))
    const out = call('改 electron/customSdk/adapter.ts', project).stdout
    assert.match(out, /electron\/customSdk\//)
    assert.doesNotMatch(out, /electron\/customSdk\/sub\//)
    cleanupTestTemp(project)
  })
})
