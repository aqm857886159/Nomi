// 每条都在临时仓库里真的 `git commit`，由真的 pre-commit 钩子去补：测的是「那一行有没有进这次提交」，不是函数返回了什么。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { makeTempDir } from './_test-temp.mjs'
import { formatEntryJson } from './lib/entryDirectory.mjs'
import { gitPaths } from './lib/gitPaths.mjs'

const script = fileURLToPath(new URL('./register-boundaries.mjs', import.meta.url))
const checker = fileURLToPath(new URL('./check-concept-owners.mjs', import.meta.url))
const OWNERS = 'docs/engineering/concept-owners'
const CONTRACT = 'docs/fixes/2026-12-27-demo.root-cause.json'

const concept = (subject, name, owner, more = []) => ({
  name, subject, lifecycle: 'delivery', authority_kind: 'gateway', trust_domain: 'shared', fact_kind: 'rule', migration_status: 'converged',
  owner, write_api: [owner, ...more], forbidden_derivations: [], allowed_consumers: [], since: '2026-12-01', notes: '测试用',
})
const at = (file, symbol) => ({ path: `electron/shared/${file}.ts`, symbol })
const boundary = (file, symbol, responsibility = `${symbol} 只在这里算。别处都来问它。`) => ({ ...at(file, symbol), responsibility })

function repo() {
  const root = makeTempDir('nomi-register-')
  const env = { ...process.env, NOMI_GIT_HOOK_DISPATCH: '', DATED_DEBT_TODAY: '2026-12-27' }
  for (const name of Object.keys(env)) if (name.startsWith('GIT_')) delete env[name]
  const call = (command, args) => {
    const result = spawnSync(command, args, { cwd: root, env, encoding: 'utf8' })
    return { status: result.status, output: `${result.stdout}\n${result.stderr}` }
  }
  const git = (...args) => call('git', ['-c', 'user.email=gate@test.local', '-c', 'user.name=gate', '-c', 'commit.gpgsign=false', ...args])
  const write = (file, value) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), typeof value === 'string' ? value : formatEntryJson(value))
  }
  const contract = (...shared_boundaries) => write(CONTRACT, { schema_version: 3, shared_boundaries })
  write(`${OWNERS}/_meta.json`, { schema_version: 2 })
  write(`${OWNERS}/price.quote.json`, concept('price.quote', '报价', at('price', 'quotePrice')))
  write(`${OWNERS}/price.label.json`, concept('price.label', '价钱怎么写', at('label', 'priceLabel'), [at('mixed', 'shortLabel')]))
  write('scripts/concept-owners-baseline.json', { version: 1, second_write_ports: [], pending_write_doors: [], unregistered_boundaries: [] })
  write('scripts/boundary-owners-ledger.json', { version: 1, reanchored: [], retirements: [] })
  for (const [file, ...symbols] of [['price', 'quotePrice', 'roundPrice'], ['label', 'priceLabel'], ['mixed', 'shortLabel', 'longLabel'], ['fresh', 'freshOne', 'freshTwo'], ['copy', 'twice'], ['copy2', 'twice']]) {
    write(`electron/shared/${file}.ts`, symbols.map((symbol) => `export function ${symbol}() { return '${symbol}' }`).join('\n'))
  }
  assert.equal(git('init', '-q', '-b', 'main').status, 0)
  git('add', '-A')
  git('commit', '-qm', 'base')
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  write('.git/hooks/pre-commit', `#!/bin/sh\nNOMI_GIT_HOOK_DISPATCH=pre-commit exec "${process.execPath}" "${script}"\n`)
  fs.chmodSync(path.join(root, '.git/hooks/pre-commit'), 0o755)
  return {
    root, git, write, contract,
    register: (...args) => call(process.execPath, [script, ...args]),
    commit: (...args) => git('commit', '-m', 'change', ...args),
    committed: (subject) => { const shown = git('show', `HEAD:${OWNERS}/${subject}.json`); return shown.status ? null : JSON.parse(shown.output.trim()) },
    check: () => call(process.execPath, [checker, '--repo-root', root]),
    clean: () => git('status', '--porcelain').output.trim() === '',
  }
}

