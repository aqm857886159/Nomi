#!/usr/bin/env node
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
// 每轮注入（self-check.sh）的行为测试：常驻要小、关键词块命中才出现、注入里指向的文件都真实存在。
//
// 为什么要测：规则体系瘦身把 CLAUDE.md 里「只在特定场景才用」的段落搬走，保证它们「用到时一定加载」的唯一机制就是
// 这些关键词块。关键词块静默失效（比如 hook 读不到用户消息）时，一切照常退出 0、只是什么也没注入——和旧版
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

const inject = (prompt, env = {}) => spawnSync('bash', [HOOK], {
  input: Buffer.from(JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt }), 'utf8'),
  env: { ...process.env, CLAUDE_PROJECT_DIR: emptyProject, CLAUDE_USER_PROMPT: '', ...env },
  encoding: 'utf8',
}).stdout

const NEUTRAL = '你好，今天天气怎么样'

describe('常驻部分', () => {
  test('没命中任何关键词时只有那一小段（≤1000 字节，瘦身前是 2824）', () => {
    const out = inject(NEUTRAL)
    assert.match(out, /【动手前 · 到这三刻必停/)
    assert.ok(Buffer.byteLength(out, 'utf8') <= 1000, `常驻 ${Buffer.byteLength(out, 'utf8')} 字节`)
    for (const block of ['【设计卡】', '【设计流程】', '【画新面', '【先查别人', '【调研', '【改规则', '【报完成前', '【修根因', '【交付', '【命令全表】']) assert.doesNotMatch(out, new RegExp(block))
  })

  test('常驻段保留三刻和贯穿原则的锚点', () => {
    const out = inject(NEUTRAL)
    for (const anchor of ['P0', '谁做得最好', 'P5', 'design-card', 'P3', 'R13', 'R11/R22', 'P2', 'P1', 'RW']) assert.ok(out.includes(anchor), anchor)
  })

  // 2026-10-24 用户拍板「改成 CI 把关：推分支前本机只跑快检，完整门岗交给 CI」。③ 每轮都注入，
  // 它要是还写着「push 前跑完整 gates」，每个会话都会照旧在本机排队跑完整门岗——规矩改了、提醒没改，等于没改。
  test('③ push 前说的是「git 钩子跑快检、完整门岗以 CI 为准」，不再要求本机跑完整 gates', () => {
    const third = inject(NEUTRAL).split('\n').find((line) => line.startsWith('③'))
    assert.ok(third, '常驻段必须有 ③ 那一刻')
    for (const anchor of ['origin/main', '快检', 'CI']) assert.ok(third.includes(anchor), `③ 缺「${anchor}」：${third}`)
    assert.doesNotMatch(third, /pnpm run gates/, `③ 不该再要求推送前跑完整 gates：${third}`)
  })
})

describe('关键词块：命中才注入', () => {
  const cases = [
    ['这个生成要先付费确认再批量生成', '【设计卡】'],
    ['我要画一个新页面', '【设计卡】'],
    ['想引入一个新框架 SDK', '【先查别人 · R5】'],
    ['接入模型时按官方能力列全', '【接入模型 · R5.1】'],
    ['这个功能做完了，给你看', '【报完成前 · R13】'],
    ['有个 bug 要修', '【修根因 · P2】'],
    ['改 electron/agentLane/ 里的会话恢复', '【先查别人 · R5】'],
    ['改 src/workbench/generationCanvas/ 的拖拽性能', '【先查别人 · R5】'],
    ['改 electron/capabilityCore/ 里的传输逻辑', '【先查别人 · R5】'],
    ['准备合并这个 PR，先跑 delivery:preflight', '【交付 · R11/R22】'],
    ['pnpm run gates 红了', '【命令全表】'],
    ['check:filesize 红了', '不许抬基线或预算挤 PR(R17)'],
    ['这个又坏了，再修一轮', '【方向检查 · RW】'],
    ['已经是第五轮了还是不对', '【方向检查 · RW】'],
    ['派工给子 agent 做', '【派工 · 省 token】'],
  ]
  for (const [prompt, expected] of cases) {
    test(`「${prompt}」→ ${expected}`, () => {
      const out = inject(prompt)
      assert.ok(out.includes(expected), out)
      assert.ok(out.includes('【动手前 · 到这三刻必停'), '常驻段不能被挤掉')
    })
  }

  test('新合并规矩在交付块里（谁来合只指路到 COORD；CI 绿 + 扫描干净就合，等收据有上限，可批验，红了立刻停）', () => {
    const out = inject('合并')
    assert.match(out, /谁来合见规则 COORD「多会话」/)
    assert.doesNotMatch(out, /只由协调会话做|不自合/)
    assert.match(out, /等收据有上限/)
    assert.match(out, /被取消的 main 运行可由首个全覆盖的绿色后继批验/)
    assert.match(out, /收据红了立刻停/)
    assert.doesNotMatch(out, /上一个合入没有收据，就不合下一个/)
  })
})

