import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeTempDir } from './_test-temp.mjs'
import { gitPaths } from './lib/gitPaths.mjs'
import * as work from './brief-work.mjs'
import * as checker from './check-dispatch-brief.mjs'
import { checkDispatchBrief, roundNumber, seamProblems } from './check-dispatch-brief.mjs'
import { loadSeams, seamUnits } from './fix-churn-units.mjs'

const REPORT_FORMAT = '报告第一行以『通过』或『不通过』开头'
const GOAL = '\n目标：创作者点生成后在节点上看到这一次的新图；目标测试在什么都不做、全部拦下两个版本上都必须红。'
const RED_ON_MAIN = '\n## 自验\n新测试在主线上是红的。'
const THREE = '\n## 自验\n反例最多三条，改坏必须红：① 点一次扣两次。'
const SELF_CHECK = GOAL + RED_ON_MAIN

const GOOD = '范围：只改 src/a。不碰：%APPDATA%。停点：完成就停。'
const OWNER = '归谁：现成库（@xyflow/react）'
const IMPLEMENTATION = { implementation: true }
const CALLER_NONE = '调用方：不改已有函数的行为'
const IMPLEMENTATION_GOOD = `${GOOD}\n${OWNER}\n删掉：不选，保留必要能力。\n${CALLER_NONE}`

describe('派工书检查', () => {
  test('只写范围、不碰清单、停点即可通过', () => assert.deepEqual(checkDispatchBrief(GOOD), []))
  test('缺哪件报哪件', () => {
    assert.equal(checkDispatchBrief('范围：x').length, 2)
    assert.match(checkDispatchBrief('范围 不碰 x').join(), /停点/)
  })
  test('轮次识别：阿拉伯数字与中文', () => {
    assert.equal(roundNumber('这是第 5 轮修补'), 5)
    assert.equal(roundNumber('第五轮'), 5)
    assert.equal(roundNumber('第十二轮'), 12)
    assert.equal(roundNumber('没有轮次'), 0)
  })
  test('第 3 轮及以上必须引用方向检查复盘；第 2 轮不要求', () => {
    assert.match(checkDispatchBrief(`${GOOD} 第三轮修补`).join(), /第 3 轮/)
    assert.deepEqual(checkDispatchBrief(`${GOOD} 第三轮修补，见类根因复盘 docs/x.md\n难在哪：弹窗开着时背后的东西还点得到`), [])
    assert.match(checkDispatchBrief(`${GOOD} 第五轮修补`).join(), /第 5 轮/)
    assert.deepEqual(checkDispatchBrief(`${GOOD} 第五轮修补，依据 Direction-Check 复盘 docs/x.md`), [])
    assert.deepEqual(checkDispatchBrief(`${GOOD} 第二轮`), [])
  })
  test('模型可见工具改动没引用清单则红', () => {
    assert.match(checkDispatchBrief(`${GOOD} 新增一个模型可见工具`).join(), /model-facing-tool-checklist\.md/)
  })
  test('模型可见工具改动引用清单则过', () => {
    const why = '\n难在哪：一次就要写对参数\n凭什么是它：没定，由做的人去找'
    assert.deepEqual(checkDispatchBrief(`${GOOD} 新增一个模型可见工具，先读 docs/engineering/model-facing-tool-checklist.md${why}`), [])
    assert.deepEqual(checkDispatchBrief(`${GOOD} 改 verbDeclarations 的 tool schema，见 model-facing-tool-checklist.md${why}`), [])
  })
  test('非工具类任务不要求清单', () => {
    assert.deepEqual(checkDispatchBrief(`${GOOD} 修改项目库文案`), [])
  })
  test('工具栏和工具条不误伤', () => {
    assert.deepEqual(checkDispatchBrief(`${GOOD} 调整工具栏和工具条布局`), [])
  })
})


const DELETE_INSTRUCTION = '1. `grep -rn "foo"` 全仓，列出所有出现的地方，逐处删或改。'

describe('删除决策与归属范围', () => {
  test('实现线缺删掉答案时报缺项', () => {
    assert.match(checkDispatchBrief(GOOD, { implementation: true }).join(), /缺「删掉：」/)
  })
  for (const answer of ['选，移除无用入口', '不选，保留必要能力']) {
    test(`实现线有删掉答案可通过：${answer}`, () => {
      assert.deepEqual(checkDispatchBrief(`${GOOD}\n${OWNER}\n删掉：${answer}\n调用方：不改已有函数的行为${SELF_CHECK}`, { implementation: true }), [])
    })
  }
  test('非实现线不要求删掉答案', () => {
    assert.deepEqual(checkDispatchBrief(GOOD, { implementation: false }), [])
  })
  for (const [file, text, expected] of [
    ['I-a.md', '# 普通任务', true],
    ['V-a.md', '# 实现线任务', true],
    ['V-a.md', '# 验收线任务\n实现线另见其它任务', false],
  ]) {
    test(`实现线分类：${file} ${text.split('\n')[0]}`, () => {
      assert.equal(typeof work.isImplementationBrief, 'function')
      assert.equal(work.isImplementationBrief(text, file), expected)
    })
  }
  test('直接指令搜到就删应拦截', () => {
    assert.match(checkDispatchBrief(`${GOOD}\n${DELETE_INSTRUCTION}`).join(), /搜到就删/)
  })
  for (const [name, example] of [
    ['引号', `「${DELETE_INSTRUCTION}」`],
    ['代码块', `\`\`\`text\n${DELETE_INSTRUCTION}\n\`\`\``],
  ]) {
    test(`${name}中的反面例子不拦截`, () => {
      assert.deepEqual(checkDispatchBrief(`${GOOD}\n${example}`), [])
    })
  }
  for (const instruction of [
    '引用：全仓 `git grep` 指向已删文件的路径，应只剩指向 README 的引用',
    '逐处改掉并删除 `scripts/x.json` 里的待补条目',
    '最后 `git grep -n foo`，剩下的只能是不许动清单里的',
  ]) {
    test(`按归属删除与最后核对可通过：${instruction}`, () => {
      assert.deepEqual(checkDispatchBrief(`${GOOD}\n${instruction}`), [])
    })
  }
  test('只许改可作为范围声明', () => {
    assert.deepEqual(checkDispatchBrief('## 只许改这些文件\nsrc/a\n不碰：其它。停点：完成就停。'), [])
    assert.deepEqual(checkDispatchBrief('## 范围：只许改这些文件\n不碰：其它。停点：完成就停。'), [])
  })
})

// 改产品代码的实现线任务书必须有的几句（量到它的走查、快检、eslint）。
const PRODUCT_LINES = '\n量到它的走查：tests/ux 里按标记找过。交回前跑 pre-push-contracts 和 eslint。'
// 默认指到一个空目录：这份测试里别的任务书不去真仓库、真网络里找谁在改
process.env.NOMI_OPEN_WORK_ROOT = makeTempDir('brief-no-repo-')
const HOOK = fileURLToPath(new URL('./claude-hooks/dispatch-brief-gate.sh', import.meta.url))
const ANSWERS = '\n为什么不给 Gemini：合之前最后一眼\n照谁做：不适用，测别的规则'
const TIER = { model: 'sonnet', effort: 'medium' }
function runHook(prompt) {
  return spawnSync('bash', [HOOK], {
    input: JSON.stringify({ tool_name: 'Agent', tool_input: { ...TIER, prompt: `${prompt}${ANSWERS}` } }),
    encoding: 'utf8',
    timeout: 20_000, // 只防挂死；机器忙时起一个进程就可能超过一秒
  })
}
function writeBrief(text, name = 'I-a.md') {
  const dir = path.join(makeTempDir('dispatch-brief'), 'briefs', 'x')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, name)
  fs.writeFileSync(file, text)
  return file
}

describe('Claude 派线执行点', () => {
  test('引用缺停点的任务书时阻断并给出缺项', () => {
    const file = writeBrief('范围：src/a。不碰：其它。\n删掉：不选，保留必要能力。')
    const result = runHook(`读任务书 ${file}，再核对 ${file}`)
    assert.equal(result.error, undefined)
    assert.equal(result.status, 2)
    assert.match(result.stderr, /缺停点/)
    assert.equal(result.stderr.match(/派工书检查：/g)?.length, 1)
  })
  test('引用齐全任务书时放行', () => {
    const result = runHook(`读任务书 ${writeBrief(`${IMPLEMENTATION_GOOD}${SELF_CHECK}${PRODUCT_LINES}`)}`)
    assert.equal(result.error, undefined)
    assert.equal(result.status, 0)
  })
  test('V- 开头的验收任务书经钩子也查目标合同', () => {
    const file = writeBrief(GOOD, 'V-a.md')
    const result = runHook(`读任务书 ${file}`)
    assert.equal(result.status, 2)
    assert.match(result.stderr, /缺目标合同/)
    assert.ok(result.stderr.includes(REPORT_FORMAT))
    fs.writeFileSync(file, `${GOOD}${GOAL}\n${REPORT_FORMAT}`)
    assert.equal(runHook(`读任务书 ${file}`).status, 0)
  })
  test('未引用任务书路径时放行', () => {
    assert.equal(runHook('请分析这个问题').status, 0)
  })
  test('引用不存在任务书时放行', () => {
    const file = path.join(makeTempDir('dispatch-brief'), 'briefs', 'x', 'I-missing.md')
    assert.equal(runHook(`读任务书 ${file}`).status, 0)
  })
  test('检查脚本坏了：没提任务书的派工照样放行，提了的才拦', () => {
    const hook = path.join(makeTempDir('dispatch-brief'), 'scripts', 'claude-hooks', 'dispatch-brief-gate.sh')
    fs.mkdirSync(path.dirname(hook), { recursive: true })
    fs.copyFileSync(HOOK, hook)
    const run = (prompt) => spawnSync('bash', [hook], { input: JSON.stringify({ tool_input: { prompt } }), encoding: 'utf8' })
    assert.equal(run('请分析这个问题').status, 1) // 退 1 不拦派工，只报错
    assert.equal(run(`读任务书 ${writeBrief(GOOD)}`).status, 2)
  })
  test('审方案：只读任务书齐全就放行，被审的方案不当任务书查；任务书自己缺项照拦并点名是哪一份', () => {
    const brief = writeBrief('# 换人审一次方案\n声明：只读。\n范围：方案本体；结论写到 `reports/a.md`。\n停点：写完就停。', 'R-review.md')
    const plan = path.join(path.dirname(brief), 'storage-89.md')
    fs.writeFileSync(plan, '# 存盘重做\n改界面，起窗口截图。')
    const prompt = `任务书：${brief}，先读完。你审的方案 ${plan}，报告写到 /tmp/89.md。`
    assert.equal(runHook(prompt).status, 0)
    fs.writeFileSync(brief, '# 换人审一次方案\n声明：只读。\n范围：方案本体。')
    const result = runHook(prompt)
    assert.equal(result.status, 2)
    assert.match(result.stderr, /1 项缺失（R-review\.md）\n {2}· 缺停点/)
    assert.doesNotMatch(result.stderr, /storage-89/)
  })
})

