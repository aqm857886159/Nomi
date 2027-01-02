// scripts/pre-push-contracts.mjs（pre-push 钩子入口）的真入口测试：在一份仓库副本里改文件、提交、起真的入口脚本，看它该叫谁、叫没叫到、红了拦不拦。
// 除工具说明字节数外，被叫的门在副本里换成一句话的假命令（见 fakeCommand），类型检查、vitest、lint 都不真跑：那些门自己会不会红，由各自的测试证明；
// 选哪几道门（纯函数）在 scripts/pre-push-structure.node-test.mjs。
// 以前这里真起五份 tsc 和整批 vitest，云端一轮 12 分钟，本机一个进程占三个核、4 G 内存（2026-12-27）。
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test, { after, before } from 'node:test'
import { fileURLToPath } from 'node:url'

import { makeTempDir } from './_test-temp.mjs'
import { TAG_IN_MAIN_NOTICE, diffTreeSnapshots, formatSummary, runNode, runWithDeadline } from './pre-push-contracts.mjs'
import { nodeTestSuite } from './run-node-test-suites.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FAST_GATE = 'check:fast:test-temp-static'

const BODY = [
  '1. 做了什么：改一处说明',
  '2. 创作者感觉到什么：没有变化',
  '3. 怎么验的：本测试',
  '4. 碰没碰钱和老项目：没碰',
  '5. 删了什么：没有',
].join('\n')

let work
let baseSha
let calls
const ZERO = '0'.repeat(40)
const git = (...args) => execFileSync('git', args, { cwd: work, encoding: 'utf8' }).trim()
const write = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true })
  fs.writeFileSync(path.join(work, file), text)
}
const commit = (message) => git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', message)

/** 假命令：记下自己被叫了、带着什么参数；PREPUSH_RED 点到它的名字就红。 */
const fakeCommand = (name) => `import fs from 'node:fs'\nfs.appendFileSync(process.env.PREPUSH_CALLS, ['${name}', ...process.argv.slice(2)].join(' ') + '\\n')\nif (process.env.PREPUSH_RED === '${name}') { console.log('${name} 红了'); process.exit(1) }\n`

// 只在隔离副本里缩小样本。保留真实的工具说明检查、契约收集器和钩子入口。
function stubUnrelatedGates() {
  const pkg = JSON.parse(fs.readFileSync(path.join(work, 'package.json'), 'utf8'))
  const fake = (name) => {
    const file = `scripts/fake/${name.replaceAll(':', '-')}.mjs`
    write(file, fakeCommand(name))
    return `node ./${file}`
  }
  pkg.scripts = {
    'check:filesize': fake('check:filesize'),
    [FAST_GATE]: fake(FAST_GATE),
    'check:new': fake('first') + ' && ' + fake('check:new'),
    'check:mcp-payload': 'node --import tsx scripts/check-mcp-payload.ts',
    'ci:browser': fake('ci:browser'),
    'lint:changed': fake('lint:changed'),
    typecheck: pkg.scripts.typecheck,
  }
  write('package.json', JSON.stringify(pkg, null, 2))
  write('scripts/typecheck.mjs', fakeCommand('typecheck'))
  write('scripts/run-node-test-suites.mjs', fakeCommand('test:node-suites'))
}

/** 依赖逐个链回真仓库，只有 vitest 是假的。不整个链过去：真仓库的类型检查缓存也在 node_modules 里，测试不该写它。 */
const links = []
function linkDependencies() {
  const real = path.join(repoRoot, 'node_modules')
  const fake = path.join(work, 'node_modules')
  fs.mkdirSync(path.join(fake, 'vitest'), { recursive: true })
  for (const entry of fs.readdirSync(real)) {
    if (entry.startsWith('.') || entry === 'vitest') continue
    links.push(path.join(fake, entry))
    fs.symlinkSync(path.join(real, entry), links.at(-1), 'junction')
  }
  fs.writeFileSync(path.join(fake, 'vitest/vitest.mjs'), fakeCommand('vitest'))
}