describe('调研行：怎么找对标只有正本 P5 一份，这里只指路', () => {
  for (const prompt of ['这个功能值不值得做，竞品怎么做的', '这块交互怎么设计', '要做个技术方案对比', '导出文件格式要对齐 FCPXML', '这块想自己写一个', '去看看论坛上别人踩过的坑']) {
    test(`「${prompt}」→ 只出一行调研，指到正本 P5`, () => {
      const lines = inject(prompt).split('\n').filter((line) => line.startsWith('【调研】'))
      assert.equal(lines.length, 1)
      assert.match(lines[0], /规则 P5「/)
    })
  }
  test('「这个指标拿什么量」→ 要求点名量具（别处没有门替它拦）', () => {
    assert.match(inject('这个指标拿什么量'), /【指标】.*点名量具.*缺量具/)
  })
  test('「我想加一条规则」→ 指到增理删和正本，不出调研行', () => {
    const out = inject('我想加一条规则')
    assert.match(out, /【改规则】.*规则的增、理、删.*rules\.json/)
    assert.doesNotMatch(out, /【调研】/)
  })
  test('中性消息与泛词（设计 / 格式 / 坑）不触发', () => {
    for (const prompt of [NEUTRAL, '这个设计重做一下', '帮我改下这个界面的颜色', '修一个坑']) assert.doesNotMatch(inject(prompt), /【调研】|【改规则】/, prompt)
  })
})

describe('方向检查块：只在反复修信号出现时注入，普通 bug 与第 1-2 轮不触发', () => {
  test('普通修 bug 只有修根因块，没有方向检查块', () => {
    const out = inject('有个 bug 要修')
    assert.doesNotMatch(out, /【方向检查 · RW】/)
    assert.ok(out.includes("方向检查(RW)"))
  })
  test('第 2 轮不触发，第 3 轮触发', () => {
    assert.doesNotMatch(inject('这是第 2 轮'), /【方向检查 · RW】/)
    const out = inject('这是第 3 轮')
    assert.match(out, /【方向检查 · RW】/)
    assert.match(out, /三条路对比/)
    assert.match(out, /谁来写、谁来定.*规则 RW「/)
  })
})

describe('指针完整：注入里点名的文件都真实存在', () => {
  test('所有关键词块里的 docs/ 与 .agents/ 路径都在仓库里', () => {
    const out = [NEUTRAL, '设计 新页面 框架 做完 bug 合并 gates'].map((prompt) => inject(prompt)).join('\n')
    const paths = [...new Set([...out.matchAll(/((?:docs|\.agents)\/[\w./-]+\.(?:md|json))/g)].map((m) => m[1]))]
    assert.ok(paths.length >= 4, `只找到 ${paths.length} 个路径`)
    for (const rel of paths) assert.ok(fs.existsSync(path.join(repo, rel)), `${rel} 不存在`)
    const skill = '.agents/skills/root-cause-remediation'
    assert.ok(fs.existsSync(path.join(repo, skill, 'SKILL.md')), skill)
  })
})

