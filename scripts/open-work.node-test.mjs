// 每条都在临时小仓库里真的提交、真的叠分支，远端用 refs/remotes/origin/* 摆出来；不连网。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { makeTempDir } from './_test-temp.mjs'
import { describe, openWork, openWorkText, overlapping, ownPlaces, refresh } from './open-work.mjs'

const DAY = 86_400_000
const ago = (days) => new Date(Date.now() - days * DAY).toISOString()

function repo() {
  const root = makeTempDir('nomi-open-work-')
  const git = (args, at = ago(0)) => {
    const env = { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at }
    for (const name of Object.keys(env)) if (/^GIT_(?:DIR|WORK_TREE|INDEX_FILE)$/.test(name)) delete env[name]
    const result = spawnSync('git', ['-c', 'user.email=a@test.local', '-c', 'user.name=a', '-c', 'commit.gpgsign=false', ...args], { cwd: root, env, encoding: 'utf8' })
    assert.equal(result.status, 0, `git ${args.join(' ')}\n${result.stderr}`)
    return result.stdout.trim()
  }
  const commit = (files, message, at) => {
    for (const [file, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text) }
    git(['add', '-A'])
    git(['commit', '-qm', message], at)
  }
  /** 从 from 起一条在途分支，改这几个文件，推到「远端」。 */
  const branch = (name, files, { from = 'origin/main', message = `做 ${name}`, days = 0 } = {}) => {
    git(['checkout', '-q', '-B', name, from])
    commit(Object.fromEntries(files.map((file) => [file, `${name}\n`])), message, ago(days))
    git(['update-ref', `refs/remotes/origin/${name}`, 'HEAD'])
  }
  const main = (files, message = '主线') => { git(['checkout', '-q', 'main']); commit(files, message); git(['update-ref', 'refs/remotes/origin/main', 'HEAD']) }
  git(['init', '-q', '-b', 'main'])
  commit({ 'src/price.ts': '1\n', 'src/bar.tsx': '1\n' }, '起点', ago(20))
  git(['update-ref', 'refs/remotes/origin/main', 'HEAD'])
  const prs = []
  const pr = (number, headRefName, more = {}) => prs.push({ number, headRefName, title: `题目 ${number}`, isDraft: false, state: 'OPEN', ...more })
  const who = (places, more = {}) => overlapping(root, { places, ...more }, openWork(root, { prs })).map((one) => [one.pr?.number ?? one.name, ...one.hits])
  return { root, git, branch, main, pr, prs, who }
}

test('两份活改到同一个手写文件才摆；只撞测试、词典、自动生成的不摆；互不相干一个字都没有', () => {
  const { root, branch, who, prs } = repo()
  branch('fix/price', ['src/price.ts', 'src/price.test.ts', 'src/i18n/locales/zh.ts', 'src/catalog.generated.ts', 'docs/engineering/rules.md'])
  branch('fix/bar', ['src/bar.tsx'])
  assert.deepEqual(who(['src/price.ts']), [['fix/price', 'src/price.ts']])
  assert.deepEqual(who(['price.ts']), [['fix/price', 'src/price.ts']], '只写文件名也认')
  assert.deepEqual(who(['src/price.test.ts', 'src/i18n/locales/zh.ts', 'src/catalog.generated.ts', 'docs/engineering/rules.md', 'src/other.ts']), [])
  assert.equal(describe(overlapping(root, { places: ['src/other.ts'] }, openWork(root, { prs })), { fresh: true }), '')
})