before(() => {
  const home = makeTempDir('nomi-prepush-')
  work = path.join(home, 'repo')
  calls = path.join(home, 'calls.txt')
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim()
  execFileSync('git', ['clone', '-q', '--shared', '--no-checkout', repoRoot, work])
  // 只有这个临时副本要在系统临时目录的深路径下检出旧项目夹具，不动开发者的 Git 设置。
  if (process.platform === 'win32') git('config', '--local', 'core.longpaths', 'true')
  git('sparse-checkout', 'set', '--no-cone', '/*', '!/marketing/', '!/skills/', '!/docs/design/') // 素材 300 MB，挑门用不到，不落盘
  git('checkout', '-q', '--detach', head)
  write('scripts/pre-push-contracts.mjs', fs.readFileSync(path.join(repoRoot, 'scripts/pre-push-contracts.mjs'), 'utf8'))
  stubUnrelatedGates()
  git('add', '-A')
  commit('fixture: every gate is a fake command')
  baseSha = git('rev-parse', 'HEAD')
  git('update-ref', 'refs/remotes/origin/main', baseSha)
  linkDependencies()
})
// 先只摘链接（rmdir 不跟进目标），再由 _test-temp 收目录
after(() => { for (const link of links) try { fs.rmdirSync(link) } catch { fs.rmSync(link, { force: true }) } })

function commitChange(files) {
  git('reset', '-q', '--hard', baseSha)
  for (const [file, text] of Object.entries(files)) write(file, text)
  git('add', '-A')
  commit('test change')
}
const DOC_CHANGE = Object.freeze({ 'docs/engineering/prepush-note.md': '# note\n' })
const CODE_CHANGE = Object.freeze({
  'src/prepushProbe.ts': 'export const prepushProbe = 1\n',
  'src/PrepushCopy.tsx': "export const PrepushCopy = () => t('a.b')\n",
  'src/prepushProbe.test.ts': "import { expect, it } from 'vitest'\nimport { prepushProbe } from './prepushProbe'\nit('is one', () => expect(prepushProbe).toBe(1))\n",
  'src/future.structure.test.ts': 'export {}\n',
  'scripts/prepush-probe.node-test.mjs': `${fakeCommand('node-probe')}export const probe = '../src/prepushProbe.ts'\n`,
})

/**
 * 云端把这次 PR 的 base 放进 *_BASE_REF / NOMI_CHANGED_BASE，子进程继承后会拿整个 PR 的改动当副本的改动；清掉。
 * NODE_TEST_CONTEXT 也清：外层 node --test 设了它，子进程里再 node --test 就不真跑了（假绿）。
 * NOMI_GIT_HOOK_DISPATCH 也清：这份测试自己会在推送钩子里跑（相关单测），不清就把外面那个标记带进来了。
 */
function hookEnv(extra) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/_BASE_REF$|^NOMI_CHANGED_BASE$|^NODE_TEST_CONTEXT$|^NOMI_GIT_HOOK_DISPATCH$|^NOMI_PR_BODY/.test(key)))
  return { ...env, PREPUSH_CALLS: calls, ...extra }
}
const entry = () => path.join(work, 'scripts/pre-push-contracts.mjs')
/** 起一次真入口；called = 这一次真被叫到的假命令。真钩子调用时 git 会传 <remote名> <url>，ref 行走 stdin。 */
function prePush({ body = BODY, args = ['origin', 'https://example.invalid/r.git'], refLine, dispatched = true, red, env = {} } = {}) {
  fs.writeFileSync(calls, '')
  const sha = git('rev-parse', 'HEAD')
  const result = spawnSync(process.execPath, [entry(), ...args], {
    cwd: work,
    encoding: 'utf8',
    input: refLine ? refLine(sha) : `refs/heads/topic ${sha} refs/heads/topic ${ZERO}\n`,
    env: hookEnv({ ...(body === null ? {} : { NOMI_PR_BODY: body }), ...(dispatched ? { NOMI_GIT_HOOK_DISPATCH: 'pre-push' } : {}), ...(red ? { PREPUSH_RED: red } : {}), ...env }),
  })
  const called = fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean)
  return { status: result.status, stderr: result.stderr, called, names: new Set(called.map((line) => line.split(' ')[0])) }
}
const selectedOf = (stderr) => (/\[pre-push\] 改动 [^\n]*?跑：([^\n]*)/.exec(stderr)?.[1] ?? '').split('、').filter(Boolean)
const marked = (stderr, mark) => [...stderr.matchAll(new RegExp(`${mark} ((?:check|test|lint)[\\w:-]*|typecheck)`, 'g'))].map((match) => match[1])

