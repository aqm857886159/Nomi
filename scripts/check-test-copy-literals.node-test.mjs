// 测试抄文案门岗的自测：先证明会红，再证明不误报，再证明棘轮只减不增。
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { require as tsxRequire } from 'tsx/cjs/api'
import { makeTempDir } from './_test-temp.mjs'
import { buildCopyIndex, isSentence, regressionsAgainst, SAVED_BY_OLD_RELEASE, scanMachineJargon, scanSource, tightenBaseline } from './check-test-copy-literals.mjs'

const index = buildCopyIndex([
  ['', { project: { createBlank: '新建空白项目', saved: 'Saved · Not verified yet', count: '将生成 {{count}} 段文本，放进画布' } }],
  ['desktop:', { 'outbound.blocked': '这次生成**没有发出去**：{{host}} 被拦下' }],
])

test('会红：断言值、定位器名字、正则备选、模板静态段、主进程文案', () => {
  const source = [
    "expect(label).toBe('新建空白项目')",
    'await page.getByRole("button", { name: "Saved · Not verified yet" }).click()',
    'expect(text).toMatch(/旧说法|新建空白项目/)',
    'const line = `将生成 ${count} 段文本，放进画布`',
    "expect(text).toContain('这次生成没有发出去：')",
  ].join('\n')
  const hits = scanSource(source, index)
  assert.deepEqual(hits.map((hit) => [hit.line, hit.key]), [
    [1, 'project.createBlank'],
    [2, 'project.saved'],
    [3, 'project.createBlank'],
    [4, 'project.count'],
    [5, 'desktop:outbound.blocked'],
  ])
})

test('不误报：按键取值、describe / it 标题、注释、短词、不在词典里的句子', () => {
  const source = [
    "expect(label).toBe(uiText('zh-CN', 'project.createBlank'))",
    "describe('新建空白项目', () => {",
    "  it('新建空白项目', () => {})",
    "  test.each([1])('新建空白项目', () => {})",
    "// expect(label).toBe('新建空白项目')",
    "expect(x).toBe('设置')",
    "expect(x).toBe('这一句词典里没有')",
  ].join('\n')
  assert.deepEqual(scanSource(source, index), [])
})

test('够长才算一句文案', () => {
  assert.equal(isSentence('新建空白项目'), true)
  assert.equal(isSentence('设置'), false)
  assert.equal(isSentence('Generate this one'), true)
  assert.equal(isSentence('Settings'), false)
})

test('棘轮：变多、新文件都红；持平、变少不红', () => {
  const baseline = { 'a.test.ts': 2, 'b.test.ts': 1 }
  assert.deepEqual(regressionsAgainst(new Map([['a.test.ts', 2], ['b.test.ts', 0]]), baseline), [])
  assert.deepEqual(regressionsAgainst(new Map([['a.test.ts', 3]]), baseline).map((entry) => entry.file), ['a.test.ts'])
  assert.deepEqual(regressionsAgainst(new Map([['c.walk.mjs', 1]]), baseline).map((entry) => [entry.file, entry.allowed]), [['c.walk.mjs', 0]])
})

test('收紧基线只减不增：有文件变多就拒绝，降到 0 的条目清掉', () => {
  const baseline = { 'a.test.ts': 2, 'b.test.ts': 1 }
  assert.equal(tightenBaseline(new Map([['a.test.ts', 3]]), baseline).ok, false)
  assert.deepEqual(tightenBaseline(new Map([['a.test.ts', 1]]), baseline), { ok: true, next: { 'a.test.ts': 1 } })
})

test('机器术语门岗会红：拦住内部工具名、stdio、.nomi/、fake-ip、BaseURL 与退役旧词', () => {
  const dirty = [
    ['', {
      a: '调用 add_anchors 建卡',
      b: '复制 stdio 配置',
      c: '检查 .nomi/project.json',
      d: 'fake-ip 本地代理',
      e: '接入地址（BaseURL）',
      f: '只返回 JSON 格式',
      g: '参考卡定妆照已出',
      h: '打开安全深链查看轨迹',
    }],
  ]
  const hits = scanMachineJargon(dirty)
  assert.equal(hits.length, 8)
  assert.deepEqual(
    hits.map((hit) => hit.ruleId),
    ['agent-tool-name', 'transport-jargon', 'internal-dot-nomi-path', 'network-dev-jargon', 'network-dev-jargon', 'transport-jargon', 'retired-manga-term', 'developer-jargon'],
  )
})

test('机器术语门岗不误报：面向创作者的正常人话全部放行', () => {
  const clean = [
    ['', {
      a: '在画布上新增产品/道具、角色、场景或风格参考卡',
      b: '复制接入配置给任意支持 MCP 的助手',
      c: '保存在当前项目文件夹中',
      d: '接入地址',
      e: '参考样图好了——过目后开始生成',
      f: '查看记录',
      g: '接入地址 {{baseUrl}}',
    }],
  ]
  assert.deepEqual(scanMachineJargon(clean), [])
})

test('提交那一刻就红：这次提交的测试抄了词典里的一句，钩子点名；没提交的不管；老项目样本只放过点了名的那几份', () => {
  const { resources } = tsxRequire('../src/i18n/resources.ts', import.meta.url)
  const [sentence] = [...buildCopyIndex([['', resources['zh-CN'].translation]]).keys()].filter((text) => /^\p{Script=Han}+$/u.test(text))
  const cwd = makeTempDir('nomi-copy-hook-')
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
  const git = (...args) => execFileSync('git', args, { cwd, env })
  const write = (rel, text) => { fs.mkdirSync(path.join(cwd, path.dirname(rel)), { recursive: true }); fs.writeFileSync(path.join(cwd, rel), text) }
  const commit = () => spawnSync(process.execPath, [fileURLToPath(new URL('./git-hook.mjs', import.meta.url)), 'pre-commit'], { cwd, env, encoding: 'utf8' })
  git('init', '-q')
  write('src/copied.test.ts', `expect(label).toBe('${sentence}')\n`)
  write('src/clean.test.ts', "expect(label).toBe(uiText('zh-CN', 'project.saved'))\n")
  for (const saved of SAVED_BY_OLD_RELEASE) write(saved, JSON.stringify({ name: sentence }))
  git('add', 'src/clean.test.ts', ...SAVED_BY_OLD_RELEASE)
  assert.equal(commit().status, 0)
  write('tests/fixtures/old-user-data/projects/v0.1.0/project.json', JSON.stringify({ name: sentence }))
  git('add', 'src/copied.test.ts', 'tests/fixtures')
  const red = commit()
  assert.equal(red.status, 1)
  assert.match(red.stdout + red.stderr, /src\/copied\.test\.ts/)
  assert.match(red.stdout + red.stderr, /projects\/v0\.1\.0\/project\.json/)
})
