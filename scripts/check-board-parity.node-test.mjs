// 设计图对账门岗的必红测试：每条规则一个反例（应红）+ 一个正例（应绿）。
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { BOARD_MANIFEST_FROZEN_FROM, BRAND_REQUIRED_FROM, BOARD_NAME, BOARD_STATES, PRIOR_ART_REQUIRED_FROM, checkBoardManifest, checkBoundarySheet, checkBrand, checkBrandPlacesRegistry, checkElementComponents, checkNoNewBoardManifest, checkPriorArt, checkPrBoardClaims, compareBoardManifests, findDatedBoards, formatBoardDebtReport, listBoardManifests, loadLegacyComponentBaseline, loadManifests, makeReferrerScanner, matchBoardActiveWork, parsePrBoardClaims, runBoardParity, summarizeBoardDebt } from './check-board-parity.mjs'
import { BRAND_PLACES } from '../src/design/brandPlaces.mts'
import { makeTempDir } from './_test-temp.mjs'
const base = () => ({
  board: 'Main',
  stage: 'explored',
  elements: [
    { id: 'topbar.title', label: '标题', anchor: '[data-board="topbar.title"]', status: 'implemented', assertions: ['board:Main/topbar.title'], component: 'src/ui/app-shell/shell/ShellTopBar.tsx', states: ['zh-en'] },
    { id: 'group.header', label: '分组框头', anchor: '未定', status: 'missing', owner: 'I-groupheader', component: 'src/workbench/generationCanvas/nodes/GroupHeader.tsx', states: ['empty'] },
  ],
  functionCensus: [{ function: '标题', before: '顶栏标题', after: 'topbar.title' }],
})
const run = (manifest) => checkBoardManifest({ board: 'Main', manifest })

describe('元素清单', () => {
  it('历史未定和显式锚点都能通过，已退役字段不能重新写入', () => {
    assert.deepEqual(run(base()), [])
    const m = base()
    m.decor = []
    m.elements[0].candidates = []
    assert.match(run(m).join('\n'), /decor.*已退役/)
    assert.match(run(m).join('\n'), /candidates.*已退役/)
  })
  it('anchor 必须是显式 data-board 选择器或 未定，缺失或指向别的元素必红；assertions 必须是字符串数组', () => {
    for (const anchor of [undefined, null, 1, ' ', 'button', '[data-board="other"]']) {
      const m = base()
      if (anchor === undefined) delete m.elements[0].anchor
      else m.elements[0].anchor = anchor
      m.elements[0].assertions = [3]
      assert.match(run(m).join('\n'), /anchor/)
      assert.match(run(m).join('\n'), /assertions/)
    }
  })
})

describe('R2 status 合法、元素 id 唯一', () => {
  it('反例：status 写错 → 红', () => {
    const m = base()
    m.elements[0].status = 'done'
    assert.match(run(m).join('\n'), /status 非法：done/)
  })
  it('反例：元素 id 重复 → 红', () => {
    const m = base()
    m.elements[1].id = 'topbar.title'
    assert.match(run(m).join('\n'), /元素 id 重复：topbar.title/)
  })
})

describe('R3 missing / in-progress 必须有 owner', () => {
  it('反例：missing 没写 owner → 红', () => {
    const m = base()
    delete m.elements[1].owner
    assert.match(run(m).join('\n'), /必须写 owner/)
  })
  it('反例：in-progress 没写 owner → 红', () => {
    const m = base()
    m.elements[1].status = 'in-progress'
    delete m.elements[1].owner
    assert.match(run(m).join('\n'), /in-progress，必须写 owner/)
  })
})

describe('R5 deferred / dropped 必须有用户原话和日期', () => {
  it('反例：deferred 没有 userDecision → 红', () => {
    const m = base()
    m.elements[1].status = 'deferred'
    delete m.elements[1].owner
    assert.match(run(m).join('\n'), /必须有 userDecision/)
  })
  it('反例：dropped 只有原话没有日期 → 红', () => {
    const m = base()
    m.elements[1].status = 'dropped'
    delete m.elements[1].owner
    m.elements[1].userDecision = { quote: '不要了' }
    assert.match(run(m).join('\n'), /必须有 userDecision/)
  })
  it('正例：dropped 有原话和日期 → 绿', () => {
    const m = base()
    m.elements[1].status = 'dropped'
    delete m.elements[1].owner
    m.elements[1].userDecision = { quote: '不要了', date: '2026-10-10' }
    assert.deepEqual(run(m), [])
  })
})

describe('R6 旧功能普查必须有去处', () => {
  it('反例：功能的去处指向不存在的元素 → 红', () => {
    const m = base()
    m.functionCensus = [{ function: '导出', before: '导出按钮', after: 'nowhere' }]
    assert.match(run(m).join('\n'), /旧功能「导出」没有去处/)
  })
  it('正例：去处是本板元素 → 绿', () => assert.deepEqual(run(base()), []))
})

describe('R7 states 非空且来自词表', () => {
  it('反例：states 为空 → 红', () => {
    const m = base()
    m.elements[0].states = []
    assert.match(run(m).join('\n'), /缺 states/)
  })
  it('反例：states 写了词表外的词 → 红', () => {
    const m = base()
    m.elements[0].states = ['看起来还行']
    assert.match(run(m).join('\n'), /不在状态词表里/)
  })
})