// ── 该叫谁、叫没叫到、红了拦不拦 ────────────────────────────────────────────────────────────────────

test('快门岗失败立即阻断，长套件须等快门岗成功才启动', () => {
  commitChange(DOC_CHANGE)
  const failed = prePush({ red: FAST_GATE })
  assert.equal(failed.status, 1, failed.stderr)
  assert.deepEqual(failed.called, [FAST_GATE])
  assert.deepEqual([...new Set(marked(failed.stderr, '✖'))], [FAST_GATE])

  const passed = prePush()
  assert.equal(passed.status, 0, passed.stderr)
  assert.equal(passed.called[0], FAST_GATE)
  assert.equal(passed.called.filter((line) => line === FAST_GATE).length, 1)
  assert.ok(passed.names.has('test:node-suites'))
})

test('快门岗的超时阻断，长套件的超时仍单列', () => {
  const results = [FAST_GATE, 'test:node-suites'].map((name) => ({ name, status: 124, output: '', ms: 1 }))
  const summary = formatSummary(results)
  assert.deepEqual(summary.failed, [results[0]])
  assert.match(summary.text, /⏱ test:node-suites/)
})

test('快门岗的真实 Node 测试由命令表独占，不进入长套件', () => {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
  const file = 'scripts/check-test-temp-static.node-test.mjs'
  assert.equal(scripts[FAST_GATE], `node --test ./${file}`)
  assert.deepEqual(nodeTestSuite(scripts, [file, 'scripts/pre-push-contracts.node-test.mjs']), ['scripts/pre-push-contracts.node-test.mjs'])
})

test('改了代码：选中的每道门都真叫到；一道红就拦，点名它，其余照样跑完', () => {
  commitChange(CODE_CHANGE)
  const { status, stderr, called, names } = prePush({ red: 'check:filesize' })
  assert.equal(status, 1, stderr)
  assert.match(stderr, /BLOCKED/)
  assert.deepEqual([...new Set(marked(stderr, '✖'))], ['check:filesize'], stderr)
  const selected = selectedOf(stderr)
  for (const name of ['typecheck', 'test:scan-guards', 'test:node-suites', 'lint:changed', 'check:new']) assert.ok(selected.includes(name), name)
  assert.deepEqual(new Set([...marked(stderr, '✅'), 'check:filesize']), new Set(selected), '选中的门每道都要有结果，不能悄悄少一道')
  for (const name of ['check:filesize', 'check:new', 'typecheck', 'lint:changed', 'test:node-suites']) {
    assert.equal(called.filter((line) => line.split(' ')[0] === name).length, 1, `${name} 必须真跑一次`)
  }
  assert.ok(called.indexOf('first') >= 0 && called.indexOf('first') < called.indexOf('check:new'), '保留 package.json 里串在一起的自测')
  assert.equal(names.has('ci:browser'), false)
  assert.equal(called.filter((line) => line.startsWith('vitest ') && line.includes('src/future.structure.test.ts')).length, 1)
  // Windows 的正式推送只少相关测试。平台选择和两个真实分发出口都要对上。
  const related = process.platform !== 'win32'
  assert.equal(selected.includes('test:related'), related)
  assert.equal(called.some((line) => line.startsWith('vitest ') && line.includes('src/prepushProbe.test.ts')), related)
  assert.equal(names.has('node-probe'), false, '整套 Node 不在 related 中重复跑')
})

test('工具说明超长时，真实推送入口拦下并报出精确超额字节数', () => {
  const file = 'electron/shared/agentCapabilities/verbs/readVerbs.ts'
  const source = fs.readFileSync(path.join(work, file), 'utf8')
  const marker = 'export const READ_GUIDELINES = Object.freeze(['
  assert.ok(source.includes(marker), '工具说明的来源变了，请改成当前入口再验')
  const { maxBytes } = JSON.parse(fs.readFileSync(path.join(work, 'scripts/mcp-payload-baseline.json'), 'utf8'))
  commitChange({ [file]: source.replace(marker, marker + '\n  "x".repeat(' + maxBytes + '),') })
  const { status, stderr } = prePush()
  assert.equal(status, 1, stderr)
  assert.match(stderr, /BLOCKED/)
  assert.deepEqual([...new Set(marked(stderr, '✖'))], ['check:mcp-payload'], stderr)
  const excess = /MCP payload ratchet failed: (\d+) > (\d+) \(over by (\d+) bytes\)/.exec(stderr)
  assert.ok(excess, stderr)
  assert.equal(Number(excess[2]), maxBytes)
  assert.ok(Number(excess[3]) > 0)
  assert.equal(Number(excess[3]), Number(excess[1]) - maxBytes)
})