describe('派工词里哪几份是任务书', () => {
  const pick = checker.dispatchBriefFiles
  test('按文件名「大写字母-」或紧挨着的「任务书：」认；方案、清单、共用规矩不算', () => {
    assert.deepEqual(pick('任务书：/w/briefs/R-a.md，先读。方案 /w/briefs/plan-89.md，规矩 /w/briefs/_common.md'), ['/w/briefs/R-a.md'])
    assert.deepEqual(pick('验 /w/briefs/V-a.md 和 /w/briefs/x/V-b.md，再看一遍 /w/briefs/V-a.md'), ['/w/briefs/V-a.md', '/w/briefs/x/V-b.md'])
    assert.deepEqual(pick('任务书：`/w/briefs/media-325.md`，清单 /w/briefs/features.md'), ['/w/briefs/media-325.md'])
  })
  test('一份都认不出来就全查；派工词自己写了范围和停点，它自己就是任务书', () => {
    assert.deepEqual(pick('照它做：/w/briefs/media-325.md'), ['/w/briefs/media-325.md'])
    assert.deepEqual(pick('# 全过一遍\n范围：只写报告。\n停点：写完就停。\n清单在 /w/briefs/features.md'), [])
    assert.deepEqual(pick('范围：只写报告。照 /w/briefs/I-a.md 做，做完就停。'), ['/w/briefs/I-a.md'])
  })
  test('不按命名、但自己带范围和停点的任务书照查；只有方案正文的不算', () => {
    const files = { '/w/briefs/media-325.md': '# 修\n## 范围\n改界面。\n## 停点\n做完就停。', '/w/briefs/plan-89.md': '# 存盘重做\n改界面。' }
    const prompt = '范围：只写报告。停点：写完就停。照 /w/briefs/media-325.md 做，参考 /w/briefs/plan-89.md'
    assert.deepEqual(pick(prompt, { read: (file) => files[file] ?? '' }), ['/w/briefs/media-325.md'])
  })
  test('Windows 反斜线、后面紧跟中文标点都认得出', () => {
    assert.deepEqual(pick('任务书：C:\\nomi\\briefs\\mac\\I-a.md，先读完。'), ['C:\\nomi\\briefs\\mac\\I-a.md'])
    assert.deepEqual(pick('读/w/briefs/V-a.md，然后照做。它要求读的公共文件（/w/briefs/_common.md）也读'), ['/w/briefs/V-a.md'])
  })
  test('没提任务书、不是文字：空', () => {
    for (const prompt of ['请分析这个问题', '看 /w/docs/a.md', undefined]) assert.deepEqual(pick(prompt), [])
  })
})

// 样本按 2026-12-26 一次派八个人、来回被拦三轮的形状自编（原件在私有仓，不搬进来）。
describe('只读线：普查、走一遍找毛病、审方案只要范围和停点', () => {
  const run = (text, name = 'R-x.md', extra = {}) => checkDispatchBrief(text, { name, ...extra })
  const SAMPLES = {
    普查: '# 一镜的东西存在几处 · 只读普查\n声明：纯文档，只读不改码。\n## 范围\n先看 `src/a/timelineTypes.ts`、`src/a/panel.tsx`、`electron/agentLane/a.ts`，不改 `electron/`；报告写到 `reports/a.md`。\n## 停点\n四样交齐就停。',
    走一遍: '# 逐屏找毛病\n声明：只读不改产品代码。\n范围：项目库每一屏，起窗口截图；清单写到 `reports/u1.md`。\n停点：表交齐就停。',
    审方案: '# 大方案换人审一次（Mac，Codex，只读）\n范围：方案本体，核它新加的模型可见工具；结论写到 `reports/89.md`，不再往返第三轮。\n停点：写好就停。',
  }
  test('三种都一次过；同一份去掉「只读」就按普通任务书查', () => {
    for (const [kind, text] of Object.entries(SAMPLES)) {
      assert.deepEqual(run(text), [], kind)
      assert.match(run(text.replaceAll('只读', ''), 'x.md').join(), /缺不碰清单/, kind)
    }
    assert.deepEqual(run('# R-x（Mac，Codex 只读线）：对账\n范围：看 `docs/a.md`。\n停点：写好就停。'), [])
  })
  test('缺范围、缺停点照拦，提示按只读线说', () => {
    assert.match(run('# 查一遍\n声明：只读。\n停点：写完就停。').join(), /^缺范围：写清读哪些、报告写到哪/)
    assert.match(run('# 查一遍\n声明：只读。\n范围：看 `src/a.ts`。').join(), /^缺停点/)
  })
  test('要交代码、设计、验收结论的线贴「只读」不算', () => {
    const text = SAMPLES.走一遍
    for (const [name, missing] of [['I-a.md', /缺「删掉：」/], ['D-a.md', /缺「归谁：」/], ['V-a.md', /缺目标合同/], ['L-a.md', /缺不碰清单/]]) {
      const kind = { implementation: work.isImplementationBrief(text, name), acceptance: checker.isAcceptanceBrief(text, name) }
      assert.match(run(text, name, kind).join('\n'), missing, name)
    }
    assert.match(run(text.replace('# 逐屏找毛病', '# 修一处（Mac，Claude 实现线，只读）')).join('\n'), /缺「删掉：」/)
  })
  test('范围写了要改代码、「只读」说的是别的东西、只写在代码块里：都不算', () => {
    const base = (declare, scope = '看 `docs/a.md`') => run(`# 做一件事\n${declare}\n范围：${scope}。\n停点：做完就停。`, 'x.md').join()
    assert.equal(base('声明：只读。'), '')
    assert.match(base('声明：只读。', '只改 `scripts/a.mjs`'), /缺不碰清单/)
    assert.match(base('声明：旧工作树只读，代码写在自己的树里。'), /缺不碰清单/)
    assert.match(base('```\n声明：只读。\n```'), /缺不碰清单/)
    assert.match(run('# 给只读项目加提示\n范围：看 `docs/a.md`。\n停点：做完就停。', 'x.md').join(), /缺不碰清单/)
  })
  test('先写路径后写动词、动词分在下一行、不写路径只说开 PR：贴「只读」和 R- 都不放行', () => {
    for (const scope of [
      '在 src/NomiAppProviders.tsx 中修改界面按钮',
      '修改 `src/NomiAppProviders.tsx`',
      '`src/a.tsx` 那一屏。\n- 修改界面按钮',
      '把按钮改了以后推上去，开 PR',
      '改产品代码里的按钮',
      '在 src/NomiAppProviders.tsx 中换掉界面按钮',
      '先建独立工作树，从最新主干开始',
      '同一棵树，从 fix/a 另开分支做',
      '分三个提交交上来',
      '旧写法同一个提交里删掉',
    ]) {
      for (const [name, title] of [['x.md', '# 只读核查'], ['R-a.md', '# 核查']]) {
        assert.match(run(`${title}\n范围：${scope}。\n停点：做完就停。`, name).join('\n'), /缺不碰清单/, `${name} ${scope}`)
      }
    }
  })
  test('R- 调研线不写「只读」也放行；说别人改过什么、禁止改、问改法都不算叫它动手', () => {
    const scope = '看 `src/a.tsx`，`electron/b.mts` 和那个 PR 改的每一段。不改 `src/`，不开 PR。\n- 卡片再改时放哪：看 `src/c.tsx`\n- 给两种改法，写清改哪个文件'
    assert.deepEqual(run(`# 调研\n声明：纯文档。\n## 范围\n${scope}\n## 停点\n写完就停。`, 'R-a.md'), [])
  })
  test('「不许做」的几条对只读线照查', () => {
    const add = (line, name) => run(`${SAMPLES.走一遍}\n${line}`, name).join()
    assert.match(add('最后跑 `pnpm test`。'), /本机跑全量/)
    assert.match(add('全仓 grep 旧名字，搜到就删。'), /搜到就删/)
    assert.match(add('', 'R-a-direction.md'), /缺「难在哪：」/)
    assert.match(add('写一份类根因复盘。\n难在哪：不适用'), /不许写「不适用」/)
    assert.equal(add('写一份类根因复盘。\n难在哪：弹窗开着时背后的东西还点得到'), '')
  })
  test('命令行说明白是按只读线查的', () => {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('./check-dispatch-brief.mjs', import.meta.url)), writeBrief(SAMPLES.走一遍, 'R-a.md')], { encoding: 'utf8' })
    assert.equal(result.status, 0)
    assert.match(result.stdout, /按只读线查，范围和停点齐全/)
  })
})

