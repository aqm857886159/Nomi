import process from 'node:process'
import console from 'node:console'
// Windows installed-build exercise. The caller owns installer provenance, a clean
// offline desktop, and the independently verified checkout and v2 build stamp.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const self = fileURLToPath(import.meta.url)
const base = path.join(path.dirname(self), 'installed-cards')
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'))
const sha = data => createHash('sha256').update(data).digest('hex')
const digest = file => sha(fs.readFileSync(file))
const save = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
function absolute(file) {
  assert.match(file, /^[a-z]:[\\/]/i)
  assert(!file.slice(2).includes(':') && !file.split(/[\\/]/).includes('..'))
  return path.resolve(file)
}
function under(root, file) {
  const rel = path.relative(root, file)
  assert(rel && !path.isAbsolute(rel) && !rel.split(path.sep).includes('..'))
  return file
}
function regular(file) {
  assert.equal(fs.realpathSync.native(file).toLowerCase(), file.toLowerCase())
  assert(fs.lstatSync(file).isFile())
  return file
}
async function binaryHash(file) {
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(regular(file))) hash.update(chunk)
  return hash.digest('hex')
}
const moduleAt = file => import(pathToFileURL(file).href)
const pair = ['zh-CN', 'en']
const defaults = ['framing', 'assistant-edit']
// A fixed stage only. No error text, file names, Git output, environment or child logs.
let stage = 'runner'

// Scratch is not an artifact. No inherited job tokens, Git config, proxies,
// Electron override, user profile, provider settings, or Node preload flags.
function sandbox(root) {
  const system = process.env.SystemRoot
  const env = {
    SystemRoot: system, windir: system, ComSpec: path.join(system, 'System32', 'cmd.exe'),
    SystemDrive: system.slice(0, 2), OS: 'Windows_NT',
    PATH: [path.dirname(process.execPath), path.join(system, 'System32'), system].join(';'),
    PATHEXT: '.COM;.EXE;.BAT;.CMD', TSX_DISABLE_CACHE: '1',
    NOMI_DISABLE_AUTO_UPDATE: '1', NOMI_TEST_NETWORK_GUARD: '1',
    // As in telemetry-consent.walk.mjs, absent values would select the release's built-in feedback destination.
    NOMI_INTAKE_ENDPOINT: '', NOMI_INTAKE_TOKEN: '',
  }
  for (const [key, dir] of Object.entries({ HOME: 'home', APPDATA: 'roaming', LOCALAPPDATA: 'local', TEMP: 'tmp', EVIDENCE_DIR: 'checks' })) {
    env[key] = path.join(root, dir)
    fs.mkdirSync(env[key])
  }
  return { ...env, USERPROFILE: env.HOME, HOMEDRIVE: root.slice(0, 2), HOMEPATH: env.HOME.slice(2), TMP: env.TEMP, TMPDIR: env.TEMP }
}