test('只改文档也执行全部本机检查和两组整套测试，不执行 ci: 命令', () => {
  commitChange(DOC_CHANGE)
  const { status, stderr, names } = prePush()
  assert.equal(status, 0, stderr)
  for (const name of ['check:filesize', 'check:new', 'typecheck', 'vitest', 'lint:changed', 'test:node-suites']) assert.ok(names.has(name), name)
  assert.equal(names.has('ci:browser'), false)
  assert.match(stderr, /CI 才是最终裁判/)
})

test('手动指定已分叉的目标：词表、画板和改动检查都从真实共同祖先开始', () => {
  commitChange(DOC_CHANGE)
  const shared = git('rev-parse', 'HEAD')
  write('docs/target.md', '只在目标分支')
  git('add', 'docs/target.md')
  commit('target side')
  const target = git('rev-parse', 'HEAD')
  git('checkout', '-q', '--detach', shared)
  write('scripts/fake/check-new.mjs', fakeCommand('check:new') + `
    const { VOCAB_BASE_REF, ROOT_CAUSE_BASE_REF, LINT_BASE_REF } = process.env
    fs.appendFileSync(process.env.PREPUSH_CALLS, ['compared', VOCAB_BASE_REF, ROOT_CAUSE_BASE_REF, LINT_BASE_REF].join(' ') + '\\n')
  `)
  git('add', 'scripts/fake/check-new.mjs')
  commit('topic side')
  const { status, stderr, called } = prePush({ dispatched: false, env: {
    PR_JUDGEMENT_BASE_REF: target, ROOT_CAUSE_BASE_REF: baseSha, VOCAB_BASE_REF: baseSha,
  } })
  assert.equal(status, 0, stderr)
  assert.ok(called.includes(['compared', shared, shared, shared].join(' ')), called.join('\n'))
})

test('请求正文真的交到判据手里：带着本机路径就红并点名，去掉才绿', () => {
  commitChange(DOC_CHANGE)
  const leaked = prePush({ body: `${BODY}\n截图在 ${['', 'Users', 'someone', 'shot.png'].join('/')}` })
  assert.equal(leaked.status, 1, leaked.stderr)
  assert.deepEqual([...new Set(marked(leaked.stderr, '✖'))], ['check:pr-judgement'], leaked.stderr)
  assert.match(leaked.stderr, /本机|个人路径/)
  const clean = prePush()
  assert.equal(clean.status, 0, clean.stderr)
  assert.match(clean.stderr, /✅ check:pr-judgement/)
})

// ── 推的是什么 ────────────────────────────────────────────────────────────────────────────────

test('分离 HEAD 推分支照样跑；红了就拦', () => {
  commitChange(DOC_CHANGE)
  const { status, stderr } = prePush({ red: 'check:filesize', refLine: (sha) => `HEAD ${sha} refs/heads/topic ${ZERO}\n` })
  assert.equal(status, 1, stderr)
  assert.match(stderr, /✖ check:filesize/)
})

test('删远端分支跳过，一道门都不叫', () => {
  commitChange(DOC_CHANGE)
  const { status, stderr, called } = prePush({ refLine: () => `(delete) ${ZERO} refs/heads/topic ${'c'.repeat(40)}\n` })
  assert.equal(status, 0, stderr)
  assert.match(stderr, /只是删除远端 ref/)
  assert.deepEqual(called, [])
})

