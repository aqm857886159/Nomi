// 动手前先有全图（scripts/whole-map.mjs）：旧案子拿真提交回放，乱答的每一种都要红，没动到那几处的改动不许响。
import assert from 'node:assert/strict'
import path from 'node:path'
import test, { describe } from 'node:test'
import { fileURLToPath } from 'node:url'
import { replay } from './check-concept-owners.mjs'
import { evaluateHistory } from './concept-owners-lib.mjs'
import { describeThing, guardsOf, NO_OWNER } from './whole-map-view.mjs'
import { answerThing, answerUses, droppedPlaces, evaluateThings, touchedThings, uniqueClaimsOf, withoutAbsorbed } from './whole-map.mjs'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const OWNER = 'electron/shared/price.ts'
const CARD = 'src/ui/Card.tsx'
const BASE = {
  [OWNER]: 'export function quotePrice(shot) {\n  return shot.seconds * 2\n}\n',
  [CARD]: "import { quotePrice } from '../../electron/shared/price'\n\nexport function PriceCard({ shot }) {\n  return <b>{quotePrice(shot)}</b>\n}\n\nexport function OtherCard() {\n  return <b>别的</b>\n}\n",
}
const THING = {
  name: '报价',
  subject: 'spend.quote',
  says: ['多少钱', '估价'],
  owner: { path: OWNER, symbol: 'quotePrice' },
  places: [{ path: CARD, symbol: 'PriceCard' }],
}
const tree = (extra = {}) => {
  const all = { ...BASE, ...extra }
  const files = Object.keys(all).filter((file) => all[file] !== null)
  return { files, read: (file) => all[file] ?? null }
}
const rules = (thing, extra) => evaluateThings({ things: [thing], ...tree(extra) }).map((item) => item.rule)
const quiet = (run) => { const lines = []; return { code: run((line) => lines.push(line)), text: lines.join('\n') } }