describe('读不到用户消息 → 退化为只有常驻段不崩；仅 5 类固定外层自动化信封静默跳过', () => {
  test('空 stdin / 空白 prompt / 坏 JSON 仍退化为常驻段', () => {
    for (const input of ['', JSON.stringify({ prompt: '   \n\t  ' }), '{not json']) {
      const res = spawnSync('bash', [HOOK], { input: Buffer.from(input), env: { ...process.env, CLAUDE_PROJECT_DIR: emptyProject, CLAUDE_USER_PROMPT: '' }, encoding: 'utf8' })
      assert.equal(res.status, 0, input)
      assert.match(res.stdout, /【动手前 · 到这三刻必停/, input)
    }
  })

  test('仅跳过明确固定外层信封格式的自动化消息；疑似人类消息宁多发不漏发', () => {
    for (const prompt of [
      '<task-notification>task completed</task-notification>',
      '<SYSTEM_MESSAGE>priority=HIGH</SYSTEM_MESSAGE>',
      '[Message] timestamp=2026-12-24T00:00:00Z sender=w1',
      '[plan review due] PR #1',
      'Quiet 5-min status check',
    ]) {
      const res = spawnSync('bash', [HOOK], {
        input: Buffer.from(JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'auto-s1', prompt })),
        env: { ...process.env, CLAUDE_PROJECT_DIR: emptyProject, CLAUDE_USER_PROMPT: '' },
        encoding: 'utf8',
      })
      assert.equal(res.status, 0, prompt)
      assert.equal(res.stdout, '', prompt)
    }
    for (const human of [
      '[Message] 帮我看下这个 bug',
      '[plan review] 帮忙看下这个方案',
      '请检查 <task-notification> 解析',
    ]) {
      const res = spawnSync('bash', [HOOK], {
        input: Buffer.from(JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: human })),
        env: { ...process.env, CLAUDE_PROJECT_DIR: emptyProject, CLAUDE_USER_PROMPT: '' },
        encoding: 'utf8',
      })
      assert.equal(res.status, 0, human)
      assert.match(res.stdout, /【动手前 · 到这三刻必停/, human)
    }
  })

  test('session_id 去重：窗口内不重复注入同块与常驻段，NOMI_SELF_CHECK_NO_DEDUPE=1 可关闭', () => {
    const project = makeTempDir('nomi-selfcheck-dedupe-')
    const call = (prompt, extraEnv = {}) => spawnSync('bash', [HOOK], {
      input: Buffer.from(JSON.stringify({ session_id: 's-dedupe-1', prompt })),
      env: { ...process.env, CLAUDE_PROJECT_DIR: project, CLAUDE_USER_PROMPT: '', ...extraEnv },
      encoding: 'utf8',
    }).stdout
    const first = call('有个 bug 要修')
    assert.match(first, /【修根因 · P2】/)
    assert.match(first, /【动手前 · 到这三刻必停/)
    const second = call('又一个 bug 要修')
    assert.equal(second, '')
    const bypassed = call('再一个 bug 要修', { NOMI_SELF_CHECK_NO_DEDUPE: '1' })
    assert.match(bypassed, /【修根因 · P2】/)
    assert.match(bypassed, /【动手前 · 到这三刻必停/)
    cleanupTestTemp(project)
  })

  test('prior-art 目录边界：src/ 与 @xyflow 命中，裸词 check src / description / resource 不误伤', () => {
    const project = makeTempDir('nomi-selfcheck-boundary-')
    fs.mkdirSync(path.join(project, 'docs', 'engineering'), { recursive: true })
    fs.writeFileSync(path.join(project, 'docs', 'engineering', 'framework-boundaries.json'), JSON.stringify({
      frameworks: [{ id: 'f', capabilities: [{ id: 'c', scope: ['src/', 'electron/agentLane/'] }] }],
    }))
    const call = (prompt) => spawnSync('bash', [HOOK], {
      input: Buffer.from(JSON.stringify({ prompt })),
      env: { ...process.env, CLAUDE_PROJECT_DIR: project, CLAUDE_USER_PROMPT: '' },
      encoding: 'utf8',
    }).stdout
    assert.match(call('改 src/design/tokens.ts'), /【先查别人 · R5】/)
    assert.match(call('查一下 @xyflow 文档'), /【先查别人 · R5】/)
    for (const neg of ['check src', 'description', 'resource', 'src', 'electron', 'my-src/foo.ts']) {
      assert.doesNotMatch(call(neg), /【先查别人 · R5】/, neg)
    }
    cleanupTestTemp(project)
  })
})