async function exercise({ entry, cards, verify }) {
  const { values } = parseArgs({ options: {
    repo: { type: 'string' }, app: { type: 'string' }, out: { type: 'string' }, stamp: { type: 'string' },
  } })
  const env = process.env
  assert(env.GITHUB_ACTIONS === 'true' && env.CI === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted')
  assert(env.RUNNER_OS === 'Windows' && env.GITHUB_EVENT_NAME === 'workflow_dispatch')
  const runner = fs.realpathSync.native(absolute(env.RUNNER_TEMP))
  const repo = fs.realpathSync.native(absolute(values.repo))
  assert.equal(fs.realpathSync.native(self).toLowerCase(), path.join(repo, 'tests/installer/installed-cards.mjs').toLowerCase())
  const executablePath = regular(under(runner, absolute(values.app)))
  const out = under(runner, absolute(values.out))
  assert.match(values.stamp, /^[0-9a-f]{40}$/)
  assert.equal(path.basename(executablePath).toLowerCase(), 'nomi.exe')
  assert(!/[\\/](?:win-unpacked|node_modules|dist(?:-electron)?)[\\/]/i.test(executablePath))
  const folder = path.dirname(executablePath)
  assert.equal(path.basename(folder).toLowerCase(), 'installed')
  stage = 'install-receipt'
  const uninstaller = regular(path.join(folder, 'Uninstall Nomi.exe'))
  const proof = regular(under(runner, path.join(path.dirname(folder), 'receipt.json')))
  const receiptHash = digest(proof)
  const installed = read(proof)
  assert.equal(installed.app.toLowerCase(), executablePath.toLowerCase())
  assert.equal(absolute(installed.location).toLowerCase(), folder.toLowerCase())
  assert.equal(installed.registryHive, 'HKCU')
  assert.equal(installed.installationExitCode, 0)
  assert.match(installed.installerSha256, /^[0-9a-f]{64}$/)
  const asar = regular(path.join(path.dirname(executablePath), 'resources', 'app.asar'))
  assert.equal(fs.realpathSync.native(path.dirname(out)).toLowerCase(), path.dirname(out).toLowerCase())
  for (const root of [repo, path.dirname(executablePath)]) {
    const rel = path.relative(root, out)
    assert(path.isAbsolute(rel) || rel.split(path.sep)[0] === '..')
  }
  const git = (...args) => execFileSync('git', ['--no-optional-locks', '-c', 'core.longpaths=true', '-C', repo, ...args], {
    encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_GLOBAL: 'NUL' },
  }).trim()
  stage = 'git-head'
  const source = git('rev-parse', 'HEAD')
  assert.match(source, /^[0-9a-f]{40}$/)
  const clean = () => {
    stage = 'git-tracked'
    assert.equal(git('status', '--porcelain=v1', '--untracked-files=no'), '')
    stage = 'git-other'
    assert.equal(git('ls-files', '--others', '--exclude-standard', '--', '.', ':(exclude)tests/installer'), '')
  }
  clean()
  const require = createRequire(path.join(repo, 'package.json'))
  // Even the packaged launcher compares against require('electron'). Its npm
  // entry tries to install a missing binary. Inspect the exact files first.
  stage = 'electron-files'
  const launcher = createRequire(path.join(repo, 'tests/ux/_launchApp.mjs'))
  const runtime = under(repo, path.dirname(launcher.resolve('electron')))
  assert.equal(fs.readFileSync(regular(path.join(runtime, 'path.txt')), 'utf8'), 'electron.exe')
  regular(path.join(runtime, 'dist', 'electron.exe'))
  stage = 'asar-stamps'
  const { extractFile } = require('@electron/asar')
  const inside = (...parts) => JSON.parse(extractFile(asar, path.join(...parts)).toString('utf8'))
  const stamp = { version: 2, tree: values.stamp }
  for (const dir of ['dist', 'dist-electron']) assert.deepEqual(inside(dir, 'build-stamp.json'), stamp)
  const version = read(path.join(repo, 'package.json')).version
  const pkg = inside('package.json')
  assert.equal(pkg.name, 'nomi')
  assert.equal(pkg.version, version)
  const identity = async () => ({ exeSha256: await binaryHash(executablePath), asarSha256: await binaryHash(asar) })
  stage = 'binary-identity'
  const app = await identity()
  assert.equal(installed.appVersion, version)
  assert.equal(installed.displayVersion, version)
  assert.equal(installed.removesOnlyOwnFiles, version)
  assert.equal(installed.appExeSha256, app.exeSha256)
  assert.equal(installed.appAsarSha256, app.asarSha256)
  assert.equal(installed.uninstallerSha256, await binaryHash(uninstaller))
  stage = 'prepare-output'
  const { registerTestTemp, cleanupTestTemp } = await moduleAt(path.join(repo, 'scripts/_test-temp.mjs'))
  fs.mkdirSync(out)
  const takes = []
  const scripts = entry === self ? [self, path.join(base, 'capture.mjs'), path.join(base, 'verify-films.mjs')] : [self, entry]
  const driver = () => Object.fromEntries([...scripts, path.join(base, 'observe.cjs')]
    .map(file => [path.basename(file), digest(regular(file))]))
  stage = 'driver-identity'
  const driverHashes = driver()
  for (const card of cards) {
    for (const locale of pair) {
      assert(!fs.existsSync(path.join(out, 'STOP')))
      const name = card + '-' + locale
      const take = path.join(out, name)
      fs.mkdirSync(take)
      stage = 'isolate'
      const root = registerTestTemp(fs.realpathSync.native(fs.mkdtempSync(path.join(runner, 'nomi-card-'))))
      try {
        stage = 'spawn-isolated'
        const child = spawnSync(process.execPath, [entry, '--one'], {
          cwd: root, windowsHide: true, env: sandbox(root), stdio: ['pipe', 'ignore', 'ignore'],
          input: JSON.stringify({ repo, executablePath, asar, take, card, locale, version, app, stamp, source }),
        })
        stage = 'child-receipt'
        const receipt = read(regular(path.join(take, 'receipt.json')))
        console.log(name, receipt.stage, receipt.where || '')
        assert(child.status === 0 && !child.signal && !child.error && receipt.stage === 'manual-review')
        assert.equal(receipt.card, card)
        assert.equal(receipt.locale, locale)
        assert.deepEqual(receipt.app, app)
        assert(receipt.cleanExit && receipt.isPackaged && !receipt.network.blocked && !receipt.network.forbiddenEvents)
        assert.equal(receipt.capture.name, card)
        assert.equal(receipt.capture.sha256, digest(regular(path.join(take, card + '.webp'))))
        assert(receipt.shots.some(shot => shot.name === card))
        for (const shot of receipt.shots) assert.equal(digest(regular(path.join(take, shot.name + '.png'))), shot.sha256)
        if (card === 'framing') {
          assert.equal(receipt.films.length, 2)
          for (const film of receipt.films) assert.equal(digest(regular(path.join(take, film.file))), film.sha256)
        } else if (card === 'assistant-edit') assert(receipt.assistant.applied && receipt.assistant.undo && receipt.protocol.requests === 3)
        else assert((await verify(receipt)) !== false)
        takes.push({ name, sha256: receipt.capture.sha256 })
      } finally {
        cleanupTestTemp(root)
      }
    }
    assert.notEqual(takes.at(-1).sha256, takes.at(-2).sha256)
  }
  stage = 'recheck-identity'
  assert.deepEqual(await identity(), app)
  assert.equal(digest(regular(proof)), receiptHash)
  assert.equal(git('rev-parse', 'HEAD'), source)
  clean()
  stage = 'recheck-driver'
  assert.deepEqual(driver(), driverHashes)
  save(path.join(out, 'captures.json'), {
    driverHashes, installerSha256: installed.installerSha256,
    source, stamp, appVersion: version, appExeSha256: app.exeSha256, appAsarSha256: app.asarSha256, takes, manualReviewRequired: true,
  })
}