describe('调用方作答', () => {
  const impl = { implementation: true }
  const base = `${GOOD}\n${OWNER}\n删掉：不选，保留必要能力。${SELF_CHECK}`
  const answer = (line) => checkDispatchBrief(`${base}\n${line}`, impl)
  const FULL = '调用方：改 retry；数法 `rg -n "retry\\(" src`；共 12 个文件；后果表 docs/plan/x.md'
  const TABLE = '\n| 调用方 | 靠它什么 | 改后会怎样 |\n| --- | --- | --- |\n| a.ts | 等锁 | 立刻报错，已改调用处 |'
  test('不答则红，提示说原因和补法', () => {
    const out = checkDispatchBrief(base, impl).join()
    assert.match(out, /缺「调用方：」作答/)
    assert.match(out, /不改就写「调用方：不改已有函数的行为」/)
  })
  test('答不改则过；改且四样齐（带路径）则过', () => {
    assert.deepEqual(answer('调用方：不改已有函数的行为'), [])
    assert.deepEqual(answer('- **调用方**：不改已有函数的行为，只加新函数'), [])
    assert.deepEqual(answer(FULL), [])
  })
  for (const [name, line, missing] of [
    ['函数名', '调用方：改 ；数法 rg；共 3 个文件；后果表 a.md', /缺改哪个函数/],
    ['数法', '调用方：改 retry；共 3 个文件；后果表 a.md', /缺数法/],
    ['文件数', '调用方：改 retry；数法 rg；后果表 a.md', /缺共几个文件/],
    ['后果表', '调用方：改 retry；数法 rg；共 3 个文件', /缺后果表/],
    ['占位符没填', '调用方：改 <函数名>；数法 rg；共 3 个文件；后果表 a.md', /缺改哪个函数/],
  ]) {
    test(`缺${name}则红并点名`, () => assert.match(answer(line).join(), missing))
  }
  test('见下有表则过，没表或缺一列则红', () => {
    const see = '调用方：改 retry；数法 rg；共 3 个文件；后果表 见下'
    assert.deepEqual(answer(see + TABLE), [])
    assert.match(answer(see).join(), /后果表本身/)
    assert.match(answer(see + TABLE.replace(' 改后会怎样 ', ' 备注 ')).join(), /后果表本身/)
    assert.match(answer(see + '\n| 调用方 | 靠它什么 | 改后会怎样 |\n| --- | --- | --- |').join(), /后果表本身/)
  })
  test('代码块里的示例不算作答', () => {
    assert.match(answer('```\n调用方：不改已有函数的行为\n```').join(), /缺「调用方：」作答/)
  })
  test('验收和调研类不要求，设计类要求', () => {
    assert.deepEqual(checkDispatchBrief(GOOD, { implementation: false, design: false }), [])
    assert.match(checkDispatchBrief(GOOD, { design: true }).join(), /缺「调用方：」作答/)
    assert.deepEqual(checkDispatchBrief(`${GOOD}\n${OWNER}\n调用方：不改已有函数的行为`, { design: true }), [])
  })
  for (const [file, text, expected] of [
    ['D-a.md', '# 任务', true],
    ['x.md', '# a（Mac，Opus 设计线，只读）：出设计卡', true],
    ['R-a.md', '# a（Mac，Opus 只读调研线）：查事实', false],
    ['V-a.md', '# a（Mac，验收线）：验收设计线的产物', false],
  ]) {
    test(`设计类分类：${file} ${text}`, () => assert.equal(work.isDesignBrief(text, file), expected))
  }
})

describe('归谁：实现线和设计线派工前点名现成库或唯一主人', () => {
  const design = `${GOOD}\n${CALLER_NONE}`
  // 注入空热点列表，避免单测结果随主干近 14 天真实提交记录漂移。
  const checkDesign = (line, extra = {}) => checkDispatchBrief(`${design}\n${line}`, { design: true, hotspots: [], ...extra })

  test('仅做设计探索时能先调研再定归属，不能借此交实现', () => {
    const query = '归谁：待调研后定'
    const probe = ['范围：找出哪些步骤让新手停下。不碰：产品代码。停点：交一张取舍表。', CALLER_NONE, query].join('\n')
    const check = (text, name = 'D-notes.md') => checkDispatchBrief(text, { name, hotspots: [] })
    assert.deepEqual(check(probe), [])
    for (const heading of ['# I-交互', '# V-操作对照', '验收线']) {
      assert.match(check(heading + '\n' + probe).join(), /缺「归谁：」/)
    }
    assert.match(check(probe, 'I-notes.md').join(), /缺「归谁：」/)
    assert.match(check(probe + '\n修改 src/a.ts 并开 PR').join(), /缺「归谁：」/)
    assert.match(check(probe + '\n修改「src/a.ts」').join(), /缺「归谁：」/)
    assert.deepEqual(check(probe + '\n不改「src/a.ts」'), [])
    assert.match(check(probe, 'V-notes.md').join(), /待调研后定/)
    assert.doesNotMatch(check(probe.replace(query, ''), 'V-notes.md').join(), /归谁|待调研后定/)
    assert.match(check(probe + '\n' + OWNER).join(), /缺「归谁：」/)
    assert.match(check(probe.replace(query, '归谁：现成库（待调研后定）')).join(), /缺「归谁：」/)
  })

  test('实现线点名现成库、设计线点名唯一主人均通过', () => {
    assert.deepEqual(checkDispatchBrief(IMPLEMENTATION_GOOD + SELF_CHECK, { ...IMPLEMENTATION, hotspots: [] }), [])
    assert.deepEqual(checkDesign('归谁：唯一主人（electron/shared/canvas/edgeAdmission.ts）'), [])
    assert.deepEqual(checkDesign('- **归谁**: 现成库(zod)'), [])
    assert.deepEqual(checkDesign('归谁: @xyflow/react'), [])
    assert.deepEqual(checkDesign('归谁: `scripts/check-dispatch-brief.mjs`'), [])
  })

  test('注入文件热点时仍照常拦截并要求方向检查文档', () => {
    const problems = checkDesign('归谁: `scripts/check-dispatch-brief.mjs`', {
      hotspots: [{ path: 'scripts/check-dispatch-brief.mjs', reasons: ['文件近 14 天已有 3 个 fix，这一刀是第 4 个'] }],
    })
    assert.match(problems.join('\n'), /方向检查 · RW/)
  })

  test('直接按文件名或首行识别派工类型，验收和调研不要求归属', () => {
    assert.match(checkDispatchBrief(design, { name: 'D-owner.md' }).join(), /「归谁：」/)
    assert.match(checkDispatchBrief(`# 实现线\n${GOOD}`).join(), /「归谁：」/)
    assert.deepEqual(checkDispatchBrief(`# 验收线\n${GOOD}${GOAL}\n${REPORT_FORMAT}`, { acceptance: true }), [])
    assert.deepEqual(checkDispatchBrief(`# 调研线\n${GOOD}`, { name: 'R-owner.md' }), [])
  })

  test('设计线漏答时钩子指出两种补法，补齐后放行', () => {
    const file = writeBrief(design, 'D-owner.md')
    const result = runHook(`读任务书 ${file}`)
    assert.equal(result.status, 2)
    assert.match(result.stderr, /归谁：现成库（.+）.*归谁：唯一主人（.+）/)
    fs.writeFileSync(file, `${design}\n${OWNER}`)
    assert.equal(runHook(`读任务书 ${file}`).status, 0)
  })

  test('空行不能借下一行作答，示例、空壳、占位符和多个主人都不算', () => {
    for (const line of [
      '归谁：', '归谁：   \nzod', '例如：归谁：现成库（zod）', '```md\n归谁：现成库（zod）\n```',
      '归谁：现成库 / 唯一主人（文件）', '归谁：现成库（）', '归谁：现成库（待定）', '归谁：现成库（TODO）',
      '归谁：唯一主人（<文件>）', '归谁：唯一主人（src/）', '归谁：唯一主人（../other.ts）', '归谁：唯一主人（/src/a.ts）',
      '归谁：唯一主人（zod）', '归谁：现成库（src/a.ts）',
      '归谁：唯一主人（src/a.ts、src/b.ts）', '归谁：唯一主人（src/a.ts）\n归谁：唯一主人（src/b.ts）',
    ]) {
      const problems = checkDesign(line)
      assert.equal(problems.length, 1, line)
      assert.match(problems[0], /「归谁：」/, line)
    }
  })

  // arch-gates/REPORT.md §3 的十个「第二份」案例。按合并内容重建任务，只换归属答案。
  for (const [pr, goal, file, answer] of [
    [2026, '点「适应」后节点落在浮层外的可见空地', 'src/workbench/generationCanvas/reactFlow/selectionComposerViewport.ts', ''],
    [2020, '参数栏校准走查按实际让位顺序和整条宽度验算', 'src/workbench/generationCanvas/nodes/composerBarYield.ts', '新写一份'],
    [1971, '草稿落画布时道具锚也能连到视频', 'electron/shared/visualAnchorKind.ts', '待定'],
    [2037, '切换窗口时驱动等到新窗口再继续', 'tests/ux/_liveWindow.mjs', '不适用'],
    [1584, '外部助手交卡后能用最新模型表进入生成确认', 'electron/capabilityCore/liveGenerationRuntime.ts', '无'],
    [1795, '模型目录写入后所有窗口都收到更新', 'electron/catalog/catalogStore.ts', '自行实现'],
    [2066, '免费和付费走查都核对出高清按钮的价签', 'tests/ux/_sampleModeRow.mjs', ''],
    [1687, 'Seedance 2.5 文生视频能按价格键分类给出约价', 'electron/ai/onboarding/vendorPriceRequest.ts', '现成库'],
    [1668, '单选节点平移入画时生成框也完整可见', 'src/workbench/generationCanvas/reactFlow/selectionComposerViewport.ts', '唯一主人（文件）'],
    [2004, 'ComfyUI 追加参考时按已占槽位判断容量', 'electron/shared/canvas/edgeAdmission.ts', '唯一主人（待定）'],
  ]) {
    test(`第二份 #${pr} ${goal}`, () => {
      const brief = `# 实现线 · ${goal}
范围：只改 ${file}。不碰：其他模块。停点：定向验证通过就停。
目标：${goal}。什么都不做、全部拦下时目标测试都红。
删掉：不选，保留现有入口。
${CALLER_NONE}${RED_ON_MAIN}${PRODUCT_LINES}`
      const problems = checkDispatchBrief(answer ? `${brief}\n归谁：${answer}` : brief, IMPLEMENTATION)
      assert.equal(problems.length, 1)
      assert.match(problems[0], /「归谁：」/)
      assert.deepEqual(checkDispatchBrief(`${brief}\n归谁：唯一主人（${file}）`, IMPLEMENTATION), [])
    })
  }
})

