// 新引进一个库，正文「先查别人」要写它和另外两家各有多少人用。旧事：12-23 时间轴挑了 252 星的 dnd-timeline，用户说「这个项目的star太少，你要去找star多的」。
import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluatePrBody } from './pr-body-criteria.mjs'
import { checkNewDependencies } from './pr-judgement-evidence-lib.mjs'
import { EVERY_TIER_EFFECTIVE_FROM } from './pr-judgement-lib.mjs'

const lines = (sign, pairs) => Object.entries(pairs).map(([key, value]) => `${sign}    ${JSON.stringify(key)}: ${JSON.stringify(value)},`).join('\n')
/** added / removed：{ 文件: { 键: 值 } }；head：{ 文件: 整份 package.json }。 */
const change = ({ head, added = {}, removed = {} }) => ({
  files: [...new Set([...Object.keys(added), ...Object.keys(removed)])].map((path) => ({ path, status: 'M', additions: 1 })),
  addedByFile: new Map(Object.entries(added).map(([file, pairs]) => [file, lines('+', pairs)])),
  removedByFile: new Map(Object.entries(removed).map(([file, pairs]) => [file, lines('-', pairs)])),
  readRaw: (file) => (head[file] ? JSON.stringify(head[file]) : null),
})
const ROOT = 'package.json', SITE = 'marketing-docs/package.json'
const adds = (name, version = '^1.0.0') => change({ head: { [ROOT]: { dependencies: { react: '^19.0.0', [name]: version } } }, added: { [ROOT]: { [name]: version } } })
const peers = (text) => `## 先查别人\n\n${text}\n\n## 设计卡\n- ★1 用户怎么用：拖动一段画面\n`
const check = (text, input) => checkNewDependencies(peers(text), input)
// 12-23 查到的真数（星）
const STARS = { 'dnd-timeline': '252 星（https://github.com/samuelarbibe/dnd-timeline）', '@dnd-kit/core': '17,961 星（https://github.com/clauderic/dnd-kit）', interactjs: '1.3 万星（https://github.com/taye/interact.js）', '@xzdarcy/react-timeline-editor': '801 星（https://github.com/xzdarcy/react-timeline-editor）' }
const row = (...names) => `- 新依赖 \`${names[0]}\`：${names.map((name) => `${name} ${STARS[name]}`).join('；')}；2026-12-23 查`

test('12-23 那次挑库：当晚的原话没有数 → 红；把真数填上，它是最少的又没说为什么 → 还是红', () => {
  const said = '- 我的打算是先试 `dnd-timeline`（https://github.com/samuelarbibe/dnd-timeline），一个免费开源、专做时间轴拖动的库，不带样式，外观可以照样图来。'
  assert.match(check(said, adds('dnd-timeline')).lines[0], /没有「新依赖 dnd-timeline：」这一行/)
  assert.match(check(row('dnd-timeline', '@dnd-kit/core', 'interactjs'), adds('dnd-timeline')).lines[0], /不是这几家里用的人最多的/)
})

test('写齐了就放行：人最多的直接过；不是最多的写了为什么也过；写在设计卡 ★0 也算', () => {
  assert.equal(check(row('interactjs', 'dnd-timeline', '@xzdarcy/react-timeline-editor'), adds('interactjs')).ok, true)
  const why = `${row('interactjs', '@dnd-kit/core', 'dnd-timeline')}；不用人多的：dnd-kit 只管拖动，不管裁两头`
  assert.equal(check(why, adds('interactjs')).ok, true)
  assert.equal(checkNewDependencies(`## 设计卡\n- ★0 先查别人：\n  ${why}\n- ★1 用户怎么用：拖动\n`, adds('interactjs')).ok, true)
})

test('官方协议包没有第二家：写原因和网址就放行，只写一半不行', () => {
  const sdk = '@agentclientprotocol/sdk', url = 'https://github.com/agentclientprotocol/typescript-sdk'
  assert.equal(check(`- 新依赖 ${sdk}：没有第二家：协议官方自己出的包（${url}）`, adds(sdk)).ok, true)
  for (const half of ['没有第二家', `没有第二家（${url}）`, `没有第二家：${url}`, '没有第二家：协议官方自己出的包']) assert.match(check(`- 新依赖 ${sdk}：${half}`, adds(sdk)).lines[0], /没有第二家：原因 \+ 网址/, half)
})