describe('R9 priorArt：2026-12-27 起是一行指路，对标资料只住设计资料库（更早的板不查这一栏）', () => {
  const day = PRIOR_ART_REQUIRED_FROM
  const check = (priorArt, { date = day, designRepo } = {}) => checkPriorArt({ board: 'Main', manifest: { ...base(), priorArt }, date, designRepo }).join('\n')
  const git = (repo, ...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim()
  // 假的设计资料库：一份对标资料，提交一次
  const designRepo = () => {
    const repo = makeTempDir('bp-design-repo-')
    fs.mkdirSync(path.join(repo, 'designs/assistant/2026-12-26-alive'), { recursive: true })
    fs.writeFileSync(path.join(repo, 'designs/assistant/2026-12-26-alive/README.md'), '# 对标\n')
    git(repo, 'init', '-q'); git(repo, 'add', '.'); git(repo, 'commit', '-qm', '对标')
    return { repo, commit: git(repo, 'rev-parse', '--short=10', 'HEAD') }
  }
  it('正例：一行指路 → 绿；没设资料库路径只核格式', () => assert.equal(check('designs/assistant/2026-12-26-alive@abcdef1'), ''))
  it('反例：什么都不写、写成旧的数组、写产品名、缺提交号、提交号写分支名 → 都红', () => {
    for (const bad of [undefined, '', [], [{ url: 'https://example.com', takeaway: 'a', decisionImpact: 'b' }], '某个产品', 'designs/assistant/2026-12-26-alive', 'designs/assistant/2026-12-26-alive@main', 'designs/assistant/alive@abcdef1']) {
      assert.match(check(bad), /priorArt 要写一行指路/, JSON.stringify(bad))
    }
  })
  it('设了资料库路径：那次提交里真有这一份 → 绿；提交号是编的、或那次提交里没有 → 红', () => {
    const { repo, commit } = designRepo()
    assert.equal(check(`designs/assistant/2026-12-26-alive@${commit}`, { designRepo: repo }), '')
    assert.match(check('designs/assistant/2026-12-26-alive@0123456789', { designRepo: repo }), /提交 0123456789 里找不到/)
    assert.match(check(`designs/assistant/2026-12-26-other@${commit}`, { designRepo: repo }), /2026-12-26-other .*里找不到/)
  })
  it('更早的板不查这一栏：旧写法、没写都不红；目录名带后缀、只有 approvedOn 也认日期', () => {
    for (const priorArt of [undefined, [{ kind: 'same-surface', product: '甲', absent: '没有' }]]) assert.equal(check(priorArt, { date: '2026-12-26' }), '')
    assert.match(check(undefined, { date: `${day}-mode-bar` }), /priorArt 要写一行指路/)
    assert.match(checkPriorArt({ board: 'Main', manifest: { approvedOn: '2026-12-28' } }).join('\n'), /priorArt 要写一行指路/)
  })
  it('真跑：新日期目录里的板没写指路 → 门岗红；前一天的目录不红', async () => {
    const root = makeTempDir('bp-prior-')
    for (const [dir, name] of [['2026-12-26', 'Old'], [day, 'Fresh']]) {
      fs.mkdirSync(path.join(root, dir))
      fs.writeFileSync(path.join(root, dir, `${name}.board.json`), JSON.stringify({ board: name, stage: 'built', elements: [], functionCensus: [] }))
    }
    const errors = await runBoardParity({ root, designRepo: '' })
    fs.rmSync(root, { recursive: true, force: true })
    assert.ok(errors.some((e) => /\[Fresh\].*priorArt/.test(e)), errors.join('\n'))
    assert.ok(!errors.some((e) => /\[Old\].*priorArt/.test(e)), errors.join('\n'))
  })
})

describe('R10 boundarySheet：2026-11-13 起的板必须带边界表（更早的板不查，写了照样查）', () => {
  const row = (over = {}) => ({ where: '参考图行', max: '30 张', source: '模型声明的参考上限', layout: '折行，超出在自己区域里滚', board: 'Main', element: 'topbar.title', ...over })
  const names = ['Main']
  const runSheet = (sheet, date = '2026-11-13') => checkBoundarySheet({ board: 'Main', manifest: { ...base(), ...(sheet === undefined ? {} : { boundarySheet: sheet }) }, date, boardNames: names })
  it('正例：完整一行 → 绿', () => assert.deepEqual(runSheet([row()]), []))
  it('正例：{ none: 原因 } → 绿', () => assert.deepEqual(runSheet({ none: '这一屏只有固定的两个按钮' }), []))
  it('正例：状态词表里有 max-count，元素可以用它', () => {
    assert.ok(BOARD_STATES.includes('max-count'))
    const m = base()
    m.elements[0].states = ['max-count']
    assert.deepEqual(run(m), [])
  })
  it('反例：2026-11-13 的板缺 boundarySheet → 红', () => assert.match(runSheet(undefined).join('\n'), /必须有 boundarySheet/))
  it('反例：空数组 → 红', () => assert.match(runSheet([]).join('\n'), /至少 1 行/))
  it('反例：缺字段（六个字段各查一遍）→ 红', () => {
    for (const field of ['where', 'max', 'source', 'layout', 'board', 'element']) {
      assert.match(runSheet([row({ [field]: '  ' })]).join('\n'), new RegExp(`boundarySheet\\[0\\] 缺 ${field}`))
    }
  })
  it('反例：板名不在同目录 → 红', () => assert.match(runSheet([row({ board: 'Nope' })]).join('\n'), /不是同目录里的板名/))
  it('反例：元素 id 不在清单里 → 红', () => assert.match(runSheet([row({ element: 'ghost' })]).join('\n'), /不是本清单的元素 id/))
  it('反例：none 为空 → 红', () => assert.match(runSheet({ none: '' }).join('\n'), /原因不能为空/))
  it('反例：既不是数组也没有 none → 红', () => assert.match(runSheet({}).join('\n'), /原因不能为空/))
  it('日期早（2026-11-12）没有 boundarySheet → 绿，不追溯', () => assert.deepEqual(runSheet(undefined, '2026-11-12'), []))
  it('日期早但写错了照样红', () => assert.match(runSheet([row({ element: 'ghost' })], '2026-11-12').join('\n'), /不是本清单的元素 id/))
  it('反例：目录名带后缀（2026-11-13-mode-bar）照样按开头的日期算 → 红；2026-11-12-mode-bar 不查', () => {
    assert.match(runSheet(undefined, '2026-11-13-mode-bar').join('\n'), /必须有 boundarySheet/)
    assert.deepEqual(runSheet(undefined, '2026-11-12-mode-bar'), [])
  })
  it('日期没给就看清单的 approvedOn', () => {
    assert.match(checkBoundarySheet({ board: 'Main', manifest: { approvedOn: '2026-11-14' }, boardNames: names }).join('\n'), /必须有 boundarySheet/)
    assert.deepEqual(checkBoundarySheet({ board: 'Main', manifest: { approvedOn: '2026-11-12' }, boardNames: names }), [])
  })
  it('真跑：日期目录 2026-11-13 的板缺边界表 → 门岗红；2026-11-12 目录不红', async () => {
    const root = makeTempDir('bp-bsheet-')
    for (const [day, name] of [['2026-11-12', 'Old'], ['2026-11-13', 'Fresh']]) {
      fs.mkdirSync(path.join(root, day))
      fs.writeFileSync(path.join(root, day, `${name}.board.json`), JSON.stringify({ board: name, stage: 'built', elements: [], functionCensus: [] }))
    }
    const errors = await runBoardParity({ root })
    fs.rmSync(root, { recursive: true, force: true })
    assert.ok(errors.some((e) => /\[Fresh\].*boundarySheet/.test(e)), errors.join('\n'))
    assert.ok(!errors.some((e) => /\[Old\].*boundarySheet/.test(e)), errors.join('\n'))
  })
})

describe('R12–R15：2026-11-15 起的板要带设计流程输入（2026-11-14 用户拍板；更早的板不追溯）', () => {
  const COMPONENT = 'src/design/Thing.tsx'
  const REFERRERS = { [COMPONENT]: ['src/workbench/PanelA.tsx', 'src/devlab/designLab/thing/thingLabKit.tsx'] }
  const referrersOf = (file) => REFERRERS[file] ?? null
  // 假板：每条新检查都齐的一张 11-15 板（只在测试里，不进 docs/design/boards/）
  const full = () => {
    const m = base()
    m.elements[1].states = ['empty', 'max-count']
    m.boundarySheet = [{ where: '分组框头', max: '99 组', source: '存储上限', layout: '折行', board: 'Main', element: 'group.header' }]
    m.components = [COMPONENT]
    m.appearsIn = [
      { place: '面板 A', files: ['src/workbench/PanelA.tsx'], board: 'Main', element: 'topbar.title' },
      { place: '设计实验室 thing 屏', files: ['src/devlab/designLab/thing/thingLabKit.tsx'], board: 'Main', element: 'topbar.title' },
    ]
    m.functionCensus = [
      { function: '标题', before: '顶栏标题', after: 'topbar.title', placement: 'direct', ifRemoved: '不知道自己在哪个项目' },
      { function: '导出', before: '顶栏按钮', after: 'group.header', placement: 'menu', frequency: '不知道', peerPlacement: '同类产品甲放在右上角菜单', ifRemoved: '交不了片' },
      { function: '旧开关', before: '顶栏', after: 'group.header', placement: 'dropped' },
    ]
    m.priorDecisions = [{ what: '顶栏只放标题', source: '用户 2026-10-10 拍板', stillValid: '算数' }]
    return m
  }
  const runNew = (manifest, date = '2026-11-15') => checkBoardManifest({ board: 'Main', manifest, date, boardNames: ['Main'], referrersOf })
  const red = (manifest, pattern, date) => assert.match(runNew(manifest, date).join('\n'), pattern)

  it('正例：每条都齐 → 绿', () => assert.deepEqual(runNew(full()), []))
  it('正例：同一张板放在 2026-11-14 目录，新栏全删 → 绿（不追溯）', () => {
    const m = full()
    for (const key of ['components', 'appearsIn', 'priorDecisions']) delete m[key]
    m.functionCensus = m.functionCensus.map(({ function: fn, before, after }) => ({ function: fn, before, after }))
    m.boundarySheet = { none: '旧板' }
    assert.deepEqual(runNew(m, '2026-11-14'), [])
    assert.deepEqual(runNew(m, '2026-11-14-mode-bar'), [])
  })
  it('目录名带后缀也按开头日期算：2026-11-15-xx 照样查', () => {
    const m = full()
    delete m.priorDecisions
    red(m, /缺 priorDecisions/, '2026-11-15-model-menu')
  })

  // R12
  it('R12 反例：appearsIn 漏了一个引用方（设计实验室的屏）→ 红', () => {
    const m = full()
    m.appearsIn = m.appearsIn.slice(0, 1)
    red(m, /thingLabKit\.tsx 直接引用了 src\/design\/Thing\.tsx，却不在 appearsIn 里/)
  })
  it('R12 正例：漏掉的引用方写进 appearsInExcluded 并写理由 → 绿；理由为空 → 红', () => {
    const m = full()
    m.appearsIn = m.appearsIn.slice(0, 1)
    m.appearsInExcluded = [{ file: 'src/devlab/designLab/thing/thingLabKit.tsx', reason: '' }]
    red(m, /appearsInExcluded\[0\] 缺 reason/)
    m.appearsInExcluded[0].reason = '只取了常量，不画这个组件'
    assert.deepEqual(runNew(m), [])
  })
  it('R12 反例：缺 appearsIn / 缺 components / 组件文件不存在 → 红', () => {
    const m = full()
    delete m.appearsIn
    red(m, /缺 appearsIn/)
    const n = full()
    delete n.components
    red(n, /缺 components/)
    const k = full()
    k.components = ['src/design/Ghost.tsx']
    red(k, /Ghost\.tsx 在仓库里找不到/)
  })
  it('R12 反例：一处没对应同目录的板 / 本清单的元素 → 红', () => {
    const m = full()
    m.appearsIn[0].board = 'Elsewhere'
    m.appearsIn[1].element = 'ghost'
    const out = runNew(m).join('\n')
    assert.match(out, /appearsIn\[0\]\.board「Elsewhere」不是同目录里的板名/)
    assert.match(out, /appearsIn\[1\]\.element「ghost」不是本清单的元素 id/)
  })
  it('R12：两个组件互相引用不算一处；{ none: 原因 } 且没有 components → 绿', () => {
    const m = full()
    m.components = [COMPONENT, 'src/workbench/PanelA.tsx']
    REFERRERS['src/workbench/PanelA.tsx'] = []
    m.appearsIn = m.appearsIn.slice(1)
    assert.deepEqual(runNew(m), [])
    delete REFERRERS['src/workbench/PanelA.tsx']
    const n = full()
    delete n.components
    n.appearsIn = { none: '安装窗口只有这一处，不复用生产组件' }
    assert.deepEqual(runNew(n), [])
  })

  // R13
  it('R13 反例：收进菜单的普查项缺「多久用一次」→ 红', () => {
    const m = full()
    delete m.functionCensus[1].frequency
    red(m, /旧功能「导出」收进菜单，缺 frequency/)
  })
  it('R13 反例：收进菜单缺「同类产品放在哪」/ 留下来的缺「删掉它会做错什么」/ 去处种类写错 → 红', () => {
    const m = full()
    delete m.functionCensus[1].peerPlacement
    delete m.functionCensus[0].ifRemoved
    m.functionCensus[2].placement = 'hidden'
    const out = runNew(m).join('\n')
    assert.match(out, /缺 peerPlacement/)
    assert.match(out, /旧功能「标题」留下来了，缺 ifRemoved/)
    assert.match(out, /旧功能「旧开关」缺 placement/)
  })
  it('R13 正例：删掉的项不用写 ifRemoved（full 里的「旧开关」）', () => assert.deepEqual(runNew(full()), []))

  // R14
  it('R14 反例：缺「以前定过什么」→ 红', () => {
    const m = full()
    delete m.priorDecisions
    red(m, /缺 priorDecisions/)
  })
  it('R14 反例：一行缺「现在还算不算数」/ 空数组 / notFound 为空 → 红；写了查了哪里 → 绿', () => {
    const m = full()
    delete m.priorDecisions[0].stillValid
    red(m, /priorDecisions\[0\] 缺 stillValid/)
    m.priorDecisions = []
    red(m, /至少 1 行/)
    m.priorDecisions = { notFound: '' }
    red(m, /notFound: 查了哪里/)
    m.priorDecisions = { notFound: '查了拍板记录、计划表、这块组件注释里的「用户拍板」，没查到' }
    assert.deepEqual(runNew(m), [])
  })

  // R15
  it('R15 反例：有 max-count 的元素没被边界表指到 → 红', () => {
    const m = full()
    m.boundarySheet[0].element = 'topbar.title'
    red(m, /元素 group\.header 的状态有 max-count，会被数据撑开，但没有一行的 element 指到它/)
  })
  it('R15 反例：边界表写 { none } 却有 long-text 的元素 → 红', () => {
    const m = full()
    m.elements[0].states = ['zh-en', 'long-text']
    m.boundarySheet = { none: '没有会被撑开的地方' }
    const out = runNew(m).join('\n')
    assert.match(out, /元素 topbar\.title 的状态有 long-text.*边界表写了 \{ none \}/)
    assert.match(out, /元素 group\.header 的状态有 max-count/)
  })

  it('真跑：日期目录 2026-11-15 的板缺新栏 → 门岗红；2026-11-14 目录同一张不红', async () => {
    const root = makeTempDir('bp-inputs-')
    for (const [day, name] of [['2026-11-14', 'Old'], ['2026-11-15', 'Fresh']]) {
      fs.mkdirSync(path.join(root, day))
      fs.writeFileSync(path.join(root, day, `${name}.board.json`), JSON.stringify({ board: name, stage: 'built', boundarySheet: { none: '只有固定按钮' }, elements: [], functionCensus: [] }))
    }
    const errors = await runBoardParity({ root })
    fs.rmSync(root, { recursive: true, force: true })
    for (const pattern of [/缺 appearsIn/, /缺 priorDecisions/]) {
      assert.ok(errors.some((e) => e.startsWith('[Fresh]') && pattern.test(e)), `${pattern}\n${errors.join('\n')}`)
    }
    assert.ok(!errors.some((e) => e.startsWith('[Old]')), errors.join('\n'))
  })
})

describe('R12 引用方扫描（makeReferrerScanner）：只看直接引用；桶文件换成从桶里取了组件的文件；测试和只取类型的不算', () => {
  it('在临时仓库里数引用方', (t) => {
    const root = makeTempDir('bp-referrers-')
    const write = (rel, text) => {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
      fs.writeFileSync(path.join(root, rel), text)
    }
    write('src/design/Thing.tsx', 'export function Thing() { return null }\nexport type ThingProps = {}\n')
    write('src/design/Other.tsx', 'export function Other() { return null }\n')
    write('src/design/index.ts', "export { Thing } from './Thing'\nexport type { ThingProps } from './Thing'\nexport { Other } from './Other'\n")
    write('src/workbench/Direct.tsx', "import { Thing } from '../design/Thing'\nexport const a = Thing\n")
    write('src/workbench/ViaBarrel.tsx', "import { Thing, Other } from '../design'\nexport const b = [Thing, Other]\n")
    write('src/workbench/OtherOnly.tsx', "import { Other } from '../design'\nexport const c = Other\n")
    write('src/workbench/TypeOnly.tsx', "import type { ThingProps } from '../design/Thing'\nexport type D = ThingProps\n")
    write('src/workbench/Lazy.tsx', "export const load = () => import('../design/Thing')\n")
    write('src/workbench/LazyTemplate.tsx', 'export const load = () => import(`../design/Thing`)\n')
    write('src/workbench/Interpolated.tsx', 'export const render = async () => `${(await import(\'../design/Thing\')).Thing()}`\n')
    write('src/workbench/TypeQuery.ts', "type T = import('../design/Thing').ThingProps\ntype Module = typeof import('../design/Thing')\n")
    write('src/workbench/Notes.ts', "const note = `import { Thing } from '../design/Thing'` // import('../design/Thing')\n")
    write('src/workbench/Direct.test.tsx', "import { Thing } from '../design/Thing'\n")
    write('src/devlab/designLab/thing/thingLabKit.tsx', "import { Thing } from '../../../design/Thing'\nexport const e = Thing\n")
    write('src/workbench/Deep.tsx', "import { a } from './Direct'\nexport const f = a\n")
    const stat = t.mock.method(fs, 'statSync')
    const scan = makeReferrerScanner(root)
    const probes = stat.mock.calls.filter(call => call.arguments[0] === path.join(root, 'src/design/Thing.tsx'))
    stat.mock.restore()
    assert.ok(probes.length <= 1, `同一路径重复查了 ${probes.length} 次`)
    const got = scan('src/design/Thing.tsx')
    assert.ok(scan('src/design/Ghost.tsx') === null)
    // 本轮存在的和不存在的文件都不能带入下一轮。新加的 .ts 优先于 .tsx。
    write('src/design/Thing.ts', 'export const Thing = 1')
    const fresh = makeReferrerScanner(root)
    assert.deepEqual(fresh('src/design/Thing.ts'), got)
    assert.deepEqual(fresh('src/design/Thing.tsx'), [])
    fs.rmSync(root, { recursive: true, force: true })
    assert.deepEqual(got, ['src/devlab/designLab/thing/thingLabKit.tsx', 'src/workbench/Direct.tsx', 'src/workbench/Interpolated.tsx', 'src/workbench/Lazy.tsx', 'src/workbench/LazyTemplate.tsx', 'src/workbench/ViaBarrel.tsx'])
  })
})

describe('compareBoardManifests：出图依据栏不算合同差异', () => {
  const manifest = () => ({ Main: { ...base(), functionCensus: [{ function: '标题', before: '顶栏标题', after: 'topbar.title' }] } })
  it('只补 components / appearsIn / priorDecisions 和普查新列 → 无差异', () => {
    const head = manifest()
    Object.assign(head.Main, { components: ['src/design/Thing.tsx'], appearsIn: { none: '一处' }, appearsInExcluded: [], priorDecisions: { notFound: '查了拍板记录' } })
    Object.assign(head.Main.functionCensus[0], { placement: 'menu', frequency: '不知道', peerPlacement: '右上角', ifRemoved: '找不到' })
    assert.equal(compareBoardManifests(manifest(), head).changed, false)
  })
  it('元素、普查去处、先例变了 → 照旧算差异', () => {
    const elementChanged = manifest()
    elementChanged.Main.elements[0].status = 'missing'
    assert.equal(compareBoardManifests(manifest(), elementChanged).changed, true)
    const censusChanged = manifest()
    censusChanged.Main.functionCensus[0].after = 'group.header'
    assert.equal(compareBoardManifests(manifest(), censusChanged).changed, true)
    const priorChanged = manifest()
    priorChanged.Main.priorArt = 'designs/canvas/2026-12-27-a@abcdef1'
    assert.equal(compareBoardManifests(manifest(), priorChanged).changed, true)
  })
})

describe('R8 PR 认领的拍板图元素必须有去处', () => {
  const body = ['## 拍板图', '- Main: topbar.title, group.header', '', '## 功能分类', '无']
  it('解析：只读 ## 拍板图 一节', () => {
    assert.deepEqual(parsePrBoardClaims(body.join('\n')), [{ board: 'Main', ids: ['topbar.title', 'group.header'] }])
  })
  it('没有这一节 → 不认领、照过', () => assert.deepEqual(parsePrBoardClaims('## 功能分类\n无'), []))
  it('反例：认领的元素还是 missing → 红', () => {
    const manifests = { Main: base() }
    assert.match(checkPrBoardClaims(body.join('\n'), manifests).join('\n'), /group\.header 还是 missing/)
  })
  it('反例：认领的元素不在清单里 → 红', () => {
    const manifests = { Main: base() }
    assert.match(checkPrBoardClaims('## 拍板图\n- Main: 不存在的元素', manifests).join('\n'), /不在清单里/)
  })
  it('正例：认领的元素是 implemented 且带显式 anchor → 绿；anchor 仍为 未定 或伪造 manifestOnly="false" → 红；真实无画稿板自动豁免', () => {
    const manifests = { Main: base() }
    assert.deepEqual(checkPrBoardClaims('## 拍板图\n- Main: topbar.title', manifests), [])
    const unanchored = base()
    unanchored.elements[0].anchor = '未定'
    unanchored.manifestOnly = 'false'
    assert.match(run(unanchored).join('\n'), /manifestOnly 必须是布尔值/)
    assert.match(checkPrBoardClaims('## 拍板图\n- Main: topbar.title', { Main: unanchored }).join('\n'), /anchor 必须是 \[data-board="topbar\.title"\]/)
    const realManifests = loadManifests()
    assert.equal(realManifests.AgentPermissionTiers.__hasArtboard, false)
    assert.equal(realManifests.Onboarding.__hasArtboard, true)
  })
  it('pending 收集器：还没 implemented 的认领进 pending、不进 errors；清单里没有的照样进 errors', () => {
    const manifests = { Main: base() }
    const pending = []
    assert.deepEqual(checkPrBoardClaims(body.join('\n'), manifests, { pending }), [])
    assert.match(pending.join('\n'), /group\.header 还是 missing/)
    assert.match(checkPrBoardClaims('## 拍板图\n- Main: 不存在的元素', manifests, { pending: [] }).join('\n'), /不在清单里/)
  })
  it('pending 收集器只收 missing / in-progress：缺用户原话的 deferred、非法状态照样进 errors', () => {
    const m = base()
    m.elements[1].status = 'deferred'
    delete m.elements[1].owner
    const pending = []
    assert.match(checkPrBoardClaims('## 拍板图\n- Main: group.header', { Main: m }, { pending }).join('\n'), /group\.header 还是 deferred/)
    assert.deepEqual(pending, [])
    m.elements[1].status = 'half-done'
    assert.match(checkPrBoardClaims('## 拍板图\n- Main: group.header', { Main: m }, { pending: [] }).join('\n'), /group\.header 还是 half-done/)
  })
  it('正例：deferred 带用户原话和日期 → 绿', () => {
    const m = base()
    m.elements[1].status = 'deferred'
    delete m.elements[1].owner
    m.elements[1].userDecision = { quote: '先放着', date: '2026-10-10' }
    assert.deepEqual(checkPrBoardClaims('## 拍板图\n- Main: group.header', { Main: m }), [])
  })
})

describe('门岗结构：默认路径不 import 也不调用 playwright', () => {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const gate = fs.readFileSync(path.join(here, 'check-board-parity.mjs'), 'utf8')
  const staticImports = gate.split('\n').filter((line) => /^import/.test(line))
  it('静态 import 里没有 playwright', () => {
    assert.equal(staticImports.some((line) => /playwright/.test(line)), false)
  })
  it('默认模式真跑通：PLAYWRIGHT_BROWSERS_PATH 指空目录也 exit 0', () => {
    const empty = fs.mkdtempSync(path.join(process.env.TMPDIR || process.env.TEMP || '.', 'bp-nobrowser-'))
    const r = spawnSync(process.execPath, [path.join(here, 'check-board-parity.mjs')], {
      env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: empty },
      encoding: 'utf8',
    })
    fs.rmSync(empty, { recursive: true, force: true })
    assert.equal(r.status, 0, r.stdout + r.stderr)
  })
})