describe('旧案回放：当时改漏的，点得出漏在哪', () => {
  test('改报价那次：漏了没落节点的那几镜，红并点名', () => {
    const things = [{ ...THING, places: [
      { path: 'electron/tasks/taskSpend.ts', symbol: 'consumeTaskSpend' },
      { path: 'src/workbench/creation/storyboard/exec/storyboardRowActions.ts', symbol: 'draftNodeFromPlanNode' },
    ], owner: { path: 'electron/ai/onboarding/vendorPricePreview.ts', symbol: 'quoteFinalRequest' } }]
    const { code, text } = quiet((log) => replay({ repoRoot: REPO, commit: '47e8ca352b', things, log }))
    assert.equal(code, 1)
    assert.match(text, /动了 electron\/tasks\/taskSpend\.ts#consumeTaskSpend/)
    assert.match(text, /没动 src\/workbench\/creation\/storyboard\/exec\/storyboardRowActions\.ts#draftNodeFromPlanNode/)
  })

  test('改调研规矩那次：正本改了，手册另一节和图的清单没改，红并点名', () => {
    const things = [{ name: '调研规矩', subject: 'x.y', says: ['先查别人'], owner: { path: 'docs/engineering/rules.json', symbol: 'P5' }, places: [
      { path: 'docs/engineering/agent-orchestration-playbook.md', symbol: '16. 「先查别人」的机器强制' },
      { path: 'docs/engineering/design-pipeline.md', symbol: '清单格式' },
    ] }]
    const { code, text } = quiet((log) => replay({ repoRoot: REPO, commit: 'd0942530b7', things, log }))
    assert.equal(code, 1)
    assert.match(text, /动了 docs\/engineering\/rules\.json#P5/)
    assert.match(text, /没动 docs\/engineering\/agent-orchestration-playbook\.md#16/)
    assert.match(text, /没动 docs\/engineering\/design-pipeline\.md#清单格式/)
  })

  test('本来就只有一处的两件小修：拿现在这几张图去判，不响', () => {
    for (const commit of ['00675473ad', '060ddf1e41']) {
      const { code, text } = quiet((log) => replay({ repoRoot: REPO, commit, log }))
      assert.equal(code, 0, text)
      assert.match(text, /没碰到图里的任何一处/)
    }
  })
})

describe('一次改动：按函数算，不按文件算', () => {
  const both = { ...THING, places: [...THING.places, { path: 'src/ui/Bar.tsx', symbol: 'Bar' }] }
  const bar = { 'src/ui/Bar.tsx': 'export function Bar() {\n  return 1\n}\n' }
  const diff = (file, line, before, after) => `--- a/${file}\n+++ b/${file}\n@@ -${line} +${line} @@\n-${before}\n+${after}\n`
  const touched = (line, text) => {
    const lines = BASE[CARD].split('\n')
    const old = lines[line - 1]
    lines[line - 1] = text
    return touchedThings({ things: [both], before: tree(bar), after: tree({ ...bar, [CARD]: lines.join('\n') }), diff: diff(CARD, line, old, text) })
  }
  test('改到其中一处 → 点名没动的；同一个文件里改别的函数 → 不出现', () => {
    const [hit] = touched(4, '  return <i>{quotePrice(shot)}</i>')
    assert.deepEqual(hit.moved, [{ path: CARD, symbol: 'PriceCard' }])
    assert.deepEqual(hit.left.map((place) => place.symbol), ['quotePrice', 'Bar'])
    assert.deepEqual(touched(8, '  return <b>另一个</b>'), [])
  })
  test('只管转手的那几个没动，不催', () => {
    const relayed = { ...both, owner: { ...THING.owner, through: [{ path: 'src/ui/Bar.tsx', symbol: 'Bar' }] }, places: THING.places }
    const [hit] = touchedThings({ things: [relayed], before: tree(bar), after: tree({ ...bar, [CARD]: BASE[CARD].replace('<b>{quote', '<i>{quote') }), diff: diff(CARD, 4, 'a', 'b') })
    assert.deepEqual(hit.left.map((place) => place.symbol), ['quotePrice'])
  })
})

describe('树上查', () => {
  test('图和代码对得上 → 不响', () => assert.deepEqual(rules(THING), []))

  test('新代码拿了主人的答案、图里没有 → 红；只问有没有、丢掉不用、测试和替身里用的 → 不响', () => {
    const using = (body) => `import { quotePrice } from '../../electron/shared/price'\nexport function Fresh(shot) {\n  ${body}\n}\n`
    for (const body of ['return quotePrice(shot) * 2', 'const price = quotePrice(shot)\n  return `约 ${price}`', 'return quotePrice(shot) > 3']) {
      assert.deepEqual(rules(THING, { 'src/ui/Fresh.ts': using(body) }), ['map-new-place'], body)
    }
    for (const body of ['if (quotePrice(shot)) return 1', 'return quotePrice(shot) === null', 'quotePrice(shot)', 'const price = quotePrice(shot)\n  return !price']) {
      assert.deepEqual(rules(THING, { 'src/ui/Fresh.ts': using(body) }), [], body)
    }
    for (const file of ['src/ui/Fresh.test.ts', 'src/ui/fresh.testkit.ts', 'src/ui/freshTestUtils.ts']) {
      assert.deepEqual(rules(THING, { [file]: using('return quotePrice(shot) * 2') }), [], file)
    }
  })

  test('改了名导入、转一手再用，也认得', () => {
    const uses = (text) => answerUses({ owners: [THING.owner], ...tree({ 'src/ui/Fresh.ts': text }) }).filter((use) => use.path === 'src/ui/Fresh.ts').length
    assert.equal(uses("import { quotePrice as ask } from './p'\nexport const a = (s) => ask(s) + 1\n"), 1)
    assert.equal(uses('export const a = (deps, s) => deps.quotePrice(s) + 1\n'), 1)
    assert.equal(uses("import { quotePrice } from './p'\nexport const deps = { quotePrice }\n"), 0)
  })

  test('记着的一处没了、文件没了 → 红', () => {
    assert.deepEqual(rules(THING, { [CARD]: BASE[CARD].replace('PriceCard', 'CostCard') }), ['map-place-gone', 'map-new-place'])
    assert.deepEqual(rules(THING, { [CARD]: null }), ['map-place-gone'])
  })

  test('答「无关」却在用 → 红；文档那一节讲的就是这件事 → 也红；真无关的不响', () => {
    const lied = { ...THING, places: [{ path: OWNER, symbol: 'OTHER' }], unrelated: [{ path: CARD, symbol: 'PriceCard', why: '只是显示一下，不算报价' }] }
    assert.deepEqual(rules(lied, { [OWNER]: `${BASE[OWNER]}export const OTHER = 1\n` }), ['map-false-unrelated'])
    const doc = { ...THING, unrelated: [{ path: 'docs/a.md', symbol: '怎么收', why: '这一节讲的是别的事情' }] }
    assert.deepEqual(rules(doc, { 'docs/a.md': '# 怎么收\n\n先看多少钱再说。\n' }), ['map-false-unrelated'])
    assert.deepEqual(rules(doc, { 'docs/a.md': '# 怎么收\n\n只讲退款。\n' }), [])
  })

  test('主人是一条规矩：哪份活文件指到它却不在图里 → 红', () => {
    const law = { name: '调研规矩', subject: 'x.y', says: ['先查别人'], owner: { path: 'docs/engineering/rules.json', symbol: 'P5' }, places: [{ path: 'docs/engineering/a.md', symbol: '怎么查' }] }
    const files = { 'docs/engineering/rules.json': '{\n  "rules": [\n    {\n      "id": "P5",\n      "text": "动手前想清楚"\n    }\n  ]\n}\n', 'docs/engineering/a.md': '# 怎么查\n\n照规则 P5「动手前想清楚怎么做到最好」。\n' }
    assert.deepEqual(rules(law, files), [])
    assert.deepEqual(rules(law, { ...files, 'docs/engineering/b.md': '# 又一处\n\n按规则 P5「动手前想清楚怎么做到最好」来。\n' }), ['map-new-place'])
  })

  test('悄悄从图里拿掉、函数还在 → 红；真没了、答了无关、没变 → 不响', () => {
    const none = { ...THING, places: [{ path: OWNER, symbol: 'quotePrice2' }] }
    const dropped = (now, extra) => droppedPlaces({ things: [now], referenceThings: [THING], read: tree(extra).read }).map((item) => item.symbol)
    assert.deepEqual(dropped(none), ['PriceCard'])
    assert.deepEqual(dropped(none, { [CARD]: null }), [])
    assert.deepEqual(dropped({ ...none, unrelated: [{ ...THING.places[0], why: '改完不再显示价钱了' }] }), [])
    assert.deepEqual(dropped(THING), [])
  })

  test('一件事只记三样：多写的字段、空说法、重名、一处记两遍都红', () => {
    const bad = (change) => rules({ ...THING, ...change })
    for (const change of [{ tests: [] }, { says: [] }, { owner: '不知道' }, { places: [] }, { places: [THING.places[0], THING.places[0]] }]) assert.deepEqual(bad(change), ['registry-invalid'], JSON.stringify(change))
    assert.deepEqual(rules({ ...THING, owner: NO_OWNER }), [])
    const twin = { ...THING, name: '价格', subject: 'a.b' }
    assert.ok(evaluateThings({ things: [THING, twin], ...tree() }).some((item) => /分不清是哪件/.test(item.message)))
  })
})

describe('写的人答一句，名单自己改', () => {
  const fresh = { 'src/ui/Fresh.ts': "import { quotePrice } from './p'\nexport function Fresh(shot) {\n  return quotePrice(shot) * 2\n}\n" }
  const place = 'src/ui/Fresh.ts#Fresh'
  test('乱答「无关」：主人的答案又乘了一遍，说成「只是显示」→ 当场拒收，说出第几行；答「一处」→ 收', () => {
    assert.throws(() => answerThing(THING, { place, as: '无关', why: '只是显示一下价钱，不算报价', ...tree(fresh) }), /「无关」不收：src\/ui\/Fresh\.ts:3/)
    const next = answerThing(THING, { place, as: '一处', ...tree(fresh) })
    assert.deepEqual(next.places.map((item) => item.symbol), ['PriceCard', 'Fresh'])
    assert.deepEqual(evaluateThings({ things: [next], ...tree(fresh) }), [])
  })
  test('答「无关」不写为什么、还在却答「没了」、写错地方 → 都不收', () => {
    assert.throws(() => answerThing(THING, { place: `${CARD}#OtherCard`, as: '无关', ...tree() }), /--why/)
    assert.throws(() => answerThing(THING, { place: `${CARD}#PriceCard`, as: '没了', ...tree() }), /还在/)
    assert.throws(() => answerThing(THING, { place: `${CARD}#Nope`, as: '一处', ...tree() }), /找不到/)
  })
  test('搬了家：答新地方，老地方自己换掉', () => {
    const moved = tree({ [CARD]: null, 'src/new/Card.tsx': BASE[CARD] })
    assert.deepEqual(answerThing(THING, { place: 'src/new/Card.tsx#PriceCard', as: '一处', ...moved }).places, [{ path: 'src/new/Card.tsx', symbol: 'PriceCard' }])
  })
})

describe('吸收旧登记', () => {
  const old = { name: '价格快照', subject: 'spend.old', owner: { path: OWNER, symbol: 'quotePrice' }, counting_key: 'x', write_api: [{ path: OWNER, symbol: 'quotePrice' }, { path: CARD, symbol: 'PriceCard' }] }
  const gone = (things, concepts = []) => evaluateHistory({ baseline: {}, referenceBaseline: null, concepts, referenceConcepts: withoutAbsorbed([old], { concepts, things }), ownerStillDefined: () => true }).map((item) => item.rule)
  test('旧登记的每个写接口都进了图 → 可以删；漏一个或根本没并 → 红', () => {
    assert.deepEqual(gone([THING]), [])
    assert.deepEqual(gone([{ ...THING, places: [{ path: CARD, symbol: 'OtherCard' }] }]), ['concept-dropped'])
    assert.deepEqual(gone([]), ['concept-dropped'])
    const owner = { path: 'src/new/quote.ts', symbol: 'newQuote' }
    const moved = { ...old, migration_status: 'converged', owner, write_api: [owner] }
    assert.deepEqual(gone([], [moved]), ['superseded-owner-retained'])
    assert.deepEqual(gone([THING], [moved]), ['superseded-owner-retained'], '还登记着的概念换了主人，旧主人照旧要收掉')
  })
  test('防第二份只查对外导出的名字，文件自己用的小名不查', () => {
    const local = { ...THING, places: [{ path: OWNER, symbol: 'isActive' }] }
    const { read } = tree({ [OWNER]: `${BASE[OWNER]}const isActive = () => true\n` })
    assert.deepEqual(uniqueClaimsOf(local, read).write_api.map((item) => item.symbol), ['quotePrice'])
  })
})

test('写给要动手的人：几处、听谁的、图的版本、界面和测试都在，界面和测试现算', () => {
  const now = tree({ 'src/ui/Card.test.tsx': "import { PriceCard } from './Card'\n", 'src/ui/priceText.ts': BASE[CARD] , 'src/ui/Page.tsx': "import { x } from './priceText'\n" })
  const wide = { ...THING, places: [...THING.places, { path: 'src/ui/priceText.ts', symbol: 'PriceCard' }] }
  const text = describeThing(wide, { version: 'abc1234', guards: guardsOf(wide, now) })
  assert.match(text, /^\*\*报价\*\*：2 处，听 `electron\/shared\/price\.ts` 的 quotePrice（图的版本 abc1234）/)
  assert.match(text, /- `src\/ui\/` Card\.tsx：PriceCard；priceText\.ts：PriceCard/)
  assert.match(text, /看得到它的界面：Card\.tsx、Page\.tsx/)
  assert.match(text, /守着它的测试：Card\.test\.tsx/)
  assert.match(describeThing({ ...THING, owner: NO_OWNER }, { version: 'x', guards: { tests: [], screens: [] } }), /没有主人，这几处各算各的/)
})