describe('设计卡块：两块合成一块、词表收窄、命中次数记到本机统计文件', () => {
  test('原来的【设计流程】【画新面】不再单独出现；泛词（界面 / 设计 / 重做）不再触发', () => {
    const out = inject('我要画一个新页面，带付费确认')
    assert.equal((out.match(/【设计卡】/g) ?? []).length, 1)
    assert.match(out, /Claude Design 画布.*高保真.*拍板.*board\.json.*生产组件/)
    assert.doesNotMatch(out, /【设计流程】|【画新面/)
    for (const prompt of ['帮我改下这个界面的颜色', '这个设计重做一下', '导入导出格式规范怎么写']) {
      const quiet = inject(prompt)
      assert.doesNotMatch(quiet, /【设计卡】|【先查别人/, prompt)
    }
  })

  test('命中一次就在 .claude/self-check-hits.log 记一行（块名），没命中不记', () => {
    const project = makeTempDir('nomi-selfcheck-hits-')
    const run = (prompt) => spawnSync('bash', [HOOK], {
      input: Buffer.from(JSON.stringify({ prompt }), 'utf8'),
      env: { ...process.env, CLAUDE_PROJECT_DIR: project, CLAUDE_USER_PROMPT: '' },
      encoding: 'utf8',
    })
    run(NEUTRAL)
    const log = path.join(project, '.claude', 'self-check-hits.log')
    assert.equal(fs.existsSync(log), false, '没命中不该记')
    run('新界面要走付费确认')
    run('想引入一个新框架 SDK')
    const lines = fs.readFileSync(log, 'utf8').trim().split(String.fromCharCode(10))
    assert.deepEqual(lines.map((line) => line.split('|')[1]), ['design-card', 'prior-art'])
    cleanupTestTemp(project)
  })

  test('prior-art 登记目录直接从 framework-boundaries.json 单源派生', () => {
    const project = makeTempDir('nomi-selfcheck-fb-')
    fs.mkdirSync(path.join(project, 'docs', 'engineering'), { recursive: true })
    fs.writeFileSync(path.join(project, 'docs', 'engineering', 'framework-boundaries.json'), JSON.stringify({
      frameworks: [{
        id: 'custom-sdk',
        capabilities: [{ id: 'c1', scope: ['electron/customSdk/', 'electron/customSdk/sub/'] }],
      }],
    }))
    const res = spawnSync('bash', [HOOK], {
      input: Buffer.from(JSON.stringify({ prompt: '改 electron/customSdk/adapter.ts' }), 'utf8'),
      env: { ...process.env, CLAUDE_PROJECT_DIR: project, CLAUDE_USER_PROMPT: '' },
      encoding: 'utf8',
    })
    assert.equal(res.status, 0)
    assert.match(res.stdout, /【先查别人 · R5】/)
    assert.match(res.stdout, /electron\/customSdk\//)
    assert.doesNotMatch(res.stdout, /electron\/customSdk\/sub\//)
    cleanupTestTemp(project)
  })
})