describe('其它日期目录的板（2026-10-16：新板对门岗和合并前扫描都不可见）', () => {
  const tmpRoot = () => fs.mkdtempSync(path.join(process.env.TMPDIR || process.env.TEMP || '.', 'bp-dated-'))
  const writeBoard = (root, day, board, manifest) => {
    const dir = path.join(root, day)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, `${board}.board.json`), JSON.stringify(manifest))
    return dir
  }
  const textOnly = (overrides = {}) => ({
    board: 'TextOnly', stage: 'built', manifestOnly: true,
    elements: [{ id: 'tier.popover', label: '弹层', anchor: '未定', status: 'implemented', assertions: ['board:TextOnly/tier.popover'], component: 'src/workbench/ai/v4/AgentPanelV4Composer.tsx', states: ['zh-en'], ...overrides }],
    functionCensus: [{ function: '旧弹层', before: '三档', after: 'tier.popover' }],
  })
  it('正例：只有清单的新板被找到，且 `## 拍板图` 能认领到它', async () => {
    const root = tmpRoot()
    writeBoard(root, 'later-day', 'TextOnly', textOnly())
    writeBoard(root, 'later-day', 'Drawn', { board: 'Drawn', stage: 'built', elements: [], functionCensus: [] })
    const found = findDatedBoards(root)
    assert.deepEqual(found.map((entry) => entry.board).sort(), ['Drawn', 'TextOnly'])
    const manifests = loadManifests(root)
    assert.deepEqual(checkPrBoardClaims('## 拍板图\n- TextOnly: tier.popover', manifests), [])
    fs.rmSync(root, { recursive: true, force: true })
  })
})