// One process per profile. Only synthetic evidence leaves scratch.
async function one({ cards, capture }) {
  const root = process.cwd()
  const { repo, executablePath, asar, take, card, locale, version, app, stamp, source } = JSON.parse(fs.readFileSync(0, 'utf8'))
  assert(cards.includes(card) && pair.includes(locale))
  assert.equal(os.tmpdir(), path.join(root, 'tmp'))
  assert.equal(process.env.USERPROFILE, path.join(root, 'home'))
  const evidence = name => under(root, path.resolve(root, name))
  const require = createRequire(path.join(repo, 'package.json'))
  const ux = file => moduleAt(path.join(repo, 'tests/ux', file + '.mjs'))
  const guard = () => assert(!fs.existsSync(path.join(take, '..', 'STOP')))
  const receipt = { source, stamp, version, app, card, locale, stage: 'preflight', paid: false, publishable: false,
    limitation: card === 'area' ? 'Isolated local tool rehearsal. No real model request.' : card === 'assistant-edit'
      ? 'Scripted loopback replies. The edit and undo are real. No model comprehension or live provider was tested.'
      : 'Three bundled stills on a synthetic timeline. Check both final encoded files and framing.' }
  try {
    capture ??= (await moduleAt(path.join(base, 'capture.mjs'))).capture
    await capture({ receipt, repo, base, guard, require, ux, executablePath, asar, locale, evidence, regular, under, digest, read, sha })
    const files = [...receipt.shots.map(s => s.name + '.png'), card + '.webp', ...(receipt.films || []).map(f => f.file)]
    for (const file of files) {
      assert.match(file, /^[a-z-]+\.(png|webp|mp4)$/)
      fs.copyFileSync(regular(evidence(file)), path.join(take, file), fs.constants.COPYFILE_EXCL)
    }
    receipt.stage = 'manual-review'
  } catch {
    receipt.where = receipt.stage
    receipt.stage = 'blocked'
    process.exitCode = 1
  } finally {
    const body = JSON.stringify(receipt)
    assert(!/[a-z]:[\\/]|file:\/\/|https?:\/\/|Bearer |\\\\\\\\/i.test(body))
    save(path.join(take, 'receipt.json'), receipt)
  }
}

export async function runInstalledCards(options) {
  try {
    assert.equal(process.platform, 'win32')
    assert.equal(process.arch, 'x64')
    assert.equal(process.versions.node.split('.')[0], '24')
    const entry = options ? fileURLToPath(options.entry) : self
    if (options) {
      assert.equal(entry, path.join(path.dirname(self), 'installed-area.mjs'))
      assert.equal(options.card, 'area')
      assert(typeof options.capture === 'function' && typeof options.verify === 'function')
    }
    const args = { ...options, entry, cards: options ? [options.card] : defaults }
    if (process.argv[2] === '--one') await one(args)
    else await exercise(args)
  } catch {
    console.error('Installed cards blocked at ' + stage + '.')
    process.exitCode = 1
  }
}

if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === self.toLowerCase()) await runInstalledCards()
