// 测试收尾只删得掉自己建的文件夹（2026-12-24，复盘 docs/engineering/direction-checks/2026-12-24-test-temp-owned-only.md）。
// 安全约束：凡是会被登记 / 删除 / 往里建世界的路径，一律在本用例自己的试验文件夹里；子进程的临时目录、家目录、当前目录都是假的。
// 改坏删除主人跑反例时，最多删掉试验文件夹里的东西。真的磁盘根 / 仓库 / /tmp 只喂给不删任何东西的判断函数。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as temp from './_test-temp.mjs'
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const href = (rel) => pathToFileURL(path.join(repoRoot, rel)).href
const NEIGHBOURS = ['a.txt', 'b.txt', 'c.txt']
const REFUSED = /test_temp_root_refused/

/** 试验文件夹：box/{tmp,home,work} 各放三个邻居文件。子进程只看得见这套假位置。 */
function sandbox(t) {
  const root = makeTempDir('owned-only-')
  t.after(() => cleanupTestTemp(root))
  const box = path.join(root, 'box')
  const dirs = { root, box, tmp: path.join(box, 'tmp'), home: path.join(box, 'home'), work: path.join(box, 'work') }
  for (const dir of [dirs.tmp, dirs.home, dirs.work]) {
    fs.mkdirSync(dir, { recursive: true })
    for (const name of NEIGHBOURS) fs.writeFileSync(path.join(dir, name), name)
  }
  return dirs
}

/** 在假位置里跑一段脚本；脚本把结果放进 out，最后一行 JSON 打回来。脚本退出时退出钩子照常跑。 */
function run(dirs, body, { world = true } = {}) {
  const source = [
    "import fs from 'node:fs'",
    "import os from 'node:os'",
    "import path from 'node:path'",
    `import { cleanupTestTemp, makeTempDir, registerTestTemp } from ${JSON.stringify(href('scripts/_test-temp.mjs'))}`,
    world ? `import { buildWalkCatalog, buildWorld, seedOldUserData } from ${JSON.stringify(href('tests/ux/_world.mjs'))}` : '',
    world ? `import { cleanupTempRoot, registerTempRoot } from ${JSON.stringify(href('tests/ux/_launchApp.mjs'))}` : '',
    'const out = {}',
    "const attempt = (fn) => { try { fn(); return 'done' } catch (error) { return error.message } }",
    body,
    "console.log('OUT=' + JSON.stringify(out))",
  ].join('\n')
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
    cwd: dirs.work,
    encoding: 'utf8',
    env: {
      ...process.env,
      TMPDIR: dirs.tmp, TEMP: dirs.tmp, TMP: dirs.tmp, HOME: dirs.home, USERPROFILE: dirs.home,
      TSX_TSCONFIG_PATH: path.join(repoRoot, 'tsconfig.json'),
    },
  })
  const line = /OUT=(.*)/.exec(result.stdout)
  assert.ok(line, `子进程没跑完（退出码 ${result.status}）：\n${result.stdout}\n${result.stderr}`)
  return { out: JSON.parse(line[1]), status: result.status, stderr: result.stderr }
}

const assertNeighbours = (dir) => {
  for (const name of NEIGHBOURS) assert.ok(fs.existsSync(path.join(dir, name)), `邻居文件被删了：${path.join(dir, name)}`)
}

test('事故那一行：只给设置目录、它的上一级是系统临时目录，关应用后邻居都在', (t) => {
  const dirs = sandbox(t)
  const { out, status } = run(dirs, `
    const world = buildWalkCatalog(makeTempDir('walk-settings-'))
    out.rootIsTmp = world.rootDir === fs.realpathSync(os.tmpdir())
    // 启动器对世界做的两步：起应用前登记根，关应用后删根
    out.register = attempt(() => registerTempRoot(world.rootDir))
    out.close = attempt(() => cleanupTempRoot(world.rootDir))
  `)
  assert.equal(status, 0)
  assertNeighbours(dirs.tmp)
  assert.deepEqual(out, { rootIsTmp: false, register: 'done', close: 'done' })
})

test('正常的世界收尾后自己的文件夹一个不剩；一条线建二十个再收，临时目录里不多出东西', (t) => {
  const dirs = sandbox(t)
  const { out, status } = run(dirs, `
    const mine = () => fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('nomi-')).sort()
    const before = mine()
    for (let i = 0; i < 20; i += 1) {
      const settings = makeTempDir('walk-settings-')
      const worlds = [buildWorld({ projects: [] }), buildWorld({ settingsDir: settings, projects: [] })]
      out.wrote ||= fs.existsSync(path.join(settings, 'model-catalog.json'))
      for (const world of worlds) world.cleanup()
      out.settingsKept ||= fs.existsSync(settings) // 在根外面的设置目录不归世界删
      cleanupTestTemp(settings)
    }
    const old = seedOldUserData('projects/v0.24.1-readonly-open')
    old.cleanup()
    out.before = before
    out.after = mine() // 进程还活着：靠的是收尾本身，不是退出钩子
  `)
  assert.equal(status, 0)
  assertNeighbours(dirs.tmp)
  assert.deepEqual(out.after, out.before)
  assert.equal(out.wrote, true)
  assert.equal(out.settingsKept, true)
  assert.deepEqual(fs.readdirSync(dirs.tmp).filter((name) => name.startsWith('nomi-')), [])
})