test('文件里还没有登记：合同自己的话写成一件新的事，跟着这次提交进，检查随后是绿的', () => {
  const r = repo()
  r.contract(boundary('fresh', 'freshOne'), boundary('fresh', 'freshTwo'))
  r.git('add', '-A')
  assert.equal(r.check().status, 1, '补之前检查要红，不然这条测不出东西')
  const done = r.commit()
  assert.equal(done.status, 0, done.output)
  assert.match(done.output, /＋ docs\/engineering\/concept-owners\/price\.fresh-one\.json（新建）：「freshOne 只在这里算」主人 electron\/shared\/fresh\.ts#freshOne、electron\/shared\/fresh\.ts#freshTwo/)
  const made = r.committed('price.fresh-one')
  assert.deepEqual([made.owner, made.write_api.length, made.since], [at('fresh', 'freshOne'), 2, '2026-12-27'])
  assert.match(made.notes, /2026-12-27-demo\.root-cause\.json 自动登记，分类抄自 price\./)
  assert.ok(r.clean(), '工作区不该剩下没提交的东西')
  assert.equal(r.check().status, 0, r.check().output)
})

test('主人就住在这个文件：给它加一行，别的字一个不动', () => {
  const r = repo()
  const before = r.committed('price.quote')
  r.contract(boundary('price', 'roundPrice'))
  r.git('add', '-A')
  const done = r.commit()
  assert.equal(done.status, 0, done.output)
  assert.match(done.output, /price\.quote\.json：「报价」多一个入口 electron\/shared\/price\.ts#roundPrice/)
  assert.deepEqual(r.committed('price.quote'), { ...before, write_api: [...before.write_api, at('price', 'roundPrice')] })
  assert.equal(r.check().status, 0, r.check().output)
})

test('文件里有别的事、主人不在这里：不猜，拦下并给出两句能直接跑的命令，答完就能提交', () => {
  for (const [answer, subject] of [[['--to', 'price.label'], 'price.label'], [['--new'], 'price.long-label']]) {
    const r = repo()
    r.contract(boundary('mixed', 'longLabel'), boundary('fresh', 'freshOne'))
    r.git('add', '-A')
    const stopped = r.commit()
    assert.equal(stopped.status, 1)
    assert.match(stopped.output, /mixed\.ts#longLabel（docs\/fixes\/2026-12-27-demo\.root-cause\.json）\s+差什么：这个文件里已经有登记过的事/)
    assert.match(stopped.output, /register-boundaries\.mjs 'electron\/shared\/mixed\.ts#longLabel' --to price\.label {3}（价钱怎么写）/)
    assert.match(stopped.output, /'electron\/shared\/mixed\.ts#longLabel' --new/)
    assert.doesNotMatch(stopped.output, /- electron\/shared\/fresh\.ts/, '认得出的那个已经写好，不该再列进差的里面')
    const answered = r.register('electron/shared/mixed.ts#longLabel', ...answer)
    assert.equal(answered.status, 0, answered.output)
    assert.equal(r.commit().status, 0)
    assert.ok(r.committed(subject).write_api.some((entry) => entry.symbol === 'longLabel'))
    assert.equal(r.check().status, 0, r.check().output)
  }
})

test('合同写的符号不在那个文件、别处还有同名的一份：都拦下并说清差什么，不写登记', () => {
  const r = repo()
  r.contract(boundary('fresh', 'gone'), boundary('copy', 'twice'))
  r.git('add', '-A')
  const stopped = r.commit()
  assert.equal(stopped.status, 1)
  assert.match(stopped.output, /fresh\.ts#gone.*\s+差什么：这个文件里找不到它的定义/)
  assert.match(stopped.output, /copy\.ts#twice.*\s+差什么：别处还有同名的一份：electron\/shared\/copy2\.ts/)
  assert.equal(r.git('status', '--porcelain', '--', OWNERS).output.trim(), '')
  // 同一份合同里没问题的那处不受牵连：照样写好，也不会不声不响地丢掉
  r.contract(boundary('copy', 'twice'), boundary('fresh', 'freshOne'))
  r.git('add', '-A')
  const half = r.commit()
  assert.equal(half.status, 1)
  assert.match(half.output, /price\.fresh-one\.json（新建）/)
  assert.match(half.output, /有 1 处共享边界认不出主人/)
})

test('`git commit -a` 用的是另一份暂存区：补的那一行照样进这次提交', () => {
  const r = repo()
  r.contract(boundary('price', 'quotePrice'))
  r.git('add', '-A')
  assert.equal(r.commit().status, 0)
  r.contract(boundary('price', 'quotePrice'), boundary('price', 'roundPrice'))
  const done = r.commit('-a')
  assert.equal(done.status, 0, done.output)
  assert.ok(r.committed('price.quote').write_api.some((entry) => entry.symbol === 'roundPrice'))
  assert.ok(r.clean())
})

test('归属账里给边界改了名、登记没跟着改（#1972 那次的样子）：合同没进这次提交也看得出来', () => {
  const r = repo()
  r.contract(boundary('mixed', 'shortLabel'))
  r.git('add', '-A')
  assert.equal(r.commit().status, 0)
  r.write('scripts/boundary-owners-ledger.json', { version: 1, retirements: [], reanchored: [{ contract: CONTRACT, ...at('mixed', 'shortLabel'), anchor: at('mixed', 'longLabel'), reason: '改名' }] })
  r.git('add', '-A')
  const stopped = r.commit()
  assert.equal(stopped.status, 1, stopped.output)
  assert.match(stopped.output, /mixed\.ts#longLabel' --to price\.label/)
})

test('这次提交没碰合同：哪怕仓里还有没登记的，也不拦、不改', () => {
  const r = repo()
  r.contract(boundary('fresh', 'freshOne'))
  r.git('add', '-A')
  r.commit('--no-verify')
  r.write('note.txt', 'x')
  r.git('add', '-A')
  assert.equal(r.commit().status, 0)
  assert.equal(r.committed('price.fresh-one'), null)
  assert.equal(r.register().status, 0, '手动跑一次看全部合同，照样补得上')
  assert.equal(r.commit().status, 0)
  assert.ok(r.committed('price.fresh-one'))
})

test('只提交指定文件、或登记文件里还有没放进提交的改动：写好但不替人塞进去', () => {
  const only = repo()
  only.contract(boundary('fresh', 'freshOne'))
  only.git('add', '-A')
  const stopped = only.commit('--', CONTRACT)
  assert.equal(stopped.status, 1)
  assert.match(stopped.output, /还没放进提交：docs\/engineering\/concept-owners\/price\.fresh-one\.json/)
  only.git('add', '-A')
  assert.equal(only.commit().status, 0)

  const half = repo()
  half.contract(boundary('price', 'roundPrice'))
  half.git('add', '-A')
  half.write(`${OWNERS}/price.quote.json`, { ...half.committed('price.quote'), notes: '我正在改的话' })
  assert.equal(half.commit().status, 1)
  assert.equal(half.committed('price.quote').notes, '测试用')
  assert.deepEqual(gitPaths(['diff', '--cached', '--name-only', '--', OWNERS], { cwd: half.root }), [])
})