test('叠着的两份只算各自新写的那一层：下面那层的文件不重复算到上面头上', () => {
  const { root, branch, who, pr, prs } = repo()
  branch('a', ['src/price.ts'], { days: 1 })
  branch('b', ['src/bar.tsx'], { from: 'a' })
  pr(7, 'a')
  assert.deepEqual(who(['src/price.ts']), [[7, 'src/price.ts']])
  assert.deepEqual(who(['src/']), [['b', 'src/bar.tsx'], [7, 'src/price.ts']])
  assert.match(describe(overlapping(root, { places: ['src/bar.tsx'] }, openWork(root, { prs })), { fresh: true }), /`b` 做 b（还没开请求，一天内动过，叠在 #7 上）/)
})

test('开请求时：自己、自己叠着的那层、叠在自己上面的都不算，只摆别人', () => {
  const { root, git, branch, prs } = repo()
  branch('base', ['src/price.ts', 'src/base.ts'])
  branch('mine', ['src/bar.tsx'], { from: 'base' })
  branch('above', ['src/bar.tsx'], { from: 'mine' })
  branch('other', ['src/bar.tsx', 'src/base.ts'])
  git(['checkout', '-q', 'mine'])
  const work = openWork(root, { prs })
  const own = ownPlaces(root, work)
  assert.deepEqual(own.places, ['src/bar.tsx'], '底下那层改的不算我的')
  assert.deepEqual(overlapping(root, own, work).map((one) => one.name), ['other'])
})

test('不算在途：已合的、关掉没合的、写明不合的、没开请求又十天没动的；开着请求的再久也算；没共同祖先的分支不碍事', () => {
  const { root, git, branch, who, pr } = repo()
  branch('closed', ['src/price.ts']); pr(1, 'closed', { state: 'CLOSED' })
  branch('evidence/shots', ['src/price.ts'])
  branch('kept', ['src/price.ts'], { message: '留档\n\nnever merge' })
  branch('old', ['src/price.ts'], { days: 12 })
  branch('old-open', ['src/price.ts'], { days: 12 }); pr(2, 'old-open')
  branch('landed', ['src/price.ts'])
  git(['checkout', '-q', 'main']); git(['merge', '-q', '--no-ff', '-m', 'Merge landed', 'landed']); git(['update-ref', 'refs/remotes/origin/main', 'HEAD'])
  git(['checkout', '-q', '--orphan', 'alien']); git(['commit', '-qm', '另一个仓库来的']); git(['update-ref', 'refs/remotes/origin/alien', 'HEAD'])
  assert.deepEqual(who(['src/price.ts']), [[2, 'src/price.ts']])
  assert.ok(openWork(root).every((one) => one.name !== 'alien'))
})

test('已经落后主线又三天没动的写「停了 N 天」、排最后；没撞主线的老分支不这么说', () => {
  const { root, branch, main, prs, pr } = repo()
  branch('stuck', ['src/price.ts', 'src/bar.tsx'], { days: 5 }); pr(3, 'stuck', { isDraft: true })
  branch('quiet', ['src/bar.tsx'], { days: 5 })
  main({ 'src/price.ts': '主线改过\n' })
  const text = describe(overlapping(root, { places: ['src/'] }, openWork(root, { prs })), { fresh: true })
  assert.match(text, /`quiet` 做 quiet（还没开请求，5 天前动过）：撞 1 个文件：`src\/bar\.tsx`\n- #3 题目 3（草稿请求，已经落后主线，停了 5 天）：撞 2 个文件/)
})

test('最多摆八份，多的说还有几份；题目说的是同一件事，文件没撞也摆', () => {
  const { root, branch, prs } = repo()
  for (let n = 0; n < 10; n += 1) branch(`n${n}`, ['src/price.ts'])
  branch('words', ['src/bar.tsx'], { message: '报价对不上' })
  const work = openWork(root, { prs })
  const text = describe(overlapping(root, { places: ['src/price.ts'] }, work), { fresh: true })
  assert.equal(text.match(/^- `n\d`/gm).length, 8)
  assert.match(text, /还有 2 份没列/)
  assert.match(describe(overlapping(root, { words: ['报价'] }, work), { fresh: true }), /`words` 报价对不上（.*）：题目也是「报价」，文件没撞/)
})

test('三十分钟内取过就不再取；旧了取一次；取不到照样给结果，写明没取到最新', async () => {
  const { root, branch } = repo()
  branch('fix/price', ['src/price.ts'])
  const calls = []
  const fork = [{ number: 9, headRefName: 'fix/price', title: '别人仓库里同名的分支', isDraft: false, state: 'OPEN', isCrossRepository: true }]
  const run = async (command) => { calls.push(command); return { stdout: JSON.stringify(fork) } }
  assert.deepEqual([(await refresh(root, { run })).fresh, calls.splice(0).sort()], [true, ['gh', 'git']])
  assert.deepEqual([(await refresh(root, { run })).fresh, calls], [true, []])
  const later = Date.now() + 31 * 60_000
  const offline = await refresh(root, { now: later, run: async () => { throw new Error('断网') } })
  assert.equal(offline.fresh, false)
  assert.match(describe(overlapping(root, { places: ['src/price.ts'] }, openWork(root)), { ...offline, now: later }), /^没取到最新：下面按 31 分钟前的远端算[\s\S]*`fix\/price`/)
  assert.match(describe([], { ...offline, now: later }), /^没取到最新/, '没撞也得说清是拿旧消息算的')
  assert.match(await openWorkText(root, () => ({ places: ['src/price.ts'] })), /^有 \d 条线在改。[\s\S]*- `fix\/price` /, '别人仓库开来的同名请求不冒充我们的分支')
})

test('命令行直接问：路径、文件名或一个词；没人改也回一句', () => {
  const { root, branch } = repo()
  branch('fix/price', ['src/price.ts'], { message: '报价对不上' })
  fs.writeFileSync(path.join(root, '.git', 'nomi-open-work.json'), JSON.stringify({ at: Date.now(), prs: [] }))
  const ask = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('./open-work.mjs', import.meta.url)), ...args], { cwd: root, encoding: 'utf8' })
  for (const word of ['src/price.ts', './src/price.ts', 'price.ts', '报价']) assert.match(ask(word).stdout, /`fix\/price` 报价对不上/, word)
  assert.equal(ask('src/none.ts').stdout, '现在没有别人在改这些。\n')
  assert.equal(ask().status, 2)
})