describe('目标合同：做完只按目标判，判据要能失败', () => {
  const ACCEPTANCE = { acceptance: true }
  const contract = (text, opts = IMPLEMENTATION) => checkDispatchBrief(text, opts).join()
  test('实现任务缺目标一行、两种没做成的版本、主线上红那一句时逐项点名补法', () => {
    const out = contract(IMPLEMENTATION_GOOD)
    assert.match(out, /缺目标合同/)
    for (const part of [/「目标：」开头的一行/, /「什么都不做」时目标测试必须红/, /「全部拦下」时目标测试必须红.*全部拦下不适用/, /「新测试在主线上是红的」/]) assert.match(out, part)
  })
  test('齐全时通过；调研 / 只读复盘类不要求', () => {
    assert.deepEqual(checkDispatchBrief(IMPLEMENTATION_GOOD + SELF_CHECK, IMPLEMENTATION), [])
    assert.deepEqual(checkDispatchBrief(GOOD), [])
  })
  test('只有「修前红」、没写两种没做成的版本 → 红（今天 L-bar-yield-r2 的形状）', () => {
    const before = '\n目标：底栏上每个按钮都点得到。\n先在第一轮头上跑：构造①那类必须红；修后全绿。'
    assert.match(contract(IMPLEMENTATION_GOOD + before + RED_ON_MAIN), /「什么都不做」.*「全部拦下」/)
  })
  test('有两种版本、没有目标一行 → 红；有目标一行、两种版本缺一 → 红', () => {
    assert.match(contract(IMPLEMENTATION_GOOD + SELF_CHECK.replace('目标：', '说明：')), /「目标：」开头的一行/)
    assert.match(contract(IMPLEMENTATION_GOOD + SELF_CHECK.replace('目标：', '目标：\n')), /「目标：」开头的一行/)
    assert.match(contract(IMPLEMENTATION_GOOD + SELF_CHECK.replace('、全部拦下', '')), /「全部拦下」时目标测试必须红/)
    assert.match(contract(IMPLEMENTATION_GOOD + SELF_CHECK.replace('什么都不做、', '')), /「什么都不做」时目标测试必须红/)
  })
  test('版本和「红」要在同一句；代码块里的示例不算', () => {
    assert.match(contract(`${IMPLEMENTATION_GOOD}\n目标：看到新图。\n要试什么都不做和全部拦下。\n测试要红。${RED_ON_MAIN}`), /「什么都不做」.*「全部拦下」/)
    assert.match(contract(`${IMPLEMENTATION_GOOD}\n\`\`\`\n目标：看到新图；什么都不做、全部拦下时都红\n\`\`\`${RED_ON_MAIN}`), /「目标：」开头的一行/)
  })
  test('近义写法也认：什么也不做 / 一律拒', () => {
    assert.deepEqual(contract(`${IMPLEMENTATION_GOOD}\n目标：看到新图；什么也不做、一律拒的两个版本上目标走查都应当红。${RED_ON_MAIN}`), '')
  })
  test('「全部拦下不适用：<理由>」一行可代替那半句，理由为空或是占位符不算', () => {
    const goalNoBlock = '\n目标：仓库里不再有这批死代码；什么都不做时目标测试红。'
    assert.deepEqual(contract(`${IMPLEMENTATION_GOOD}${goalNoBlock}\n全部拦下不适用：纯删死代码，没有可拦的入口。${RED_ON_MAIN}`), '')
    for (const line of ['全部拦下不适用：', '全部拦下不适用：<理由>']) {
      assert.match(contract(`${IMPLEMENTATION_GOOD}${goalNoBlock}\n${line}${RED_ON_MAIN}`), /「全部拦下」时目标测试必须红/, line)
    }
  })
  test('「什么都不做」那半句不能豁免', () => {
    const goalNoNothing = '\n目标：看到新图；全部拦下时目标测试红。\n什么都不做不适用：本来就有图。\n全部拦下不适用：没有入口。'
    assert.match(contract(`${IMPLEMENTATION_GOOD}${goalNoNothing}${RED_ON_MAIN}`), /「什么都不做」时目标测试必须红/)
  })
  test('验收任务书按文件名、标题或首行验收线要求报告格式', () => {
    for (const [name, title] of [['V-a.md', '# 任务'], ['brief.md', '# V-a'], ['brief.md', '# 独立验收线']]) {
      const brief = `${title}\n${GOOD}${GOAL}`
      assert.ok(contract(brief, { name }).includes(REPORT_FORMAT), title)
      assert.equal(contract(`${brief}\n${REPORT_FORMAT}`, { name }), '')
    }
    assert.equal(contract(`# 调研线\n${GOOD}\n结果交验收线。`, { name: 'R-a.md' }), '')
  })
  test('验收线要目标和两种版本，不要 ★9、删掉、调用方', () => {
    assert.deepEqual(contract(`${GOOD}${GOAL}\n${REPORT_FORMAT}`, ACCEPTANCE), '')
    assert.match(contract(GOOD, ACCEPTANCE), /缺目标合同/)
    assert.doesNotMatch(contract(GOOD, ACCEPTANCE), /★ ?9|删掉|调用方/)
  })
  for (const [file, text, expected] of [
    ['V-a.md', '# 普通任务', true],
    ['x.md', '# a（Mac，Codex 独立验收线，未参与实现）：只验不修', true],
    ['R-a.md', '# a（Mac，Codex 只读事实线）：查事实', false],
    ['I-a.md', '# a（Mac，实现线）', false],
  ]) {
    test(`验收类分类：${file} ${text}`, () => assert.equal(checker.isAcceptanceBrief(text, file), expected))
  }
  test('普通任务只要主线上红那一句：少了就红，不许再要反例和日志', () => {
    const out = contract(IMPLEMENTATION_GOOD + GOAL)
    assert.match(out, /「新测试在主线上是红的」/)
    assert.doesNotMatch(out, /最多三条|日志|★/)
    for (const line of ['新加的用例在 origin/main 上必须红。', '- 走查修前红、修后绿。']) assert.equal(contract(`${IMPLEMENTATION_GOOD}${GOAL}\n${line}`), '', line)
    // 旧模板那句不算：它要的是把每条反例都跑一遍
    assert.match(contract(`${IMPLEMENTATION_GOOD}${GOAL}\n## 自验\n设计卡 ★9 每条反例改坏 → 红、还原 → 绿，日志进报告。`), /「新测试在主线上是红的」/)
  })
  const touching = (goal, scope = 'src/a') => `# 任务\n目标：${goal}\n目标测试在什么都不做、全部拦下两个版本上都必须红。\n范围：只改 ${scope}\n不碰：%APPDATA%\n停点：完成就停。\n${OWNER}\n删掉：不选，保留必要能力。\n${CALLER_NONE}`
  for (const [name, brief] of [
    ['扣钱', touching('点一次生成不重复扣钱')],
    ['权限放行', touching('没点头的动作不放行')],
    ['存盘格式', touching('0.25.1 的老项目照样打开')],
    ['用户文件', touching('删节点不删用户的文件')],
    ['扣钱', touching('价格对得上', 'electron/spend/spendLedger.ts')],
  ]) {
    test(`错了收不回来的要反例，最多三条：${name} · ${brief.split('\n')[1]}`, () => {
      assert.match(contract(brief + RED_ON_MAIN), new RegExp(`反例最多三条.*${name}.*不用交日志`))
      assert.equal(contract(brief + THREE), '')
      assert.match(contract(brief + THREE.replace('最多三条', '')), /反例最多三条/)
      assert.match(contract(brief + THREE.replace('## 自验', '## 说明')), /反例最多三条/)
    })
  }
  test('说明自己不碰的不算碰到', () => {
    for (const goal of ['画布更顺，一分钱不花', '付费走查点得到高清按钮', '画布更顺，不改存盘格式']) assert.equal(contract(touching(goal) + RED_ON_MAIN), '', goal)
    assert.equal(contract(touching('画布更顺').replace('不碰：', '不碰：权限、存盘、用户文件、') + RED_ON_MAIN), '')
  })
  for (const declaration of ['纯测试', '纯文档', '纯配置', '任务类型：纯测试 / 文档 / 配置', '范围：只改测试、文档']) {
    test(`明确声明只豁免测试红绿那一项：${declaration}`, () => {
      assert.deepEqual(checkDispatchBrief(`${IMPLEMENTATION_GOOD}${GOAL}\n${declaration}`, IMPLEMENTATION), [])
      assert.match(contract(`${IMPLEMENTATION_GOOD}\n${declaration}`), /「目标：」开头的一行/)
    })
  }
  test('提到纯文档或混合代码任务不能冒充豁免', () => {
    for (const declaration of ['参考纯文档任务的写法', '纯文档 + 代码', '范围：只改 src/a.ts，另补纯测试']) {
      assert.match(contract(`${IMPLEMENTATION_GOOD}${GOAL}\n${declaration}`), /「新测试在主线上是红的」/)
    }
    const fakeSplit = `${IMPLEMENTATION_GOOD.replace('src/a', 'src/a.tsx')}${GOAL}\n声明：纯测试`
    assert.match(contract(fakeSplit, { name: 'I-a.md', implementation: true }), /禁止写「声明：纯配置\/文档\/测试」/)
    assert.match(contract(fakeSplit, { name: 'I-a.md', implementation: true }), /「新测试在主线上是红的」/)
    assert.match(contract(fakeSplit, { name: 'I-a.md', implementation: true }), /量到它的走查/)
    const validTestOnly = '# I-test\n范围：只改 `src/a.test.tsx`\n不在范围：`src/a.tsx`\n不碰清单：产品源码\n停点：通过即停\n删掉：不选，纯补单测\n归谁：唯一主人（src/a.test.tsx）\n调用方：不改已有函数的行为\n声明：纯测试' + GOAL + '\n临时文件不写草稿目录；在独立工作树里做；npx eslint 改过的文件。'
    assert.deepEqual(checkDispatchBrief(validTestOnly, { name: 'I-test.md', implementation: true }), [])
  })
})

function churnRepo() {
  const root = makeTempDir('dispatch-churn')
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: path.join(root, 'no-global-config'), GIT_CONFIG_NOSYSTEM: '1' } })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }
  git('init', '-q')
  git('config', 'user.email', 'test@example.invalid')
  git('config', 'user.name', 'test')
  git('config', 'core.hooksPath', path.join(root, 'no-hooks'))
  const put = (file, value) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), value)
  }
  const commit = (subject) => { git('add', '.'); git('commit', '-qm', subject) }
  put('src/feature/hot.ts', 'export const value = 0\n')
  put('src/feature/neighbor.ts', 'export const neighbor = 0\n')
  put('src/cold/cold.ts', 'export const cold = 0\n')
  commit('chore: initial sources')
  put('src/feature/hot.ts', 'export const value = 1\n'); commit('fix: first repair')
  put('src/feature/hot.ts', 'export const value = 2\n'); commit('fix: second repair')
  const ref = git('rev-parse', 'HEAD')
  git('update-ref', 'refs/remotes/origin/main', ref)
  return { root, ref, git, put, commit }
}

const CHURN = churnRepo()
const scopeBrief = (files) => `${IMPLEMENTATION_GOOD}${SELF_CHECK}\n## 范围\n${files.map((f) => `- \`${f}\``).join('\n')}\n## 不碰清单\n其它文件。`
const DIRECTION_REF = '\n先读 docs/engineering/direction-checks/approved.md。\n难在哪：弹窗开着时背后的东西还点得到'

