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
    for (const block of ['【设计卡】', '【设计流程】', '【画新面', '【先查别人', '【调研 ·', '【报完成前', '【修根因', '【交付', '【命令全表】']) assert.doesNotMatch(out, new RegExp(block))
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

describe('最近栽过的坑', () => {
  const today = '2026-12-06'
  const june = 'v01 | hits=15 | first=06-17 | last=06-25 | 六月老坑'
  function fixture(rows, day = today) {
    const project = makeTempDir('nomi-selfcheck-violations-')
    const dir = path.join(project, '.claude')
    fs.mkdirSync(dir)
    const log = path.join(dir, 'violations.log')
    fs.writeFileSync(log, rows.join('\n'))
    const env = { CLAUDE_PROJECT_DIR: project, NOMI_VIOLATIONS_TODAY: day }
    const run = (...args) =>
      spawnSync('bash', [path.join(path.dirname(HOOK), 'viol-add.sh'), ...args], {
        env: { ...process.env, ...env },
        encoding: 'utf8',
      })
    return {
      log,
      output: () => inject(NEUTRAL, env),
      write(...args) {
        const result = run(...args)
        assert.equal(result.status, 0, result.stderr)
      },
      reject(...args) {
        const before = fs.readFileSync(log, 'utf8')
        const result = run(...args)
        assert.equal(result.status, 1, args.join(' '))
        assert.equal(fs.readFileSync(log, 'utf8'), before)
        return result.stderr + result.stdout
      },
    }
  }
  const entries = (out) => out.split('\n').filter((line) => line.startsWith('   · '))

  test('今天新增排第一，六月累计 15 次的旧坑不出现', () => {
    const f = fixture([june])
    f.write('今天的新坑', '--class', 'example')
    const out = f.output()
    assert.deepEqual(entries(out), ['   · 今天的新坑'])
    assert.doesNotMatch(out, /六月老坑/)
    assert.ok(fs.readFileSync(f.log, 'utf8').includes(
      `v02 | hits=1 | first=${today} | last=${today} | 今天的新坑 | class=example | dates=${today}`,
    ))
  })

  test('生效日起归因排在日期前，自检只展示文本，累加和修改保留尾字段', () => {
    const day = '2026-12-15'
    const f = fixture([], day)
    f.write('引用旧说明', '--class', 'docs', '--context', 'stale-context')
    f.write('格式错误', '--context', 'not-context-related')
    const rows = fs.readFileSync(f.log, 'utf8').trim().split('\n')
    assert.ok(rows[0].endsWith(` | class=docs | context=stale-context | dates=${day}`))
    assert.ok(rows[1].endsWith(` | context=not-context-related | dates=${day}`))
    assert.deepEqual(entries(f.output()).sort(), ['   · 引用旧说明', '   · 格式错误'].sort())
    f.write('--bump', 'v01')
    assert.ok(fs.readFileSync(f.log, 'utf8').includes(`class=docs | context=stale-context | dates=${day},${day}`))
    f.write('--set', 'v01', 'context', 'multi-source-drift')
    assert.ok(fs.readFileSync(f.log, 'utf8').includes(`class=docs | context=multi-source-drift | dates=${day},${day}`))
  })

  test('缺省归因从生效日起拒写，显式非法归因无论日期和写入方式均拒写', () => {
    for (const day of [today, '2026-12-15', '2027-01-01']) {
      const f = fixture([june], day)
      if (day !== today) assert.match(f.reject('遗漏'), /--context.*2026-12-15.*not-context-related.*未涉及上下文/)
      for (const args of [
        ['非法', '--context'],
        ['非法', '--context', 'nope'],
        ['--set', 'v01', 'context', 'nope'],
      ]) {
        assert.match(f.reject(...args), /not-context-related=未涉及上下文/)
      }
    }
    const f = fixture([], today)
    f.write('提前标记', '--context', 'runtime-stale')
    assert.match(fs.readFileSync(f.log, 'utf8'), /context=runtime-stale \| dates=2026-12-06/)
  })

  test('近两次同日连犯排在今天复发一次的历史高频坑之前', () => {
    const f = fixture([june.replace('last=06-25', `last=${today}`)])
    f.write('连犯的新坑')
    f.write('--bump', 'v02')
    assert.deepEqual(entries(f.output()), ['   · (×2) 连犯的新坑', '   · 六月老坑'])
    assert.ok(fs.readFileSync(f.log, 'utf8').includes(`dates=${today},${today}`))
    f.write('--set', 'v02', 'status', 'dead')
    assert.deepEqual(entries(f.output()), ['   · 六月老坑'])
  })

  test('空日志、只有旧坑或全是 dead 时，输出与无日志逐字相同', () => {
    const baseline = inject(NEUTRAL)
    for (const rows of [[], [june], [`v01 | hits=2 | first=${today} | last=${today} | 已停用 | status=dead`]]) {
      const out = fixture(rows).output()
      assert.doesNotMatch(out, /最近栽过的坑|^\s*· /m)
      assert.equal(out, baseline)
      assert.ok(Buffer.byteLength(out) <= 1000)
    }
  })

  test('跨年时 12-28 计入上年，旧行首次 bump 保留上次命中和尾字段', () => {
    const f = fixture(['v01 | hits=3 | first=12-25 | last=12-28 | 跨年坑 | class=legacy'], '2027-01-05')
    assert.deepEqual(entries(f.output()), ['   · (×3) 跨年坑'])
    f.write('--bump', 'v01')
    assert.equal(fs.readFileSync(f.log, 'utf8').trim(),
      'v01 | hits=4 | first=12-25 | last=2027-01-05 | 跨年坑 | class=legacy | dates=2026-12-28,2027-01-05')
    assert.deepEqual(entries(f.output()), ['   · (×2) 跨年坑'])
  })

  test('精确日期包含第 14 天，排除第 15 天和未来；同次数按 last 取前两条', () => {
    const f = fixture([
      'v01 | hits=9 | first=06-17 | last=12-04 | 第三名',
      'v02 | hits=4 | first=2026-11-21 | last=2026-12-05 | 窗口边界 | dates=2026-11-21,2026-11-22,2026-12-05,2026-12-07',
      'v03 | hits=2 | first=12-06 | last=12-06 | 今天连犯',
    ])
    assert.deepEqual(entries(f.output()), ['   · (×2) 今天连犯', '   · (×2) 窗口边界'])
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

  test('新合并规矩在交付块里（只由协调会话做；CI 绿 + 扫描干净就合，等收据有上限，可批验，红了立刻停）', () => {
    const out = inject('合并')
    assert.match(out, /只由协调会话做/)
    assert.match(out, /等收据有上限/)
    assert.match(out, /被取消的 main 运行可由首个全覆盖的绿色后继批验/)
    assert.match(out, /收据红了立刻停/)
    assert.doesNotMatch(out, /上一个合入没有收据，就不合下一个/)
  })
})

describe('调研时刻行：每个生命周期时刻一行，命中才出（R5 扩到交互 / 坑 / 指标）', () => {
  const cases = [
    ['这个功能值不值得做，竞品怎么做的', '【调研 · 产品方向】'],
    ['这块交互怎么设计', '【调研 · 交互】'],
    ['要做个技术方案对比', '【调研 · 技术选型】'],
    ['导出文件格式要对齐 FCPXML', '【调研 · 外部格式】'],
    ['这块想自己写一个', '【调研 · 通用能力】'],
    ['去看看论坛上别人踩过的坑', '【调研 · 别人踩的坑】'],
    ['这个指标拿什么量', '【调研 · 指标】'],
    ['我想加一条规则', '【调研 · 规则本身】'],
  ]
  for (const [prompt, expected] of cases) {
    test(`「${prompt}」→ ${expected}，且只出这一行调研`, () => {
      const out = inject(prompt)
      assert.ok(out.includes(expected), out)
      assert.equal((out.match(/【调研 · /g) ?? []).length, 1, out)
      assert.match(out, /≥3 个先例|点名量具/)
      assert.ok(out.includes('【动手前 · 到这三刻必停'), '常驻段不能被挤掉')
    })
  }
  test('中性消息与泛词（设计 / 格式 / 坑）不触发', () => {
    for (const prompt of [NEUTRAL, '这个设计重做一下', '帮我改下这个界面的颜色', '修一个坑']) assert.doesNotMatch(inject(prompt), /【调研 · /, prompt)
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
    assert.match(out, /复盘由没参与过这几轮的线先写/)
  })
})

describe('指针完整：注入里点名的文件都真实存在', () => {
  test('所有关键词块里的 docs/ 与 .agents/ 路径都在仓库里，且不含死链 principles-detail.md', () => {
    const out = [NEUTRAL, '设计 新页面 框架 做完 bug 合并 gates'].map((prompt) => inject(prompt)).join('\n')
    assert.doesNotMatch(out, /principles-detail\.md/)
    const paths = [...new Set([...out.matchAll(/((?:docs|\.agents)\/[\w./-]+\.(?:md|json))/g)].map((m) => m[1]))]
    assert.ok(paths.length >= 4, `只找到 ${paths.length} 个路径`)
    for (const rel of paths) assert.ok(fs.existsSync(path.join(repo, rel)), `${rel} 不存在`)
    const skill = '.agents/skills/root-cause-remediation'
    assert.ok(fs.existsSync(path.join(repo, skill, 'SKILL.md')), skill)
  })
})

describe('读不到用户消息 → 空/自动化静默跳过，坏 JSON 退化为只有常驻段不崩', () => {
  test('空 stdin / 空白 prompt / 坏 JSON', () => {
    const emptyRes = spawnSync('bash', [HOOK], { input: Buffer.from(''), env: { ...process.env, CLAUDE_PROJECT_DIR: emptyProject, CLAUDE_USER_PROMPT: '' }, encoding: 'utf8' })
    assert.equal(emptyRes.status, 0)
    assert.equal(emptyRes.stdout, '')
    const wsRes = spawnSync('bash', [HOOK], { input: Buffer.from(JSON.stringify({ prompt: '   \n\t  ' })), env: { ...process.env, CLAUDE_PROJECT_DIR: emptyProject, CLAUDE_USER_PROMPT: '' }, encoding: 'utf8' })
    assert.equal(wsRes.status, 0)
    assert.equal(wsRes.stdout, '')
    const badRes = spawnSync('bash', [HOOK], { input: Buffer.from('{not json'), env: { ...process.env, CLAUDE_PROJECT_DIR: emptyProject, CLAUDE_USER_PROMPT: '' }, encoding: 'utf8' })
    assert.equal(badRes.status, 0)
    assert.match(badRes.stdout, /【动手前 · 到这三刻必停/)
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