test('三点范围按分支分别比，保留同头不同名、重命名、空差异和带空格的中文路径', () => {
  const { root, git, branch, main } = repo()
  branch('first', ['src/中文 有空格.ts', 'src/price.ts'])
  git(['update-ref', 'refs/remotes/origin/twin', 'HEAD'])
  main({ 'src/bar.tsx': '主线单独改过\n' })
  git(['checkout', '-q', '-b', 'empty', 'origin/main'])
  git(['commit', '--allow-empty', '-qm', '空提交'])
  git(['update-ref', 'refs/remotes/origin/empty', 'HEAD'])
  branch('last', ['src/end.ts'])
  git(['checkout', '-q', '-b', 'renamed', 'origin/main'])
  git(['mv', 'src/bar.tsx', 'src/新名.tsx'])
  git(['commit', '-qm', '重命名'])
  git(['update-ref', 'refs/remotes/origin/renamed', 'HEAD'])
  const work = openWork(root)
  assert.deepEqual(work.map(row => row.name), ['empty', 'first', 'last', 'renamed', 'twin'])
  for (const { sha, files } of work) {
    const expected = git(['diff', '-z', '--name-only', '--no-renames', 'origin/main...' + sha]).split('\0').filter(Boolean)
    assert.deepEqual(files, expected)
  }
})

test('远端清单损坏时保留旧的请求资料与刚发现的新分支，不能冒充刷新成功', async () => {
  const { root, branch, prs, pr } = repo()
  branch('older', ['src/price.ts'], { days: 12 })
  pr(81, 'older')
  const at = Date.now() - DAY
  const file = path.join(root, '.git', 'nomi-open-work.json')
  fs.writeFileSync(file, JSON.stringify({ at, prs }))
  const snapshot = await refresh(root, { run: async (command) => {
    if (command === 'git') branch('new', ['src/price.ts'])
    return { stdout: '{' }
  } })
  const text = describe(overlapping(root, { places: ['src/price.ts'] }, openWork(root, snapshot)), snapshot)
  assert.match(text, /^没取到最新/)
  assert.match(text, /#81 /)
  assert.match(text, /`new` /)
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { at, prs })
})

test('多个共同祖先时沿用三点比较，坏引用不影响其它分支', () => {
  const { root, git, branch } = repo()
  branch('left', ['src/left.ts'])
  branch('right', ['src/right.ts'])
  git(['checkout', '-q', '-B', 'main', 'left'])
  git(['merge', '-q', '--no-ff', '-m', '合 right', 'right'])
  git(['update-ref', 'refs/remotes/origin/main', 'HEAD'])
  git(['checkout', '-q', '-b', 'cross', 'right'])
  git(['merge', '-q', '--no-ff', '-m', '合 left', 'left'])
  assert.equal(git(['merge-base', '--all', 'origin/main', 'HEAD']).split('\n').length, 2)
  const expected = git(['diff', '-z', '--name-only', '--no-renames', 'origin/main...HEAD']).split('\0').filter(Boolean)
  const heads = [git(['rev-parse', 'HEAD']), 'f'.repeat(40)]
  branch('good', ['src/price.ts'])
  heads.push(git(['rev-parse', 'HEAD']))
  const branches = heads.map((sha, i) => ({ sha, name: String(i), at: Date.now(), subject: '小改', body: '' }))
  assert.deepEqual(openWork(root, { branches }).map(one => [one.name, one.files]), [['0', expected], ['2', ['src/price.ts']]])
})

test('分支拉取失败时还能结合本地分支和刚列出的请求，标明没取全，不写新时间戳', async () => {
  const { root, branch, pr, prs } = repo()
  branch('older', ['src/price.ts'], { days: 12 })
  pr(82, 'older')
  const snapshot = await refresh(root, { run: async (command) => {
    if (command === 'git') throw new Error('断网')
    return { stdout: JSON.stringify(prs) }
  } })
  const text = describe(overlapping(root, { places: ['src/price.ts'] }, openWork(root, snapshot)), snapshot)
  assert.match(text, /^没取到最新[\s\S]*#82 /)
  assert.equal(fs.existsSync(path.join(root, '.git', 'nomi-open-work.json')), false)
})