describe('碰热点先方向检查', () => {
  test('真实 Git 热点缺方向文档时拦截，补引用通过', () => {
    const text = scopeBrief(['src/feature/hot.ts'])
    assert.match(checkDispatchBrief(text, { ...IMPLEMENTATION, root: CHURN.root }).join(), /src\/feature\/hot\.ts[\s\S]*先派独立方向检查/)
    assert.deepEqual(checkDispatchBrief(text + DIRECTION_REF, { ...IMPLEMENTATION, root: CHURN.root }), [])
    assert.match(checkDispatchBrief(text + '\n已做方向检查', { ...IMPLEMENTATION, root: CHURN.root }).join(), /先派独立方向检查/)
  })
  test('真实 Git 冷文件通过，目录热点提示不拦', () => {
    const warnings = []
    assert.deepEqual(checkDispatchBrief(scopeBrief(['src/cold/cold.ts']), { ...IMPLEMENTATION, root: CHURN.root, warnings }), [])
    assert.equal(warnings.length, 0)
    assert.deepEqual(checkDispatchBrief(scopeBrief(['src/feature/neighbor.ts']), { ...IMPLEMENTATION, root: CHURN.root, warnings }), [])
    assert.match(warnings.join(), /仅提示.*目录[\s\S]*src\/feature\/neighbor\.ts/)
  })
  test('范围节内明确不在范围的文件不送热点检查', () => {
    const text = scopeBrief(['src/cold/cold.ts']).replace('\n## 不碰清单', '\n不在范围：`src/feature/hot.ts`\n## 不碰清单')
    assert.deepEqual(checkDispatchBrief(text, { ...IMPLEMENTATION, root: CHURN.root }), [])
  })
  test('固定 ref 不受后续修复提交影响', () => {
    CHURN.put('src/cold/cold.ts', 'export const cold = 1\n'); CHURN.commit('fix: later cold repair')
    CHURN.put('src/cold/cold.ts', 'export const cold = 2\n'); CHURN.commit('fix: another later cold repair')
    const text = scopeBrief(['src/cold/cold.ts'])
    assert.deepEqual(checkDispatchBrief(text, { ...IMPLEMENTATION, root: CHURN.root, ref: CHURN.ref }), [])
    assert.match(checkDispatchBrief(text, { ...IMPLEMENTATION, root: CHURN.root, ref: 'HEAD' }).join(), /先派独立方向检查/)
  })
  test('范围外路径、绝对路径、目录、不存在文件不送热点检查', () => {
    const text = scopeBrief(['src/feature/missing.ts', 'src/feature/', path.join(CHURN.root, 'src/feature/hot.ts'), '../src/feature/hot.ts']) + '\n## 报告\n`src/feature/hot.ts`'
    assert.deepEqual(checkDispatchBrief(text, { ...IMPLEMENTATION, root: CHURN.root }), [])
  })
  test('概念热点只提示，复用计数器登记', () => {
    CHURN.put('docs/engineering/concept-owners/_meta.json', '{}')
    CHURN.put('docs/engineering/concept-owners/dispatch.test.json', JSON.stringify({ subject: 'dispatch.test', name: '跨文件概念', owner: { path: 'src/feature/hot.ts' }, write_api: [{ path: 'src/cold/cold.ts' }] }))
    const warnings = []
    assert.deepEqual(checkDispatchBrief(scopeBrief(['src/cold/cold.ts']), { ...IMPLEMENTATION, root: CHURN.root, warnings }), [])
    assert.match(warnings.join(), /仅提示[\s\S]*跨文件概念/)
  })
})

const DESIGN_REF = '\n先读 docs/design/nomi-design-system.md#1。'
describe('界面先对设计系统', () => {
  for (const trigger of ['界面', '样张', '拍板']) {
    test(`正文提到${trigger}，缺引用拦截，补章节引用通过`, () => {
      assert.match(checkDispatchBrief(`${GOOD} ${trigger}`).join(), /缺设计系统引用.*docs\/design\/nomi-design-system\.md/)
      assert.deepEqual(checkDispatchBrief(`${GOOD} ${trigger}${DESIGN_REF}`), [])
    })
  }
  test('范围里的 src tsx 文件要求设计系统引用，即使还未建文件', () => {
    const text = scopeBrief(['src/ui/NewPanel.tsx'])
    assert.match(checkDispatchBrief(text, IMPLEMENTATION).join(), /缺设计系统引用/)
    assert.deepEqual(checkDispatchBrief(text + DESIGN_REF, IMPLEMENTATION), [])
  })
  test('非界面文件、范围以外的 tsx 不误拦', () => {
    assert.deepEqual(checkDispatchBrief(scopeBrief(['src/logic.ts', 'electron/Window.tsx', 'src/ui/Panel.test.tsx']) + '\n## 说明\n`src/ui/Panel.tsx`', IMPLEMENTATION), [])
  })
  test('流程里的用户拍板和明确不在范围的界面不误拦', () => {
    assert.deepEqual(checkDispatchBrief(`${GOOD}\n用户拍板：删掉无用目录。\n不在范围：界面文案。`), [])
    assert.match(checkDispatchBrief(`${GOOD} 用户拍板界面样张。`).join(), /缺设计系统引用/)
  })
  test('CLI 和 Claude 钩子都拦实现任务缺目标合同与设计引用', () => {
    const file = writeBrief(`${IMPLEMENTATION_GOOD}\n调整界面。`)
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('./check-dispatch-brief.mjs', import.meta.url)), file], { encoding: 'utf8' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /缺目标合同/)
    assert.match(result.stderr, /缺设计系统引用/)
    const hooked = runHook(`读任务书 ${file}`)
    assert.equal(hooked.status, 2)
    assert.match(hooked.stderr, /缺目标合同/)
    assert.match(hooked.stderr, /缺设计系统引用/)
    fs.writeFileSync(file, `${IMPLEMENTATION_GOOD}\n调整界面。${SELF_CHECK}${DESIGN_REF}${PRODUCT_LINES}`)
    assert.equal(runHook(`读任务书 ${file}`).status, 0)
  })
})

// ── ⑨ 交接处：同一个交接处两周内第 2 次修，先停下看它的全图（夹具历史，不联网、不读真实仓库历史）────────────
const SEAM_NOW = Date.parse('2026-11-15T12:00:00Z')
const DAY = 86400000
const seamTable = seamUnits({ seams: [
  { id: 'seam-a', name: '甲 → 乙', owner: '甲', map: 'docs/engineering/seams.json', checked: true, prefixes: ['src/seamA/'] },
  { id: 'seam-b', name: '丙 → 丁', owner: '未核', map: '无', checked: false, prefixes: ['src/seamB/'] },
] })
const fixAt = (daysAgo, files, subject = 'fix(a): 修一刀') => ({ sha: `${daysAgo}${files.length}`.padEnd(40, 'f'), ms: SEAM_NOW - daysAgo * DAY, subject, files })
const seamOpts = (history) => ({ seamOptions: { seams: seamTable, history, now: SEAM_NOW } })
const seamBrief = (files, extra = '') => `${scopeBrief(files)}${extra}`
const A_FILE = 'src/seamA/panel.ts'