describe('V-1203 复验 R1：跨日期同名板——校验按「日期目录 + 板名」逐张读，同名不能互相顶替', () => {
  const tmpRoot = () => fs.mkdtempSync(path.join(process.env.TMPDIR || process.env.TEMP || '.', 'bp-dup-'))
  const good = { board: 'ReviewProbe', stage: 'built', elements: [{ id: 'probe', anchor: '[data-board="probe"]', status: 'implemented', assertions: ['board:ReviewProbe/probe-ok'], component: 'src/workbench/Probe.tsx', states: ['zh-en'] }], functionCensus: [{ function: 'old', after: 'probe' }] }
  const bad = { board: 'ReviewProbe', stage: 'built', elements: [{ id: 'probe', anchor: '未定', status: 'implemented', assertions: ['NEVER_EXISTS_V1203_R1'], states: [] }], functionCensus: [{ function: 'old', after: 'missing' }] }
  const setup = () => {
    const root = tmpRoot()
    for (const [day, manifest] of [['2099-01-01', good], ['2099-01-02', bad]]) {
      const dir = path.join(root, day); fs.mkdirSync(dir)
      fs.writeFileSync(path.join(dir, 'ReviewProbe.board.json'), JSON.stringify(manifest))
    }
    return { root }
  }
  it('第二份坏清单报它自己的状态与去处错误，且同名本身也红', async () => {
    const { root } = setup()
    const errors = (await runBoardParity({ root })).filter((e) => e.includes('ReviewProbe'))
    fs.rmSync(root, { recursive: true, force: true })
    for (const pattern of [/缺 states/, /没有去处/, /同名/]) assert.ok(errors.some((e) => pattern.test(e)), errors.join('\n'))
  })
  it('反例：PR 按板名认领一张重名板 → 红（认领有歧义，不能挑第一份当真）', () => {
    const { root } = setup()
    const errors = checkPrBoardClaims('## 拍板图\n- ReviewProbe: probe', loadManifests(root))
    fs.rmSync(root, { recursive: true, force: true })
    assert.ok(errors.some((e) => /重名|歧义/.test(e)), errors.join('\n'))
  })
  it('发现器把日期目录带进身份：两张同名板都被找到', () => {
    const { root } = setup()
    const found = findDatedBoards(root).map((entry) => `${path.basename(entry.dir)}/${entry.board}`).sort()
    fs.rmSync(root, { recursive: true, force: true })
    assert.deepEqual(found, ['2099-01-01/ReviewProbe', '2099-01-02/ReviewProbe'])
  })
})