test('必红：没有分发器标记就是手动跑，不读标准输入：伪造两个参数再塞一条删除，门照跑，不许当「只是删除」跳过', () => {
  commitChange(DOC_CHANGE)
  const { status, stderr, names } = prePush({ dispatched: false, refLine: () => `(delete) ${ZERO} refs/heads/topic ${'c'.repeat(40)}\n` })
  assert.equal(status, 0, stderr)
  assert.ok(names.has('check:filesize'), '门必须真的叫了')
  assert.doesNotMatch(stderr, /只是删除远端 ref/)
})

test('推 tag：指向的提交不在 origin/main 就跑；已在里面才跳过', () => {
  const refLine = (sha) => `refs/tags/v9 ${sha} refs/tags/v9 ${ZERO}\n`
  commitChange(DOC_CHANGE)
  const fresh = prePush({ red: 'check:filesize', refLine })
  assert.equal(fresh.status, 1, fresh.stderr)
  assert.match(fresh.stderr, /✖ check:filesize/)
  git('reset', '-q', '--hard', baseSha)
  const merged = prePush({ refLine })
  assert.equal(merged.status, 0, merged.stderr)
  assert.ok(merged.stderr.includes(TAG_IN_MAIN_NOTICE), merged.stderr)
  assert.deepEqual(merged.called, [])
})

test('要推的提交和工作树 HEAD 不是同一个 → 拒绝，一道门都不叫（指向 main 上的旧提交也不行，豁免只给 tag）', () => {
  commitChange(DOC_CHANGE)
  for (const line of [`refs/heads/old ${baseSha} refs/heads/old ${ZERO}\n`, `refs/heads/old ${baseSha} refs/notes/old ${ZERO}\n`, `refs/heads/other ${'b'.repeat(40)} refs/heads/other ${ZERO}\n`]) {
    const { status, stderr, called } = prePush({ refLine: () => line })
    assert.equal(status, 1, stderr)
    assert.match(stderr, /先 checkout 要推的提交再推/)
    assert.deepEqual(called, [])
  }
})

test('入口不接受缩小门集合的参数（只认 --list）', () => {
  for (const arg of ['--only=check:filesize', '--only', '', 'check:filesize']) {
    const { status, stderr } = prePush({ args: [arg] })
    assert.equal(status, 2, `参数 ${JSON.stringify(arg)} 应被拒：${stderr}`)
    assert.match(stderr, /不接受参数/)
  }
})

// ── 检查不许动树：HEAD、reflog 条数、git status --porcelain 前后必须一致 ────────────────────────────

test('树快照比对：HEAD 变、reflog 变多（即使 HEAD 复位）、status 变，都要判红并列出多出的 reflog', () => {
  const base = { head: 'aaaa', reflog: ['aaaa HEAD@{0}: commit: init'], reflogCount: 1, status: '' }
  assert.equal(diffTreeSnapshots(base, { ...base }).ok, true)

  const resetAndBack = {
    head: 'aaaa',
    reflog: [
      'aaaa HEAD@{0}: reset: moving to aaaa',
      'bbbb HEAD@{1}: reset: moving to bbbb',
      'aaaa HEAD@{2}: commit: init',
    ],
    reflogCount: 3,
    status: '',
  }
  const reflogDiff = diffTreeSnapshots(base, resetAndBack)
  assert.equal(reflogDiff.ok, false)
  assert.match(reflogDiff.lines.join('\n'), /git reflog 条数：1 → 3/)
  assert.match(reflogDiff.lines.join('\n'), /reset: moving to aaaa/)
  assert.match(reflogDiff.lines.join('\n'), /reset: moving to bbbb/)

  const dirty = diffTreeSnapshots(base, { ...base, status: '?? leaked.txt\n' })
  assert.equal(dirty.ok, false)
  assert.match(dirty.lines.join('\n'), /\+ \?\? leaked\.txt/)
})

test('必红：塞一道会 git reset 再 reset 回来的假检查，整趟必须红并点名「检查自己动了树」和多出来的 reflog', () => {
  commitChange(DOC_CHANGE)
  const headSha = git('rev-parse', 'HEAD')
  write('scripts/fake/check-filesize.mjs', [
    fakeCommand('check:filesize'),
    "import { execFileSync } from 'node:child_process'",
    `execFileSync('git', ['reset', '--hard', ${JSON.stringify(baseSha)}], { stdio: 'ignore' })`,
    `execFileSync('git', ['reset', '--hard', ${JSON.stringify(headSha)}], { stdio: 'ignore' })`,
  ].join('\n'))
  git('add', 'scripts/fake/check-filesize.mjs')
  commit('fixture: mutating gate')

  const { status, stderr } = prePush()
  assert.equal(status, 1, stderr)
  assert.match(stderr, /检查自己动了树/)
  assert.match(stderr, /git reflog 条数/)
  assert.match(stderr, /reset: moving to/)
})