describe('交接处：任务书点到的路径命中交接处且这一处两周内已修过', () => {
  test('第 1 次修不拦（窗口内没有 fix、或只有窗口外 / 非 fix / 非生产文件）', () => {
    for (const history of [
      [],
      [fixAt(15, [A_FILE])],
      [fixAt(2, [A_FILE], 'feat(a): 加一个')],
      [fixAt(2, ['src/seamA/panel.test.ts', 'docs/seamA/x.md'])],
      [fixAt(2, ['src/other/x.ts'])],
    ]) assert.deepEqual(checkDispatchBrief(seamBrief([A_FILE]), { ...IMPLEMENTATION, ...seamOpts(history) }), [])
  })
  test('第 2 次修、任务书没有「交接处：」一行 → 拦，并打出这一处两周内的修和全图路径', () => {
    const out = checkDispatchBrief(seamBrief([A_FILE]), { ...IMPLEMENTATION, ...seamOpts([fixAt(3, [A_FILE], 'fix(a): 前一刀')]) }).join('\n')
    assert.match(out, /交接处「甲 → 乙」近 14 天已修过 1 次，这一刀是第 2 次/)
    assert.match(out, /fix\(a\): 前一刀/)
    assert.match(out, /全图：docs\/engineering\/seams\.json/)
  })
  test('「交接处：」一行：读了全图（路径真实存在）→ 过；读了不存在的路径 → 仍拦', () => {
    const history = [fixAt(3, [A_FILE])]
    const run = (line) => checkDispatchBrief(seamBrief([A_FILE], `\n${line}`), { ...IMPLEMENTATION, ...seamOpts(history) })
    assert.deepEqual(run('交接处：甲 → 乙，读了 docs/engineering/seams.json'), [])
    assert.deepEqual(run('- **交接处**：seam-a，读了 `docs/engineering/seams.json`。'), [])
    assert.match(run('交接处：甲 → 乙，读了 docs/not-there.md').join(), /交接处「甲 → 乙」/)
    assert.match(run('交接处：别的名字，读了 docs/engineering/seams.json').join(), /交接处「甲 → 乙」/)
  })
  test('「交接处：」一行：不算同一处 + 理由 → 过；没理由 → 拦', () => {
    const history = [fixAt(3, [A_FILE])]
    const run = (line) => checkDispatchBrief(seamBrief([A_FILE], `\n${line}`), { ...IMPLEMENTATION, ...seamOpts(history) })
    assert.deepEqual(run('交接处：甲 → 乙，不算同一处：这次只改文案，不碰传递的事实'), [])
    assert.match(run('交接处：甲 → 乙，不算同一处：').join(), /交接处「甲 → 乙」/)
  })
  test('命中路径没核过的行：照样拦，提示注明可能误伤，没有全图就写「还没有，先画」', () => {
    const out = checkDispatchBrief(seamBrief(['src/seamB/x.ts']), { ...IMPLEMENTATION, ...seamOpts([fixAt(1, ['src/seamB/y.ts'])]) }).join('\n')
    assert.match(out, /路径范围没核过，可能误伤/)
    assert.match(out, /全图：还没有，先画/)
  })
  test('表外路径：和没有这条检查时的输出完全相同', () => {
    const text = seamBrief(['src/elsewhere/x.ts', 'electron/y.ts'])
    const history = [fixAt(1, ['src/elsewhere/x.ts']), fixAt(2, ['src/elsewhere/x.ts'])]
    assert.deepEqual(checkDispatchBrief(text, { ...IMPLEMENTATION, ...seamOpts(history) }), checkDispatchBrief(text, IMPLEMENTATION))
    assert.deepEqual(seamProblems(text, { seams: seamTable, history, now: SEAM_NOW }), [])
  })
  test('范围外提到的路径不算「点到」；两处都命中就各要一行', () => {
    const notTouched = `${scopeBrief(['src/ok/x.ts'])}\n不在范围：\`${A_FILE}\``
    assert.deepEqual(checkDispatchBrief(notTouched, { ...IMPLEMENTATION, ...seamOpts([fixAt(1, [A_FILE])]) }), [])
    const both = checkDispatchBrief(seamBrief([A_FILE, 'src/seamB/x.ts'], '\n交接处：甲 → 乙，不算同一处：文案'), { ...IMPLEMENTATION, ...seamOpts([fixAt(1, [A_FILE, 'src/seamB/x.ts'])]) }).join('\n')
    assert.match(both, /丙 → 丁/)
    assert.doesNotMatch(both, /交接处「甲 → 乙」/)
  })
  test('真实表里「档案 → Agent 写参数」这一处按表命中（夹具历史）', () => {
    const seams = loadSeams(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'))
    const out = seamProblems(scopeBrief(['electron/agentLane/y.ts']), { seams, history: [fixAt(2, ['electron/agentLane/x.ts'])], now: SEAM_NOW })
    const seam = seams.find((unit) => unit.name === '档案 → Agent 写参数')
    assert.ok(seam)
    const message = out.find((problem) => problem.startsWith(seam.label))
    assert.ok(message, out.join('\n'))
    if (seam.map) assert.ok(message.includes(`全图：${seam.map}`), `应印出表里登记的全图 ${seam.map}`)
    else assert.match(message, /还没有，先画/)
  })
})

// ⑪ 从协调本机搬进来的通用规则：每条一份坏任务书、一份好任务书（内联）。
describe('派工通用规则（原协调本机检查）', () => {
  const FIRST = '# I-x（Mac，Claude 实现线）：某事\n'
  const DEC = '\n删掉：不选，保留必要能力。\n调用方：不改已有函数的行为\n范围：只改 `scripts/a.mjs`。\n不碰清单：别的文件。\n停点：快检过了就停。'
  const IMPL_OK = `${FIRST}${GOAL}${RED_ON_MAIN}\n${OWNER}${DEC}\n临时文件放 <证据目录>/x/，不写草稿目录（scratchpad）。\n在你自己的独立工作树里做。\n交回前 npx eslint 改过的文件；正文先跑 check-pr-judgement，快检跑 pre-push-contracts，草稿 .tmp-pr-body.md。`
  const run = (text, name = 'I-x.md', extra = {}) => checkDispatchBrief(text, { name, implementation: /^I-/.test(name), acceptance: /^V-/.test(name), ...extra }).join('\n')
  const addLine = (line) => IMPL_OK.replace('停点：', `${line}\n停点：`)

  test('实现线好任务书（今天真派出去的形状）整份通过；验收线也过', () => {
    assert.deepEqual(checkDispatchBrief(IMPL_OK, { name: 'I-x.md', implementation: true }), [])
    const acceptance = `# V-x（Mac，Claude 独立验收线）：某事\n${REPORT_FORMAT}\n${GOAL}\n范围：只验。\n不碰清单：不改仓库。\n停点：报告写完就停。\n声明：不起窗口\n临时文件放 <证据目录>/x/，不写草稿目录（scratchpad）。`
    assert.deepEqual(checkDispatchBrief(acceptance, { name: 'V-x.md', acceptance: true }), [])
  })
  test('不许叫子线本机跑全量：坏 / 好 / 放行写法', () => {
    assert.match(run(addLine('提交前跑 `pnpm test`。')), /本机跑全量[\s\S]*本机全量：<理由>/)
    assert.match(run(addLine('再跑 gates:contracts。')), /本机跑全量/)
    assert.equal(run(addLine('全量 pnpm test 看 CI，不在本机跑。')), '')
    assert.equal(run(addLine('本机全量：走查 CI 不跑。\n提交前跑 `pnpm test`。')), '')
  })
  test('4b 改产品代码的实现线要写「量到它的走查」', () => {
    const touching = IMPL_OK.replace('scripts/a.mjs', 'src/a.tsx')
    assert.match(run(touching), /量到它的走查/)
    assert.doesNotMatch(run(`${touching}\n量到它的走查：tests/ux 里按标记找过。`), /补一句含「量到它的走查」/)
  })
  test('4d / 4g 交正文草稿或增补：要写自己先跑正文判据', () => {
    const noJudge = IMPL_OK.replace('正文先跑 check-pr-judgement，', '')
    assert.match(run(noJudge), /正文判据/)
    assert.match(run(`${noJudge}\n交 PR 正文增补。`), /正文增补/)
    assert.doesNotMatch(run(IMPL_OK), /正文判据/)
  })
  test('4h 改产品代码的实现线要写推送前快检', () => {
    const touching = `${IMPL_OK.replace('scripts/a.mjs', 'src/a.tsx').replace('快检跑 pre-push-contracts，', '')}\n量到它的走查：已找。`
    assert.match(run(touching), /推送前快检/)
    assert.doesNotMatch(run(`${touching}\n提交后跑 pre-push-contracts。`), /推送前快检/)
  })
  test('4f 改代码的实现线要写 eslint', () => {
    const noLint = IMPL_OK.replace('npx eslint', '代码检查')
    assert.match(run(noLint), /npx eslint/)
    assert.doesNotMatch(run(IMPL_OK), /npx eslint/)
    assert.doesNotMatch(run(IMPL_OK.replace('npx eslint 改过的文件', '改过的文件跑一遍 ESLint')), /npx eslint/)
  })
  test('5 出图、方向复盘、引用方向检查文档，都要写「难在哪：」，不许写不适用；验收线不要', () => {
    for (const task of ['出一版探索图。', '类根因复盘。', '先读 docs/engineering/direction-checks/approved.md。']) {
      assert.match(run(`${IMPL_OK}\n${task}`), /缺「难在哪：」/, task)
      assert.match(run(`${IMPL_OK}\n${task}\n难在哪：不适用`), /缺「难在哪：」/, task)
      assert.doesNotMatch(run(`${IMPL_OK}\n${task}\n难在哪：弹窗开着时背后的东西还点得到`), /缺「难在哪：」/, task)
    }
    assert.match(run(`${IMPL_OK}\n出一版探索图。\n同类产品：某家同一处，截图在 x。`), /缺「难在哪：」/, '只点名看哪家不算说清难在哪')
    assert.doesNotMatch(run(`${IMPL_OK}\n类根因复盘。`, 'V-x.md'), /缺「难在哪：」/)
  })
  // 两件真事（2026-12-23，用户当天各纠正一次）：剪辑工具照旧写法往下设计；两个月前拍的默认模型没再问就派出去。
  const TOOL_RESEARCH = '# 调研线 R-agent-tool-design：工具是怎么写给模型用的\n目标：创作者说一句话，Agent 挑对工具、第一次就写对参数。\n声明：只读。\n范围：只看工具的声明、参数、回执（`electron/shared/agentCapabilities/`），只写报告。\n同类产品：剪辑类两家，出处自己找。\n停点：报告写完就停。'
  const DEFAULT_MODEL = `${IMPL_OK}\n目标：默认对话模型换成便宜、快、能看图的那个`
  test('5 改模型看得见的工具、改默认值，还要写「凭什么是它：」；拿旧决定当理由不算，没定可以照实说', () => {
    for (const [text, name] of [[TOOL_RESEARCH, 'R-agent-tool-design.md'], [DEFAULT_MODEL, 'I-default-model.md']]) {
      const at = (why) => run(`${text}\n难在哪：没用过的人一上来就要用对\n${why}`, name)
      assert.match(run(text, name), /缺「难在哪：」[\s\S]*缺「凭什么是它：」/, name)
      for (const why of ['', '凭什么是它：', '凭什么是它：不适用', '凭什么是它：用户 10-26 已拍板', '凭什么是它：剪辑工具已经定了的，沿用现在的写法。']) assert.match(at(why), /缺「凭什么是它：」/, `${name} ${why}`)
      for (const why of ['凭什么是它：没定，由做的人去找', '凭什么是它：能看图，同一组任务里挑对工具的次数最多', '凭什么是它：一直是同类里写参数最稳定的']) assert.doesNotMatch(at(why), /难在哪|凭什么是它/, `${name} ${why}`)
    }
  })
  test('5 正常小修不多要：只在背景、不碰清单里提到工具和默认，或写明不改它们；验收线也不要', () => {
    for (const text of [`${IMPL_OK}\n默认项目和另存的项目都要还在。\n不碰：模型可见工具，见 docs/engineering/model-facing-tool-checklist.md。`, `${IMPL_OK}\n目标：标题改完当场变，默认比例不变，模型可见工具不改。\ndocs/engineering/model-facing-tool-checklist.md`]) assert.doesNotMatch(run(text), /难在哪|凭什么是它/, text.slice(-60))
    assert.doesNotMatch(run(DEFAULT_MODEL, 'V-default-model.md'), /凭什么是它/)
  })
  test('5b 板源入库要写「别家产品的截图不进仓库」', () => {
    const board = `${IMPL_OK}\n对照表：不照板实现：只入库清单。\n拍板清单入库 docs/design/boards/。`
    assert.match(run(board), /截图不进仓库/)
    assert.doesNotMatch(run(`${board}\n别家产品的截图不进仓库。`), /缺一句「别家产品的截图不进仓库」/)
  })
  test('6 界面验收要写每个控件真点一次', () => {
    const ui = '# V-x（Claude 验收线）\n界面验收。\n声明：不起窗口\n不写草稿目录。'
    assert.match(run(ui, 'V-x.md'), /每个控件真点一次，并写下/)
    assert.doesNotMatch(run(`${ui}\n每个控件真点一次，写下看见什么。`, 'V-x.md'), /每个控件真点一次，并写下/)
  })
  test('7 起真窗验证要提 verify-nomi 和 verify-line-meter；声明不起窗口放行', () => {
    const win = `${IMPL_OK}\n要真窗验证。`
    assert.match(run(win), /没提 verify-nomi/)
    assert.match(run(win), /没提 verify-line-meter/)
    assert.doesNotMatch(run(`${win}\n用 verify-nomi 技能，报告交 verify-line-meter。`), /没提 verify/)
    assert.doesNotMatch(run(`${win}\n声明：不起窗口`), /没提 verify/)
  })
  test('否定说法不算提到：不碰清单里的「不起窗口」「不截图」不触发 7，「不改界面」不触发设计系统要求', () => {
    const quiet = `${IMPL_OK}\n不碰清单：不起窗口、不截图、不改界面、别碰拍板图。`
    assert.doesNotMatch(run(quiet), /没提 verify/)
    assert.doesNotMatch(run(quiet), /缺设计系统引用/)
    // 反例：真要起窗、真改界面的照样要求
    assert.match(run(`${quiet}\n修完起窗口截图对一遍。`), /没提 verify-nomi/)
    assert.match(run(`${quiet}\n改界面的按钮顺序。`), /缺设计系统引用/)
  })
  test('10 照拍板图做界面要「对照表：」和并排图', () => {
    const board = `${IMPL_OK}\n照板做这一块。`
    assert.match(run(board), /缺「对照表：<路径>」/)
    assert.match(run(`${board}\n对照表：docs/not-there.md`), /指的文件不存在/)
    assert.match(run(`${board}\n对照表：docs/engineering/seams.json`), /并排图/)
    assert.equal(run(`${board}\n对照表：docs/engineering/seams.json\n交并排图。`), '')
    assert.equal(run(`${board}\n对照表：不照板实现：只改文案。`), '')
  })
  test('11 本机回环：不碰代理要写 NO_PROXY；读报文要点名改道和金丝雀', () => {
    const loop = `${IMPL_OK}\n用本机回环假服务。不改代理设置。`
    assert.match(run(loop), /NO_PROXY 的口径/)
    assert.doesNotMatch(run(`${loop}\n给自己起的子进程加 NO_PROXY 是允许的。`), /NO_PROXY 的口径/)
    const read = `${IMPL_OK}\n用替身，读它收到的请求体。`
    assert.match(run(read), /NOMI_TEST_NETWORK_REDIRECTS/)
    assert.match(run(read), /金丝雀两句/)
    assert.doesNotMatch(run(`${read}\n用 NOMI_TEST_NETWORK_REDIRECTS。先跑金丝雀；金丝雀不过就停这一步。`), /没点名现成改道|金丝雀两句/)
  })
})

describe('T-8 自动发现触点 2：派工书范围路径自动输出已有主人与现成库', () => {
  test('含 electron/ 路径的任务书吐出通用能力现成库与同目录 owner（≤ 2500 字节）；无源码路径返回空串', () => {
    const hints = checker.briefCapabilityHints('## 范围\n只改 `electron/agentLane/laneSkillCatalog.mts`。')
    assert.match(hints, /【动手前自动发现 · 已有主人与现成库/)
    assert.match(hints, /通用能力现成库/)
    assert.ok(Buffer.byteLength(hints, 'utf8') <= 2500)
    assert.equal(checker.briefCapabilityHints('## 范围\n只改 `docs/plan/demo.md`。'), '')
  })
})

describe('现在谁在改同样的文件：派工时自动写进末尾，只摆不拦', () => {
  /** 一个小仓库：远端有一条改 src/quote/price.ts 的在途分支；请求清单刚取过，不连网。 */
  const others = () => {
    const root = makeTempDir('brief-others-')
    const git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.email=a@test.local', '-c', 'user.name=a', '-c', 'commit.gpgsign=false', ...args], { cwd: root }).status, 0, args.join(' '))
    const save = (text) => { fs.mkdirSync(path.join(root, 'src/quote'), { recursive: true }); fs.writeFileSync(path.join(root, 'src/quote/price.ts'), text); git('add', '-A'); git('commit', '-qm', `报价${text}`) }
    git('init', '-q', '-b', 'main'); save('一'); git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    save('二'); git('update-ref', 'refs/remotes/origin/fix/quote', 'HEAD')
    fs.writeFileSync(path.join(root, '.git', 'nomi-open-work.json'), JSON.stringify({ at: Date.now(), prs: [{ number: 80, headRefName: 'fix/quote', title: '报价按真发出去的算', isDraft: true, state: 'OPEN' }] }))
    return root
  }
  const brief = (scope, not = '别的') => `# I-x：某事${GOAL}\n${OWNER}\n删掉：不选，保留必要能力。\n调用方：不改已有函数的行为\n范围：${scope}\n不碰：${not}\n停点：做完就停。\n${SELF_CHECK}${PRODUCT_LINES}`
  const dispatch = (text, root, name) => {
    const file = writeBrief(text, name)
    const run = () => spawnSync('bash', [HOOK], { input: JSON.stringify({ tool_input: { ...TIER, prompt: `任务书：${file}${ANSWERS}` } }), encoding: 'utf8', env: { ...process.env, NOMI_OPEN_WORK_ROOT: root } })
    return { run, read: () => fs.readFileSync(file, 'utf8') }
  }
  test('撞上了：照样派得出去，末尾写着是谁、撞哪个文件；再派一次仍是一段', () => {
    const { run, read } = dispatch(brief('只改 `src/quote/price.ts`。'), others())
    const first = run()
    assert.equal(first.status, 0, first.stderr)
    const once = read()
    assert.match(once, /\n\n## 这些文件正有人在改（自动）\n\n[\s\S]*- #80 报价按真发出去的算（草稿请求，一天内动过）：撞 1 个文件：`src\/quote\/price\.ts`\n$/)
    run()
    assert.equal(read(), once)
  })
  test('没撞、只写在「不碰」里、只是照着它做的文档、调研线：任务书一个字都不变', () => {
    const root = others()
    for (const [text, name] of [[brief('只改 `src/quote/label.ts`。')], [brief('只改 `src/quote/label.ts`。', '`src/quote/price.ts`')],
      ['# R-x\n声明：只读。\n范围：看 `src/quote/price.ts`，写进 `reports/a.md`。\n停点：写完就停。', 'R-x.md']]) {
      const { run, read } = dispatch(text, root, name)
      const result = run()
      assert.equal(result.status, 0, result.stderr)
      assert.equal(read(), text)
    }
    assert.deepEqual(work.workPlaces('范围：只改 `src/quote/price.ts`，设计系统照 docs/design/nomi-design-system.md', 'I-x.md'), ['src/quote/price.ts'])
    assert.deepEqual(work.workPlaces('范围：`scripts/` 里和 index.ts、fix-churn.mjs、electron/agentLane/', 'I-x.md'), ['fix-churn.mjs', 'electron/agentLane/'], '一整层和谁家都有的名字太宽')
  })
  test('任务书放在别的目录、是 .txt 也写上，不多拦；顺带提到的材料不写', () => {
    const root = others()
    const dir = path.join(makeTempDir('brief-elsewhere-'), 'p')
    const save = (name, text) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), text); return path.join(dir, name) }
    const lacking = '# I-x：改报价\n范围：只改 `src/quote/price.ts`。\n'
    const [mine, material] = [save('I-x.txt', lacking), save('I-y.txt', lacking)]
    const sent = spawnSync('bash', [HOOK], { input: JSON.stringify({ tool_input: { ...TIER, prompt: `任务书全文在 ${mine} ，先整份读完再照它做。旧的一份在 ${material}${ANSWERS}` } }), encoding: 'utf8', env: { ...process.env, NOMI_OPEN_WORK_ROOT: root } })
    assert.equal(sent.status, 0, sent.stderr)
    assert.match(fs.readFileSync(mine, 'utf8'), /- #80 /)
    assert.equal(fs.readFileSync(material, 'utf8'), lacking)
  })
  test('有几处和谁在改写在一起；再派一次两段都不翻倍', () => {
    const { run, read } = dispatch(brief('只改 `src/quote/price.ts` 和 `scripts/lib/gitPaths.mjs`。'), others())
    assert.equal(run().status, 0)
    const once = read()
    assert.match(once, /\n\n## 调用到它的地方（自动）\n\n- 引用 [^\n]+\n\n## 这些文件正有人在改（自动）\n\n有 1 条线在改。/)
    run()
    assert.equal(read(), once)
  })
  test('算不出来（不在仓库里、断网）也照样派得出去', () => {
    const { run, read } = dispatch(brief('只改 `src/quote/price.ts`。'), makeTempDir('not-a-repo-'))
    assert.equal(run().status, 0)
    assert.doesNotMatch(read(), /正有人在改/)
  })
})

describe('调用到它的地方', () => {
  /** 某个旧提交上的生产代码（案子修之前的样子）。 */
  function sourcesAt(sha, roots = ['src', 'electron']) {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const git = (args, input) => spawnSync('git', args, { cwd: root, input, maxBuffer: 1 << 28 }).stdout
    const files = gitPaths(['ls-tree', '-r', '--name-only', sha, ...roots], { cwd: root }).filter((file) => /\.(?:ts|tsx|mjs|cjs|js)$/.test(file) && !/\.(?:test|spec)\.|__tests__|(?:^|\/)tests?\//.test(file))
    const blobs = git(['cat-file', '--batch'], files.map((file) => `${sha}:${file}`).join('\n'))
    const text = new Map()
    let at = 0
    for (const file of files) {
      const head = blobs.indexOf('\n', at)
      const size = Number(String(blobs.subarray(at, head)).split(' ')[2])
      text.set(file, String(blobs.subarray(head + 1, head + 1 + size)))
      at = head + size + 2
    }
    return { files, readFile: (file) => text.get(file) }
  }

  test('旧案：首帧参考 5/7、人偶名字 2/3（太少 = 没附上，太多 = 全附上，都红）', async () => {
    for (const [sha, name, missed, found] of [
      ['ff44ca475f', 'compileShotOutbound', ['buildShotRowNodes', 'projectShotNode', 'projectStoryboardDesign', 'projectPlanShotsOntoCreatedNodes', 'resolveStoryboardOverride', 'shotRowPrice', 'autoReferenceShot'], 5],
      // 报告里不认对象键时是 2/3；`burnLabels: true` 这种键也算一处之后三处全中。
      ['ffb06948f4', 'burnLabels', ['CameraMoveCaptureHost', 'StagingCaptureHost', 'useDirectorOutputs'], 3],
    ]) {
      const sites = await work.callerSites([name], sourcesAt(sha))
      assert.equal(missed.filter((owner) => sites.some((site) => site.endsWith(`:${owner}`))).length, found, sites.join('\n'))
      assert.ok(sites.length <= 40, sites.join('\n'))
    }
  })

  test('点到的函数和文件各有几处：太多只给个数；没人这么叫的不占行', async () => {
    const then = sourcesAt('e298514816', ['src', 'electron', 'scripts'])
    const said = (scope, callers = '不改已有函数的行为') => work.placesText(`范围：${scope}\n调用方：${callers}\n`, 'I-a.md', then)
    // 旧案：按 Tab 连参考图那份任务书手写的数法，漏掉的正是这两个（它们经 autoReferenceFromCanvas 绕了一道）
    const file = await said('storyboardAutoReference.ts')
    assert.match(file, /^- 引用 `src\/workbench\/creation\/storyboard\/exec\/storyboardAutoReference\.ts` 的有 \d+ 个文件：/)
    for (const user of ['storyboardActionGuard.ts', 'storyboardRowActions.ts']) assert.ok(file.includes(`/exec/${user}`), file)
    const [first, second, ...more] = (await said('别的', '改 insertAutoMentions 和 noSuchFunctionHere；数法 x')).split('\n')
    assert.match(first, /^- 调用到 `insertAutoMentions` 的有 \d+ 处：.*canvasAutoReference\.ts:/)
    assert.equal(second, '- 调用到 `noSuchFunctionHere` 的按名字没查到')
    assert.deepEqual(more, [])
    assert.match(await said('electron/shared/storyboard/promptMentions.ts'), /的有 \d+ 个文件，太多不列，自己看：`node scripts\/door-map\.mjs electron\/shared\/storyboard\/promptMentions\.ts`$/)
    // merge-pr 导出一个 `main`，全仓上百个文件都有自己的 `main`
    assert.match(await said('scripts/merge-pr.mjs'), /^- 引用 `scripts\/merge-pr\.mjs` 的有 [1-9] 个文件：/)
    assert.equal(await said('把 noSuchFunctionHere 和 NoSuchFile.tsx 改好'), '')
  })

  test('写进任务书末尾：跑两次仍是一段；改几个函数就认几个，不改行为的不查', () => {
    const once = work.withCallerSites('目标：甲\n', '- a.ts:f')
    assert.equal(work.withCallerSites(once, '- a.ts:f'), once)
    assert.match(once, /## 调用到它的地方（自动）\n\n- a\.ts:f\n$/)
    assert.deepEqual(work.callerNames('调用方：改 `buildWorld` 默认的根、`cleanup()`；数法 x'), ['buildWorld', 'cleanup'])
    assert.deepEqual(work.callerNames('调用方：改 foo_bar；数法 x'), ['foo_bar'])
    assert.deepEqual(work.callerNames('调用方：改 draftNode、patchSubject 和 fooBar.ts 里的 record；数法 x'), ['draftNode', 'patchSubject'])
    assert.deepEqual(work.callerNames('调用方：不改已有函数的行为'), [])
  })
})

describe('⑯ 不另派一个人判别人做过、发现的东西', () => {
  const brief = (title, goal, scope = '只写一份报告。') => `${title}\n\n目标：${goal}\n\n## 范围\n${scope}\n\n不碰：产品代码。停点：写完就停。`
  const said = (text, options) => checker.secondCheckProblems(text, options).join()
  const OLD = brief('# Mac 二说「没人管」的六十条毛病，逐条对着主干判真假，真的进单子', '创作者真会撞上的坏事（丢东西、多花钱、密钥漏出去），一条不漏地有单子接着。')

  test('旧案：逐条判别人扫出来的清单被拦；目标里提到多花钱不算碰扣钱', () => {
    assert.match(said(OLD), /在主线上写一条会红的测试/)
    assert.match(checkDispatchBrief(OLD, { name: 'R-blitz.md' }).join(), /在主线上写一条会红的测试/)
    assert.match(said(brief('# 五百多条旧账，一条一条对着现在的代码下结论', '旧账一次理清。')), /会红的测试/)
    assert.match(said(brief('# 复核伙伴交的报告', '知道他说得对不对。')), /会红的测试/)
  })

  test('正例不拦：调研同类、合几份验过的、普通实现、写明不另派人', () => {
    for (const ok of [
      brief('# 只读核查：拆做广告片最好的账号', '创作者看完立刻明白怎么搭出来的。'),
      brief('# 只读核查：长对话别人怎么管，我们那两份补丁还要不要', '定下两份改动怎么收。'),
      brief('# 验过的九份草稿并成一车', '以后验过的草稿最多等一轮检查，不再一份一份排队。'),
      brief('# 改掉验出来的三处', '规矩只有一个家。'),
      brief('# 画一版确认卡', '创作者一眼看到逐项价格，核心改动只有一张卡。'),
      brief('# 毛病谁发现谁证', '协调不另派人复核别人的清单。'),
    ]) assert.equal(said(ok), '', ok.split('\n')[0])
    assert.equal(said(brief('# 两份并一份', '一轮检查、一次复验就能合。'), { name: 'I-compact.txt' }), '')
  })

  test('范围里写明碰那四件事就放行；验收线看标题和目标', () => {
    assert.equal(said(brief('# 复核扣费这一刀的改动', '不重复扣钱。', '扣钱那一处的改动。')), '')
    assert.equal(said(brief('# V-x 复验：付费确认', '不会重复扣钱。'), { acceptance: true }), '')
    assert.match(said(brief('# V-y 复验：按钮配色', '按钮看得清。'), { acceptance: true }), /会红的测试/)
  })

  test('派工钩子：不在 briefs 目录的任务书也拦得住', () => {
    const dir = makeTempDir('dispatch-brief')
    const file = path.join(dir, 'R-old.txt')
    fs.writeFileSync(file, OLD)
    const script = fileURLToPath(new URL('./check-dispatch-brief.mjs', import.meta.url))
    const run = () => spawnSync(process.execPath, [script, '--prompt'], { input: JSON.stringify({ tool_input: { ...TIER, prompt: `完整任务书：${file}${ANSWERS}` } }), encoding: 'utf8' })
    const blocked = run()
    assert.equal(blocked.status, 2)
    assert.match(blocked.stderr, /在主线上写一条会红的测试/)
  })
})

describe('派给 Claude 子代理的每一份都答两行：为什么不给 Gemini、照谁做', () => {
  const work = '把设置页的快捷键清单做出来。'
  const gemini = '为什么不给 Gemini：合之前最后一眼'
  const whom = '照谁做：不适用，修毛病'
  const dir = makeTempDir('whom-')
  fs.mkdirSync(path.join(dir, '资料/某页'), { recursive: true })
  fs.writeFileSync(path.join(dir, '资料/某页/照谁做.md'), '样子')
  const run = (tool_input, hook = HOOK) => spawnSync('bash', [hook], { input: JSON.stringify({ tool_name: 'Agent', tool_input: { ...TIER, ...tool_input } }), encoding: 'utf8' })
  test('空着：两条都拦，拦下的话里给出两行的样子', () => {
    const result = run({ prompt: work })
    assert.equal(result.status, 2)
    assert.match(result.stderr, /为什么不给 Gemini：<事实>/)
    assert.match(result.stderr, /照谁做：不适用，<为什么>/)
  })
  test('坏理由照拦', () => {
    for (const why of ['', '这样更快', '我来更放心', '习惯了', '更快，反正只差收尾', '这件比较难']) {
      assert.equal(checker.dispatchAnswerProblems(`${work}\n为什么不给 Gemini：${why}\n${whom}`).length, 1, why)
    }
    for (const bad of ['照谁做：看过几家', '照谁做：不适用']) assert.equal(checker.dispatchAnswerProblems(`${gemini}\n${bad}`).length, 1, bad)
  })
  test('好理由放行', () => {
    for (const why of ['合之前最后一眼', '要我签字', '它们两轮没过', '已经第三轮了', '要听他本人的录音', '只差推送']) {
      assert.deepEqual(checker.dispatchAnswerProblems(`为什么不给 Gemini：${why}\n照谁做：资料/某页/照谁做.md`, undefined, [dir]), [], why)
    }
  })
  test('写成文件链接的真路径放行', () => {
    const file = path.join(dir, '资料/某页/照谁做.md')
    assert.deepEqual(checker.dispatchAnswerProblems(`${gemini}\n照谁做：[照谁做.md](file://${file})（校验过）`), [])
  })
  test('填一个不存在的照谁做路径：拦，说出是哪个文件（01-01 Mac2 复跑放过了）', () => {
    const out = checker.dispatchAnswerProblems(`${gemini}\n照谁做：missing/照谁做.md`)
    assert.equal(out.length, 1)
    assert.match(out[0], /missing\/照谁做\.md」这个文件不存在/)
  })
  test('写额度用完：当场量，剩不到 5% 才认；还有、量不出来都拦；没写额度的不去量', () => {
    const say = (why) => `为什么不给 Gemini：${why}\n${whom}`
    const usage = (percent) => () => `Gemini Models\tWeekly Limit Remaining\t${percent}%\t2027-01-02T22:00:40Z\nClaude and GPT models\tWeekly Limit Remaining\t50%\n`
    assert.deepEqual(checker.dispatchAnswerProblems(say('额度用完了'), usage(1)), [])
    assert.match(checker.dispatchAnswerProblems(say('额度用完了'), usage(38))[0], /还剩 38%/)
    assert.match(checker.dispatchAnswerProblems(say('额度快没了，只差收尾'), usage(38))[0], /还剩 38%/)
    assert.match(checker.dispatchAnswerProblems(say('额度用完了'), () => '')[0], /量不出来/)
    checker.dispatchAnswerProblems(say('要我签字'), () => assert.fail('没写额度，不该去量'))
  })
  test('两行写在任务书里也认', () => {
    const file = path.join(makeTempDir('dispatch-answers'), 'film.md')
    fs.writeFileSync(file, `${work}\n${gemini}\n${whom}\n`)
    assert.equal(run({ prompt: `任务书：${file}` }).status, 0)
  })
  test('只读不产出的子代理类型不问', () => {
    for (const subagent_type of ['claude-code-guide', 'Explore', 'web-fetch', 'Plan']) {
      assert.equal(run({ prompt: work, subagent_type }).status, 0, subagent_type)
    }
  })
  test('检查脚本坏了：没提任务书的派工放行，提到的仍拦', () => {
    const hook = path.join(makeTempDir('dispatch-broken'), 'scripts', 'claude-hooks', 'dispatch-brief-gate.sh')
    fs.mkdirSync(path.dirname(hook), { recursive: true })
    fs.copyFileSync(HOOK, hook)
    assert.equal(run({ prompt: work }, hook).status, 1)
    assert.equal(run({ prompt: '任务书：/某处/I-x.md' }, hook).status, 2)
  })
})

describe('派工写明型号和深度', () => {
  const answers = '为什么不给 Gemini：合之前最后一眼\n照谁做：不适用，修毛病'
  const collab = makeTempDir('tiers-')
  fs.writeFileSync(path.join(collab, '派活.json'), JSON.stringify({ 派工分法: ['做法定好的实现 → medium'] }))
  const run = (tool_input) => spawnSync('bash', [HOOK], { input: JSON.stringify({ tool_name: 'Agent', tool_input: { prompt: `改一处\n${answers}`, ...tool_input } }), encoding: 'utf8', env: { ...process.env, NOMI_COLLAB_DIR: collab } })
  test('缺型号或深度就拦，分法从协作仓那一份读出来', () => {
    const result = run({ model: 'sonnet' })
    assert.equal(result.status, 2)
    assert.match(result.stderr, /派工没写 effort。.*做法定好的实现 → medium/)
  })
  test('查资料的不拦', () => {
    assert.equal(run({ subagent_type: 'web-fetch' }).status, 0)
  })
  test('派 Opus 要写两轮没过', () => {
    assert.match(run({ model: 'opus', effort: 'high' }).stderr, /两轮没过/)
    assert.equal(run({ model: 'opus', effort: 'high', prompt: `两轮没过：两次走查都红\n${answers}` }).status, 0)
  })
})