test('缺一样红一样：只比了一家、没有网址、没写日期、三家用的不是同一种数、说的是别的库', () => {
  const full = row('interactjs', 'dnd-timeline', '@xzdarcy/react-timeline-editor')
  for (const [text, why] of [
    [row('interactjs', 'dnd-timeline'), /另外两家的人数/],
    [full.replace(/（https[^）]*）/g, ''), /另外两家的人数/],
    [full.replace('；2026-12-23 查', ''), /没写哪天查的/],
    [full.replace('801 星', '1.8 万周下载'), /三家同一种/],
    [full.replaceAll('interactjs', 'interactjs-react'), /没有「新依赖 interactjs：」/],
  ]) assert.match(check(text, adds('interactjs')).lines.join('\n'), why, text)
})

test('#2397 只升版本 → 放行；换个地方放、别处早就在用、类型声明、加一条同名命令、同一个 @名字/ 已经在用 → 都不要求', () => {
  // 真的那份改动：四个库换版本、一条新命令、Node 版本
  const bumped = change({
    head: { [ROOT]: { scripts: { 'deps:audit': 'node scripts/dependency-audit.mjs' }, dependencies: { 'js-yaml': '4.3.3', undici: '6.29.2', xlsx: 'https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz' }, devDependencies: { vite: '^7.3.8' }, engines: { node: '^24.15.0' }, packageManager: 'pnpm@10.34.10' } },
    added: { [ROOT]: { packageManager: 'pnpm@10.34.10', node: '^24.15.0', 'deps:audit': 'node scripts/dependency-audit.mjs', 'js-yaml': '4.3.3', undici: '6.29.2', xlsx: 'https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz', vite: '^7.3.8' } },
    removed: { [ROOT]: { packageManager: 'pnpm@10.8.1', node: '>=22.19.0', 'js-yaml': '4.1.1', undici: '6.19.8', xlsx: '^0.18.5', vite: '^7.3.5' } },
  })
  const moved = change({ head: { [ROOT]: { dependencies: {} }, [SITE]: { dependencies: { jszip: '^3.10.1' } } }, added: { [SITE]: { jszip: '^3.10.1' } }, removed: { [ROOT]: { jszip: '^3.10.1' } } })
  const shared = change({ head: { [ROOT]: { dependencies: { react: '^19.0.0' } }, [SITE]: { dependencies: { react: '^19.0.0' } } }, added: { [SITE]: { react: '^19.0.0' } } })
  const command = change({ head: { [ROOT]: { scripts: { knip: 'knip --strict' }, devDependencies: { knip: '^6.0.0' } } }, added: { [ROOT]: { knip: 'knip --strict' } } })
  const sameSupplier = change({ head: { [ROOT]: { dependencies: { '@radix-ui/react-popover': '^1.0.0', '@radix-ui/react-dialog': '^1.0.0' } } }, added: { [ROOT]: { '@radix-ui/react-dialog': '^1.0.0' } } })
  for (const input of [bumped, moved, shared, command, sameSupplier, adds('@types/pngjs')]) assert.deepEqual(checkNewDependencies('', input), { ok: true, lines: [] })
  assert.deepEqual(checkNewDependencies('', {}), { ok: true, lines: [] })
  // 那家还没人用过：头一回引进照样要比
  assert.equal(checkNewDependencies('', adds('@dnd-kit/core')).ok, false)
})

test('网站那份 package.json 也查；一次引进两个，每个各要一行', () => {
  const both = change({ head: { [SITE]: { dependencies: { interactjs: '^1.10.0', 'dnd-timeline': '^2.0.0' } } }, added: { [SITE]: { interactjs: '^1.10.0', 'dnd-timeline': '^2.0.0' } } })
  const { ok, lines: out } = check(row('interactjs', 'dnd-timeline', '@xzdarcy/react-timeline-editor'), both)
  assert.equal(ok, false)
  assert.deepEqual(out.filter((line) => line.startsWith('✖')), ['✖ 新引进的库：dnd-timeline 没有「新依赖 dnd-timeline：」这一行'])
})

test('推送前、CI、合并前扫描走的那个入口真的会拦；生效前开的不追溯', () => {
  const run = (extra) => { const { readRaw, ...input } = adds('dnd-timeline'); return evaluatePrBody({ body: peers('- 直接用'), ...input, evidence: { readRaw }, ...extra }) }
  const red = (result) => result.lines.some((line) => line.startsWith('✖ 新引进的库'))
  assert.equal(red(run({ enforce: true })), true)
  assert.equal(red(run({ createdAt: EVERY_TIER_EFFECTIVE_FROM })), true)
  assert.equal(red(run({ createdAt: '2026-12-27T23:59:59+08:00' })), false)
})