test('必红：假检查在工作区留下未提交文件，整趟也必须红并点名「检查自己动了树」', () => {
  commitChange(DOC_CHANGE)
  write('scripts/fake/check-filesize.mjs', [
    fakeCommand('check:filesize'),
    "fs.writeFileSync('leaked-by-gate.tmp', 'dirty\\n')",
  ].join('\n'))
  git('add', 'scripts/fake/check-filesize.mjs')
  commit('fixture: dirtying gate')

  const { status, stderr } = prePush()
  fs.rmSync(path.join(work, 'leaked-by-gate.tmp'), { force: true })
  assert.equal(status, 1, stderr)
  assert.match(stderr, /检查自己动了树/)
  assert.match(stderr, /\+ \?\? leaked-by-gate\.tmp/)
})

// ── 手动跑 ───────────────────────────────────────────────────────────────────────────────────

test('手动跑可以用 NOMI_PR_BODY_FILE 给正文；文件读不了 = 明确报错退出，不是跳过', () => {
  commitChange(DOC_CHANGE)
  const bodyFile = path.join(path.dirname(work), 'body.md')
  fs.writeFileSync(bodyFile, BODY)
  const ok = prePush({ body: null, args: [], dispatched: false, env: { NOMI_PR_BODY_FILE: bodyFile } })
  assert.equal(ok.status, 0, ok.stderr)
  assert.match(ok.stderr, /PR 正文取自 NOMI_PR_BODY_FILE/)
  const missing = prePush({ body: null, args: [], dispatched: false, env: { NOMI_PR_BODY_FILE: `${bodyFile}.nope` } })
  assert.equal(missing.status, 1, missing.stderr)
  assert.match(missing.stderr, /NOMI_PR_BODY_FILE/)
})

// ── 硬超时：任何一道门、整个钩子都不会无限挂住 ──────────────────────────────────────────────────────

test('必红：一道门挂住 → 超时被终止，门名写进输出，状态非零', async () => {
  const started = Date.now()
  const result = await runNode(['-e', 'setInterval(() => {}, 1000)'], {}, { timeoutMs: 1500, name: 'probe:hang' })
  assert.ok(Date.now() - started < 20_000, '超时没生效')
  assert.notEqual(result.status, 0)
  assert.match(result.output, /超时：probe:hang/)
  assert.match(result.output, /已终止/)
})

test('必红：整个钩子超过期限 → 点名仍在跑的门、终止它们、返回 timedOut', async () => {
  const hang = (name) => async () => ({ name, ...(await runNode(['-e', 'setInterval(() => {}, 1000)'], {}, { timeoutMs: 60_000, name })) })
  const started = Date.now()
  const outcome = await runWithDeadline([hang('probe:a'), hang('probe:b')], 2, 1500)
  assert.ok(Date.now() - started < 20_000)
  assert.equal(outcome.timedOut, true)
  assert.equal(outcome.stillRunning.length, 2)
  assert.match(outcome.stillRunning.join(' '), /probe:a.*probe:b/)
})

test('分发器每一步也有硬超时：脚本挂住 → 非零', async () => {
  const gitHook = await import('./git-hook.mjs')
  const root = makeTempDir('nomi-hook-timeout-')
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true })
  fs.writeFileSync(path.join(root, 'scripts/hang.mjs'), 'setInterval(() => {}, 1000)\n')
  fs.writeFileSync(path.join(root, 'scripts/t.json'), JSON.stringify({ 'pre-commit': [['scripts/hang.mjs']] }))
  const started = Date.now()
  const code = gitHook.runHook('pre-commit', [], { root, table: path.join(root, 'scripts/t.json'), stepTimeoutMs: 1500 })
  assert.ok(Date.now() - started < 20_000)
  assert.notEqual(code, 0)
})