// One isolated child loads the real world owners once. Every refused operation MUST leave
// that box unchanged, including the cases reached through a link and the trailing separator.
test('危险的根当场报错、一个文件都不删不写', async (t) => {
  const dirs = sandbox(t)
  const cases = [
    ['根传家目录', dirs.home, 'home'],
    ['系统临时目录本身（末尾带斜杠）', dirs.tmp + path.sep, 'tmp'],
    ['系统临时目录和家目录的上级', dirs.box, 'tmp'],
    ['当前目录', '.', 'work'],
  ]
  for (const type of process.platform === 'win32' ? ['dir', 'junction'] : ['dir']) {
    const label = type === 'dir' ? '软链接' : '目录连接'
    const link = path.join(dirs.work, type)
    let skip
    try {
      fs.symlinkSync(dirs.home, link, type)
    } catch (error) {
      if (process.platform !== 'win32' || type !== 'dir' || error.code !== 'EPERM') throw error
      skip = 'Windows denied the directory symlink (EPERM). The junction runs separately.'
    }
    if (!skip) {
      assert.ok(fs.lstatSync(link).isSymbolicLink())
      assert.equal(fs.realpathSync(link), fs.realpathSync(dirs.home))
    }
    cases.push([`${label}指到家目录`, link, 'home', skip], [`末尾带斜杠的${label}`, link + path.sep, 'home', skip])
  }
  const { out, status } = run(dirs, `
    const dirs = ${JSON.stringify(dirs)}
    for (const [actual, expected] of [[os.homedir(), dirs.home], [os.tmpdir(), dirs.tmp], [process.cwd(), dirs.work]]) {
      if (fs.realpathSync(actual) !== fs.realpathSync(expected)) throw new Error('expected isolated directories')
    }
    for (const [name, target, keep, skip] of ${JSON.stringify(cases)}) {
      if (skip) continue
      const listing = () => fs.readdirSync(target).sort().join()
      const before = listing()
      const evidence = out[name] = {}
      evidence.register = attempt(() => registerTempRoot(target))
      evidence.cleanup = attempt(() => cleanupTempRoot(target))
      evidence.world = attempt(() => buildWorld({ rootDir: target, projects: [] }).cleanup())
      evidence.old = attempt(() => seedOldUserData('projects/v0.24.1-readonly-open', { rootDir: target }).cleanup())
      evidence.untouched = fs.existsSync(target) && listing() === before
      evidence.neighbours = ${JSON.stringify(NEIGHBOURS)}.every(file => fs.readFileSync(path.join(dirs[keep], file), 'utf8') === file)
    }
  `)
  assert.equal(status, 0)
  for (const [name, , keep, skip] of cases) {
    await t.test(name, { skip }, () => {
      assertNeighbours(dirs[keep])
      const evidence = out[name]
      for (const key of ['register', 'cleanup', 'world', 'old']) assert.match(evidence[key], REFUSED, `${key}: ${evidence[key]}`)
      assert.equal(evidence.untouched, true)
      assert.equal(evidence.neighbours, true)
    })
  }
})

test('仓库根和它的上级：删除主人拷进假仓库后，认得出自己所在的仓库', (t) => {
  const dirs = sandbox(t)
  const fake = path.join(dirs.work, 'fakerepo')
  fs.mkdirSync(path.join(fake, 'scripts'), { recursive: true })
  fs.copyFileSync(path.join(repoRoot, 'scripts/_test-temp.mjs'), path.join(fake, 'scripts/_test-temp.mjs'))
  const { out } = run(dirs, `
    const copy = await import(${JSON.stringify(pathToFileURL(path.join(fake, 'scripts/_test-temp.mjs')).href)})
    process.chdir(os.homedir())
    out.register = attempt(() => copy.registerTestTemp(${JSON.stringify(fake)}))
    out.cleanup = attempt(() => copy.cleanupTestTemp(${JSON.stringify(fake)}))
  `, { world: false })
  assert.ok(fs.existsSync(path.join(fake, 'scripts/_test-temp.mjs')), '假仓库被删了')
  assert.match(out.register, REFUSED)
  assert.match(out.cleanup, REFUSED)
})

test('登记之后当前目录换进了某个根：退出钩子跳过它、说出来，其余的照收', (t) => {
  const dirs = sandbox(t)
  const { out, status, stderr } = run(dirs, `
    out.stuck = makeTempDir('stuck-')
    out.other = makeTempDir('other-')
    process.chdir(out.stuck)
  `, { world: false })
  assert.equal(fs.existsSync(out.stuck), true)
  assert.equal(fs.existsSync(out.other), false)
  assert.match(stderr, REFUSED)
  assert.equal(status, 1)
})

// 只判断、不登记、不删：这几处是真的。
test('真的磁盘根、仓库、系统临时目录写法：判断函数认得出；自己建的、还不存在的放行', () => {
  const posix = process.platform === 'win32' ? [] : ['/tmp', '/tmp/', '/var/tmp', ...(fs.existsSync('/private/tmp') ? ['/private/tmp', '/private'] : [])]
  for (const place of [path.parse(repoRoot).root, repoRoot, path.dirname(repoRoot), ...posix]) {
    assert.throws(() => temp.assertRemovableTestRoot(place), REFUSED, place)
  }
  const own = makeTempDir('judge-')
  assert.equal(temp.assertRemovableTestRoot(own), own)
  assert.equal(temp.assertRemovableTestRoot(path.join(own, 'not-yet')), path.join(own, 'not-yet'))
  cleanupTestTemp(own)
  cleanupTestTemp(own) // 收两次不报错
  cleanupTestTemp(null) // isolate:false 的启动器就这么调
})