describe('板名：磁盘上每一张板名都能被 ## 拍板图 解析（2026-10-24：IconsF1 / ComposerB3 / Director3dbox 带数字认不出）', () => {
  const onDisk = findDatedBoards().map((b) => b.board)
  it('每张板的名字都符合板名规则，且认领行解析得出来', () => {
    assert.ok(onDisk.length > 0, '应读到日期目录里的板')
    for (const board of onDisk) {
      assert.match(board, BOARD_NAME, `${board}.board.json 的名字不符合板名规则，认领行认不出它`)
      assert.deepEqual(parsePrBoardClaims(`## 拍板图\n- ${board}: x`), [{ board, ids: ['x'] }], `${board} 认领不出来`)
    }
  })
  it('反例：带数字的板名照样认得出', () => {
    assert.deepEqual(parsePrBoardClaims('## 拍板图\n- IconsF1: node.toolbar, topbar'), [{ board: 'IconsF1', ids: ['node.toolbar', 'topbar'] }])
  })
})

describe('R17 元素 component 必填（非 dropped 且非 change=remove 必须写 component）', () => {
  const validElement = (overrides = {}) => ({
    id: 'ask.cost',
    label: '费用确认条',
    anchor: '未定',
    status: 'missing',
    owner: 'T-1',
    change: 'new',
    states: ['zh-en'],
    ...overrides,
  })
  const fullManifest = (elements) => ({
    board: 'SpendAskSplit',
    approvedOn: '2026-11-15',
    stage: 'built',
    boundarySheet: { none: '固定单行确认条' },
    appearsIn: { none: '只在对话输入框上方出现一次' },
    priorDecisions: { notFound: '首次拆开付费确认条' },
    elements,
    functionCensus: [],
  })

  it('反例（付费确认板漏填）：既不是 dropped 也不是 change=remove 却缺 component → 必须红', () => {
    const manifest = fullManifest([
      validElement({ id: 'ask.title', status: 'implemented', change: 'remove', assertions: ['board:Main/topbar.title'], owner: undefined }),
      validElement({ id: 'ask.old', status: 'dropped', owner: undefined, userDecision: { quote: '不要了', date: '2026-11-15' } }),
      validElement({ id: 'ask.cost', status: 'missing', change: 'new' }),
      validElement({ id: 'ask.params', status: 'implemented', change: 'changed', assertions: ['board:Main/topbar.title'], owner: undefined }),
    ])
    const errors = checkBoardManifest({ board: 'SpendAskSplit', manifest, date: '2026-11-15-spend-ask-split' })
    const joined = errors.join('\n')
    assert.match(joined, /ask\.cost.*component/)
    assert.match(joined, /ask\.params.*component/)
    assert.doesNotMatch(joined, /ask\.title.*component/, 'change=remove 不需要 component')
    assert.doesNotMatch(joined, /ask\.old.*component/, 'dropped 不需要 component')
  })

  it('正例：补齐 component（字符串或 { file, action }）或标 dropped / change=remove → 整张板 0 错绿', () => {
    const manifest = fullManifest([
      validElement({ id: 'ask.title', status: 'implemented', change: 'remove', assertions: ['board:Main/topbar.title'], owner: undefined }),
      validElement({ id: 'ask.old', status: 'dropped', owner: undefined, userDecision: { quote: '不要了', date: '2026-11-15' } }),
      validElement({ id: 'ask.cost', status: 'missing', change: 'new', component: 'src/workbench/ai/v4/SpendConfirmBar.tsx' }),
      validElement({ id: 'ask.params', status: 'implemented', change: 'changed', assertions: ['board:Main/topbar.title'], owner: undefined, component: { file: 'src/workbench/ai/v4/SpendConfirmBar.tsx', action: '改' } }),
    ])
    const errors = checkBoardManifest({ board: 'SpendAskSplit', manifest, date: '2026-11-15-spend-ask-split' })
    assert.deepEqual(errors, [])
  })

  it('反例：component 写成空串或空对象也红', () => {
    const manifest = fullManifest([
      validElement({ id: 'a.empty', component: '   ' }),
      validElement({ id: 'b.emptyObj', component: { file: '  ', action: '新' } }),
    ])
    const errors = checkBoardManifest({ board: 'SpendAskSplit', manifest, date: '2026-11-15-spend-ask-split' })
    assert.match(errors.join('\n'), /a\.empty.*component/)
    assert.match(errors.join('\n'), /b\.emptyObj.*component/)
  })

  it('端到端 runBoardParity：新板（哪怕目录日期 2026-11-15）缺 component 必红，补齐后转绿', async () => {
    const root = makeTempDir('bp-r17-')
    try {
      const dir = path.join(root, '2026-11-15-spend-ask-split'); fs.mkdirSync(dir)
      const manifest = fullManifest([
        validElement({ id: 'ask.title', status: 'missing', change: 'remove', owner: 'T-1' }),
        validElement({ id: 'ask.cost', status: 'missing', change: 'new', owner: 'T-1' }),
      ])
      fs.writeFileSync(path.join(dir, 'SpendAskSplit.board.json'), JSON.stringify(manifest))
      const redErrors = (await runBoardParity({ root })).filter((e) => e.includes('SpendAskSplit'))
      assert.ok(redErrors.some((e) => /ask\.cost.*component/.test(e)), redErrors.join('\n'))
      assert.ok(!redErrors.some((e) => /ask\.title.*component/.test(e)), 'change=remove 不红')

      manifest.elements[1].component = 'src/workbench/ai/v4/SpendConfirmBar.tsx'
      fs.writeFileSync(path.join(dir, 'SpendAskSplit.board.json'), JSON.stringify(manifest))
      const greenErrors = (await runBoardParity({ root })).filter((e) => e.includes('SpendAskSplit'))
      assert.deepEqual(greenErrors, [])
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('存量棘轮只减不增：历史冻结板在上限内放行，多漏 1 格立刻红；不在表内的新板上限 0', () => {
    const legacy = loadLegacyComponentBaseline()
    assert.ok(Object.keys(legacy).length > 0, '存量冻结表应非空')
    assert.equal(Object.hasOwn(legacy, '2026-11-07-onboarding/Onboarding'), false, '已 0 缺口的板不进冻结表')
    const oneMissing = { board: 'LegacyDemo', elements: [validElement({ id: 'e1' })] }
    const twoMissing = { board: 'LegacyDemo', elements: [validElement({ id: 'e1' }), validElement({ id: 'e2' })] }
    assert.deepEqual(checkElementComponents({ board: 'LegacyDemo', manifest: oneMissing, date: '2026-10-08', legacyComponentCounts: { '2026-10-08/LegacyDemo': 1 } }), [])
    assert.match(
      checkElementComponents({ board: 'LegacyDemo', manifest: twoMissing, date: '2026-10-08', legacyComponentCounts: { '2026-10-08/LegacyDemo': 1 } }).join('\n'),
      /涨到了 2 个（存量冻结上限 1/,
    )
  })
})

describe('拍板图欠账汇总与标红（summarizeBoardDebt / formatBoardDebtReport / matchBoardActiveWork）', () => {
  const rec = (board, dirName, elements, approvedOn) => ({
    board,
    dirName,
    boardKey: `${dirName}/${board}`,
    approvedOn,
    manifest: { board, approvedOn, elements },
  })

  it('超过 3 天有 missing 且无在途 PR/分支 → 标红列出；全部 implemented/dropped 绝不误报', () => {
    const records = [
      rec('UnclaimedOld', '2026-11-10-unclaimed-old', [{ id: 'a', status: 'missing', owner: 'unassigned' }, { id: 'b', status: 'in-progress', owner: 'x' }], '2026-11-10'),
      rec('Boundary3d', '2026-11-19-boundary', [{ id: 'a', status: 'missing', owner: 'x' }], '2026-11-19'),
      rec('InProgressOnly', '2026-11-01-inprog', [{ id: 'a', status: 'in-progress', owner: 'x' }], '2026-11-01'),
      rec('DoneAll', '2026-11-01-done', [
        { id: 'a', status: 'implemented', assertions: ['x'] },
        { id: 'b', status: 'dropped', userDecision: { quote: '不要', date: '2026-11-01' } },
        { id: 'c', status: 'deferred', userDecision: { quote: '推迟', date: '2026-11-01' } },
      ], '2026-11-01'),
    ]
    const summary = summarizeBoardDebt(records, { now: new Date('2026-11-22T00:00:00Z') })
    assert.equal(summary.totalBoards, 4)
    assert.equal(summary.owedBoards, 3)
    assert.equal(summary.overdueBoards, 1)
    assert.deepEqual(summary.boards.map((b) => b.board), ['UnclaimedOld', 'Boundary3d', 'InProgressOnly'])
    assert.equal(summary.boards[0].overdue, true)
    assert.equal(summary.boards[0].ageDays, 12)
    assert.equal(summary.boards[1].overdue, false, '刚好 3 天不标超期（超过 3 天才标红）')
    assert.equal(summary.boards[2].overdue, false, '没有 missing、只有 in-progress 不标超期红')

    const textColor = formatBoardDebtReport(summary, { color: true })
    assert.ok(textColor.includes('\u001b[31m'), 'color=true 时超期项必须用 ANSI 红色高亮')
    assert.match(textColor, /🔴 \[超期\] 2026-11-10-unclaimed-old\/UnclaimedOld/)
    assert.doesNotMatch(textColor, /DoneAll/)

    const cleanSummary = summarizeBoardDebt([records[3]], { now: new Date('2026-11-22T00:00:00Z') })
    assert.equal(cleanSummary.owedBoards, 0)
    assert.match(formatBoardDebtReport(cleanSummary), /无欠账/)
  })

  it('有在途 PR（## 拍板图认领 / owner #PR）或未合入分支在做 → 不标红并展示在途项', () => {
    const rClaim = rec('SpendAskSplit', '2026-11-15-spend-ask-split', [{ id: 'ask.cost', status: 'missing', owner: 'T-1' }], '2026-11-15')
    const rBranch = rec('Director3dbox', '2026-10-16', [{ id: 'd.1', status: 'missing', owner: 'feat/director-3dbox-switch' }], '2026-10-04')
    const prs = [{ number: 1548, title: 'feat: spend ask', headRefName: 'feat/spend-ask-split', body: '## 拍板图\n- SpendAskSplit: ask.cost' }]
    const branches = ['origin/feat/spend-ask-split', 'feat/director-3dbox-switch']

    assert.deepEqual(matchBoardActiveWork(rClaim, { prs, branches }).map((w) => w.ref), ['#1548'])
    assert.deepEqual(matchBoardActiveWork(rBranch, { prs, branches }).map((w) => w.ref), ['feat/director-3dbox-switch'])

    // 拍板日期之前的旧分支不能掩盖新板欠账；PR 正文里顺口提到别的板 slug 也不算认领
    const rOnboarding = rec('Onboarding', '2026-11-07-onboarding', [{ id: 'o.1', status: 'missing', owner: 'S7a' }], '2026-11-07')
    const rComposer = rec('ComposerB3', '2026-10-18', [{ id: 'c.1', status: 'missing', owner: 'I-b1a' }], '2026-10-18')
    const staleBranch = { name: 'origin/feat/model-onboarding-discovery-20260912', committedAtMs: Date.UTC(2026, 8, 12) }
    const unrelatedPr = { number: 1615, title: 'test(shell): 顶栏入口接线', headRefName: 'test/nomi-entry-topbar-wiring', body: '顺带提了一句 composer-b3 历史背景' }
    assert.deepEqual(matchBoardActiveWork(rOnboarding, { prs: [], branches: [staleBranch] }), [])
    assert.deepEqual(matchBoardActiveWork(rComposer, { prs: [unrelatedPr], branches: [] }), [])

    const summary = summarizeBoardDebt([rClaim, rBranch], { now: new Date('2026-11-22T00:00:00Z'), prs, branches })
    assert.equal(summary.overdueBoards, 0)
    assert.match(formatBoardDebtReport(summary), /#1548 \(feat\/spend-ask-split\)/)
    assert.match(formatBoardDebtReport(summary), /feat\/director-3dbox-switch/)
  })

  it('listBoardManifests 作为唯一板读取器，能读出仓库全部已批板', () => {
    const records = listBoardManifests()
    assert.ok(records.length === findDatedBoards().length)
    assert.ok(records.some((r) => r.board === 'Onboarding' && r.approvedOn === '2026-11-07'))
  })
})

describe('用户拍板来源只查相对共同祖先新增或修改的板', () => {
  it('拦住两张把派工当拍板的板，放行未动旧板、协调拍板和可追溯来源', async () => {
    const sandbox = makeTempDir('bp-approval-')
    const dir = path.join(sandbox, 'docs/design/boards/2026-10-08')
    fs.mkdirSync(dir, { recursive: true })
    const git = (...args) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.org', ...args], { cwd: sandbox })
    const write = (board, approval) => fs.writeFileSync(path.join(dir, board + '.board.json'), JSON.stringify({ ...base(), board, approval }))
    git('init', '-q')
    write('Chrome', { approver: '用户' })
    write('PromptAssistInline', { approver: '用户' })
    write('PromptSlashMenu', { approver: '用户' })
    git('add', '.')
    git('commit', '-qm', 'legacy')
    git('tag', 'baseline')
    const dispatch = { approver: '用户（#2108 实现指令）', quote: 'CONFIRMED — Proceed end-to-end immediately...' }
    write('PromptAssistInline', dispatch)
    write('PromptSlashMenu', dispatch)
    write('Chrome', { approver: 'Mac 协调' })
    git('add', '.')
    git('commit', '-qm', 'dispatch')
    const check = () => runBoardParity({ repoRoot: sandbox, baseRef: 'baseline' })
    const errors = await check()
    assert.equal(errors.length, 2, errors.join('\n'))
    for (const board of ['PromptSlashMenu', 'PromptAssistInline']) {
      assert.ok(errors.some(error => error.includes(board + '.board.json') && error.includes('approval.source')))
    }
    write('PromptAssistInline', { approver: '用户', source: '#2108' })
    for (const source of [' ', 2108, '实现指令', 'https://github.com/org/repo']) {
      write('PromptSlashMenu', { approver: ' 用户 ', source })
      assert.match((await check()).join('\n'), /PromptSlashMenu\.board\.json.*approval\.source/)
    }
    for (const source of ['https://github.com/aqm857886159/Nomi/issues/2108#issuecomment-7963225323', '见 D-1127-new-card-default']) {
      write('PromptSlashMenu', { approver: '用户', source })
      assert.deepEqual(await check(), [])
    }
  })
})

describe('R18 品牌规则（一题三问，2026-12-27 起的板必填 brand）', () => {
  it('登记表本身：src/design/brandPlaces.mts 合法（shows / as / why）且能拦截非法条目', () => {
    assert.deepEqual(checkBrandPlacesRegistry(BRAND_PLACES), [])
    const bad = {
      a: { shows: 'badge', why: '错类型' },
      b: { shows: 'figure', why: '缺 as' },
      c: { shows: 'logo', as: 'head', why: 'logo 不能写 as' },
      d: { shows: 'none', why: '   ' },
    }
    const out = checkBrandPlacesRegistry(bad).join('\n')
    assert.match(out, /a\.shows 非法/)
    assert.match(out, /b 是 figure，as 必须是/)
    assert.match(out, /c 不是 figure，不能写 as/)
    assert.match(out, /d 缺 why/)
  })

  it('例 1（红）：「存提示词」按钮挂着 N → 未登记，红', () => {
    assert.equal(Object.hasOwn(BRAND_PLACES, 'savePrompt'), false)
    const errors = checkBrand({ board: 'PromptSave', manifest: { brand: { shows: 'logo', place: 'savePrompt' } }, date: BRAND_REQUIRED_FROM })
    assert.match(errors.join('\n'), /savePrompt.*未在 src\/design\/brandPlaces\.mts 登记/)
  })

  it('例 2（红）：新加一个 /showcase/ 页面族，没登记 → 红', () => {
    assert.equal(Object.hasOwn(BRAND_PLACES, 'siteShowcase'), false)
    const errors = checkBrand({ board: 'SiteShowcase', manifest: { brand: { shows: 'figure', place: 'siteShowcase' } }, date: BRAND_REQUIRED_FROM })
    assert.match(errors.join('\n'), /siteShowcase.*未在 src\/design\/brandPlaces\.mts 登记/)
  })

  it('例 3（红）：新样张清单不写 brand → 红，且报错里直接印一题三问', () => {
    const out = checkBrand({ board: 'FreshBoard', manifest: {}, date: BRAND_REQUIRED_FROM }).join('\n')
    assert.match(out, /必须写 brand: \{ shows, place 或 why \}/)
    assert.match(out, /1\. 创作者这一刻在担心吗/)
    assert.match(out, /2\. 这一屏已经有一个纸人了吗/)
    assert.match(out, /3\. 这里是谁在说话/)
    assert.match(out, /纸人旁边一定有 Nomi 这个名字/)
  })

  it('例 4（红）：花钱确认卡里放纸人 → 未登记，红（编译期拦截随 #125 第二步落地）', () => {
    assert.equal(Object.hasOwn(BRAND_PLACES, 'spendConfirm'), false)
    const errors = checkBrand({ board: 'SpendConfirm', manifest: { brand: { shows: 'figure', place: 'spendConfirm' } }, date: BRAND_REQUIRED_FROM })
    assert.match(errors.join('\n'), /spendConfirm.*未在 src\/design\/brandPlaces\.mts 登记/)
  })

  it('例 5（登记表结构）：聊天面板里没说话时头大、聊起来以后头小，都从一条边后面探头', () => {
    assert.deepEqual(BRAND_PLACES.panelGreeting, { shows: 'figure', as: 'peek', headWidth: 96, why: '新开一段聊天，还没说话' })
    assert.deepEqual(BRAND_PLACES.panelHeader, { shows: 'figure', as: 'peek', headWidth: 56, why: '聊起来以后，说明它在做什么' })
  })

  it('例 6（绿）：价格页写 none「只讲价钱」→ 绿', () => {
    assert.deepEqual(BRAND_PLACES.sitePricing, { shows: 'none', why: '只讲价钱' })
    assert.deepEqual(checkBrand({ board: 'SitePricing', manifest: { brand: { shows: 'none', why: '只讲价钱' } }, date: BRAND_REQUIRED_FROM }), [])
    assert.deepEqual(checkBrand({ board: 'SitePricing', manifest: { brand: { shows: 'none', place: 'sitePricing', why: '只讲价钱' } }, date: BRAND_REQUIRED_FROM }), [])
    assert.deepEqual(checkBrand({ board: 'SitePricing', manifest: { brand: { shows: 'none', place: 'sitePricing' } }, date: BRAND_REQUIRED_FROM }), [])
  })

  it('例 7（绿）：设置页一个小改动写 none「设置里不放」→ 绿，一行就过', () => {
    assert.deepEqual(checkBrand({ board: 'SettingsTweak', manifest: { brand: { shows: 'none', why: '设置里不放' } }, date: BRAND_REQUIRED_FROM }), [])
  })

  it('例 8（绿）：旧样张（12-27 以前）不追溯 → 绿；写了错的照样红', () => {
    assert.deepEqual(checkBrand({ board: 'OldBoard', manifest: {}, date: '2026-12-26' }), [])
    assert.deepEqual(checkBrand({ board: 'OldBoard', manifest: {}, date: '2026-12-26-brand-figure' }), [])
    assert.deepEqual(checkBrand({ board: 'OldBoard', manifest: { approvedOn: '2026-12-26' } }), [])
    assert.match(checkBrand({ board: 'OldBoard', manifest: { brand: { shows: 'logo', place: 'corner' } }, date: '2026-12-26' }).join('\n'), /登记的是 figure/)
  })

  it('日期边界与字段校验：目录名带后缀、approvedOn 兜底、shows 与登记表不一致、空 none / 空 brand → 红', () => {
    assert.match(checkBrand({ board: 'Suffixed', manifest: {}, date: '2026-12-27-showcase' }).join('\n'), /必须写 brand/)
    assert.match(checkBrand({ board: 'ByApproved', manifest: { approvedOn: '2026-12-28' } }).join('\n'), /必须写 brand/)
    assert.match(checkBrand({ board: 'Mismatch', manifest: { brand: { shows: 'figure', place: 'topBar' } }, date: BRAND_REQUIRED_FROM }).join('\n'), /登记的是 logo/)
    assert.match(checkBrand({ board: 'NoWhy', manifest: { brand: { shows: 'none' } }, date: BRAND_REQUIRED_FROM }).join('\n'), /必须写 why/)
    assert.match(checkBrand({ board: 'BlankWhy', manifest: { brand: { shows: 'none', why: '  ' } }, date: BRAND_REQUIRED_FROM }).join('\n'), /必须写 why/)
    assert.match(checkBrand({ board: 'NoPlace', manifest: { brand: { shows: 'figure' } }, date: BRAND_REQUIRED_FROM }).join('\n'), /必须写已登记的 place/)
    assert.match(checkBrand({ board: 'BadShows', manifest: { brand: { shows: 'mascot', place: 'corner' } }, date: BRAND_REQUIRED_FROM }).join('\n'), /brand\.shows 非法/)
    assert.deepEqual(checkBrand({ board: 'Corner', manifest: { brand: { shows: 'figure', place: 'corner' } }, date: BRAND_REQUIRED_FROM }), [])
    assert.deepEqual(checkBrand({ board: 'TopBar', manifest: { brand: { shows: 'logo', place: 'topBar' } }, date: BRAND_REQUIRED_FROM }), [])
    assert.deepEqual(checkBrand({ board: 'Handbook', manifest: { brand: { shows: 'wordmark', place: 'handbook' } }, date: BRAND_REQUIRED_FROM }), [])
  })

  it('真跑 runBoardParity：2026-12-27 新板缺 brand 必红（含一题三问），2026-12-26 旧板不红', async () => {
    const root = makeTempDir('bp-r18-')
    try {
      for (const [day, name] of [['2026-12-26', 'Old'], ['2026-12-27', 'Fresh']]) {
        fs.mkdirSync(path.join(root, day))
        fs.writeFileSync(path.join(root, day, `${name}.board.json`), JSON.stringify({
          board: name, stage: 'built', boundarySheet: { none: '固定按钮' }, appearsIn: { none: '一处' }, priorDecisions: { notFound: '首次' }, elements: [], functionCensus: [],
        }))
      }
      const errors = await runBoardParity({ root })
      assert.ok(errors.some((e) => /^\[Fresh\].*必须写 brand/.test(e)), errors.join('\n'))
      assert.ok(errors.some((e) => /^\[Fresh\][\s\S]*1\. 创作者这一刻在担心吗/.test(e)), errors.join('\n'))
      assert.ok(!errors.some((e) => e.startsWith('[Old]')), errors.join('\n'))
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('R19 停掉手填清单（2026-12-31 起不许新增 board.json，批过的格就是清单；旧板不追溯）', () => {
  const mkManifest = (over = {}) => ({
    board: 'NewBoard',
    approvedOn: '2026-12-30',
    stage: 'built',
    priorArt: 'designs/editing/2026-12-30-demo@abcdef1',
    brand: { shows: 'none', why: '编辑区不放形象' },
    boundarySheet: { none: '固定按钮' },
    appearsIn: { none: '只在一处出现' },
    priorDecisions: { notFound: '首次拍板' },
    elements: [],
    functionCensus: [],
    ...over,
  })

  it('正例：2026-12-30 及更早的已有旧板仍通过，不追溯', () => {
    const oldManifest = mkManifest({ approvedOn: '2026-12-30' })
    assert.deepEqual(checkBoardManifest({ board: 'NewBoard', manifest: oldManifest, date: '2026-12-30' }), [])
  })

  it('反例 1：2026-12-31 起日期目录新建 board.json → 红', () => {
    const errors = checkBoardManifest({ board: 'NewBoard', manifest: mkManifest({ approvedOn: BOARD_MANIFEST_FROZEN_FROM }), date: BOARD_MANIFEST_FROZEN_FROM })
    assert.match(errors.join('\n'), /手填清单（board\.json）已停掉，不许新增.*批过的格就是清单/)
  })

  it('反例 2：旧目录名但 approvedOn ≥ 2026-12-31 → 同样红', () => {
    const errors = checkNoNewBoardManifest({ board: 'NewBoard', manifest: mkManifest({ approvedOn: '2027-01-02' }) })
    assert.match(errors.join('\n'), /2027-01-02 起手填清单（board\.json）已停掉/)
  })

  it('反例 3：即使塞进旧日期目录，只要是新增的 board.json 文件也判红', async () => {
    const { checkChangedBoardApprovals } = await import('./lib/boardApprovalSource.mjs')
    const errors = checkChangedBoardApprovals({
      repoRoot: process.cwd(),
      baseRef: 'HEAD',
      records: [],
      addedFiles: new Set(['docs/design/boards/2026-12-26-editing/FakeNew.board.json']),
    })
    assert.match(errors.join('\n'), /FakeNew\.board\.json.*手填清单（board\.json）已停掉，不许新增/)
  })
})

describe('整板 supersededBy', () => {
  const target = 'docs/design/boards/2026-10-09/New.board.json'
  const old = { ...base(), supersededBy: target }
  it('目标必须是实存清单，不能指回自己', async () => {
    const root = makeTempDir('bp-retired-')
    try {
      const dir = path.join(root, '2026-10-09')
      fs.mkdirSync(dir)
      for (const supersededBy of [target, target.replace('New.', 'Main.'), '', null]) {
        fs.writeFileSync(path.join(dir, 'Main.board.json'), JSON.stringify({ ...old, supersededBy }))
        assert.match((await runBoardParity({ root })).join('\n'), /supersededBy/)
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
  it('只排除整板退役的欠账，接替板的欠账照计', () => {
    const records = [old, { ...base(), board: 'New' }].map(manifest => ({
      board: manifest.board, boardKey: '2026-10-09/' + manifest.board, dirName: '2026-10-09', manifest,
    }))
    const summary = summarizeBoardDebt(records, { now: '2026-11-01' })
    assert.equal(summary.overdueBoards, 1)
    assert.equal(summary.totalMissing, 1)
    assert.equal(summary.boards[0].board, 'New')
  })
  it('推送和合并都拒绝认领退役板上已实现的元素', () => {
    for (const options of [{}, { pending: [] }]) {
      const errors = checkPrBoardClaims('## 拍板图\n- Main: topbar.title', { Main: old }, options)
      assert.match(errors.join('\n'), /New\.board\.json/)
    }
  })
})
