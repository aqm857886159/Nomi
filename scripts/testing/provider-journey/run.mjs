import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import fixture from './fixture.cjs'
import { listen } from './receipt.mjs'
import { walk } from './walk.mjs'

const expected = '20b010939d062ecab5a90740d4e2ae14f7bd7406'
const env = process.env
assert(process.platform === 'win32' && process.versions.node.split('.')[0] === '24')
assert(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted' && env.RUNNER_OS === 'Windows')
assert(env.GITHUB_REPOSITORY === 'aqm857886159/Nomi' && env.GITHUB_EVENT_NAME === 'workflow_dispatch')
assert(env.GITHUB_REF === 'refs/heads/test/windows-assistant-scenarios' && env.CHECKED_REF === expected)
const root = path.join(env.GITHUB_WORKSPACE, 'source')
const same = (a,b) => path.relative(a,b) === ''
assert(same(process.cwd(), root) && same(import.meta.dirname, path.join(env.GITHUB_WORKSPACE,'scripts/testing/provider-journey')))
const temp = fs.realpathSync(env.RUNNER_TEMP)
const out = path.join(temp,'provider-journey')
fs.mkdirSync(out)
const profile = { locale:'zh-CN', theme:'light' }
const report = { result:'failed', stage:'source', source:expected, verifier:env.GITHUB_SHA, profile, shots:[] }
const saveFile = (name,data) => fs.writeFileSync(path.join(out,name), JSON.stringify(data,null,2)+'\n', {flag:'wx'})
const step = stage => { report.stage = stage }
const entry = f => path.join(root,f)
const ux = name => import(pathToFileURL(entry('tests/ux/'+name+'.mjs')).href)
const git = (...args) => execFileSync('git',['-c','core.longpaths=true','--no-optional-locks',...args],
  { cwd:root,encoding:'utf8',windowsHide:true }).trim()
const verifyCheckout = () => {
  assert.equal(git('rev-parse','HEAD'),expected)
  assert.equal(git('-C','..','rev-parse','HEAD'),report.verifier)
  assert.equal(git('status','--porcelain','--untracked-files=all'),'')
}

async function run() {
  verifyCheckout()
  const base = fs.mkdtempSync(path.join(temp,'provider-private-'))
  const scratch = file => path.join(base,file)
  for(const key of Object.keys(env)) {
    if(!/^(SystemRoot|windir|ComSpec|PATH|PATHEXT|SystemDrive|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|OS|CI|RUNNER_ENVIRONMENT)$/i.test(key)) delete env[key]
  }
  for(const name of ['home','tmp','local','appdata']) fs.mkdirSync(scratch(name))
  Object.assign(env,{HOME:scratch('home'), USERPROFILE:scratch('home'), HOMEDRIVE:base.slice(0,2),
    HOMEPATH:scratch('home').slice(2), LOCALAPPDATA:scratch('local'), APPDATA:scratch('appdata'),
    TEMP:scratch('tmp'), TMP:scratch('tmp'), TMPDIR:scratch('tmp'), GIT_TERMINAL_PROMPT:'0',
    GIT_NO_LAZY_FETCH:'1', NOMI_INTAKE_ENDPOINT:'', NOMI_INTAKE_TOKEN:'', NOMI_DISABLE_AUTO_UPDATE:'1'})
  assert(same(os.tmpdir(),env.TEMP) && same(os.homedir(),env.HOME))
  step('build-identity')
  // launchNomiApp calls assertFreshBuild on this source tree before spawning.
  const stamp = dir => JSON.parse(fs.readFileSync(entry(dir+'/build-stamp.json'),'utf8'))
  const built = stamp('dist')
  assert(built.version===2 && /^[0-9a-f]{40}$/.test(built.tree))
  assert.deepEqual(stamp('dist-electron'),built)
  report.buildTree = built.tree
  assert.equal(fs.readFileSync(entry('node_modules/electron/path.txt'),'utf8').trim(),'electron.exe')
  assert(fs.statSync(entry('node_modules/electron/dist/electron.exe')).isFile())
  const product = createRequire(entry('package.json'))
  const media = { NOMI_FFPROBE_PATH:product('@ffprobe-installer/ffprobe').path, NOMI_FFMPEG_PATH:product('ffmpeg-static') }
  for(const bin of Object.values(media)) {
    assert(fs.statSync(bin).isFile() && fs.realpathSync(bin).startsWith(entry('node_modules')+path.sep))
  }
  step('synthetic-world')
  const { buildWorld } = await ux('_world')
  const { launchNomiApp, QUIET_WALK_MODULE, repoRoot } = await ux('_launchApp')
  const { initialPreferences } = await ux('uiDriverOptions')
  const { guardLoadedError, readNetLog } = await ux('_paidNetwork')
  const { requireLiveWin, WINDOW_HANDOFF_TIMEOUT_MS } = await ux('_liveWindow')
  const { expect, DEFAULT_TIMEOUT_MS } = await ux('_assert')
  const shell = await ux('_shell')
  assert(same(repoRoot,root))
  const world = buildWorld(fixture.worldSpec())
  assert(same(path.dirname(fs.realpathSync(world.rootDir)),env.TEMP))
  assert.deepEqual(world.projects.map(p=>p.id),[fixture.paper])
  // Read-only clip covers use os.tmpdir(). Keep all renderer-triggered work inside this world.
  const mediaTemp = path.join(world.rootDir,'electron-tmp')
  fs.mkdirSync(mediaTemp)
  assert(same(fs.realpathSync(mediaTemp),mediaTemp))
  const project = fs.realpathSync(world.projects[0].lastKnownRootPath)
  assert(same(path.dirname(project),world.projectsDir))
  const local = await listen({root,project,ffmpeg:media.NOMI_FFMPEG_PATH,saveFile,step})
  const log = scratch('net.jsonl')
  const viewportSize = {width:1440,height:900}
  let instance, page, pid, fault
  const wire = p => {
    p.setDefaultTimeout(DEFAULT_TIMEOUT_MS)
    p.on('crash',()=>{fault='RENDERER_CRASH'})
    p.on('pageerror',()=>{fault='RENDERER_ERROR'})
  }
  function ledger() {
    const entries=readNetLog(log), audit=readNetLog(scratch('audit.jsonl'))
    if(guardLoadedError(entries) || !entries.every(e=>e.kind==='guard-loaded' && e.pid===pid &&
      e.layers.includes('http') && e.layers.includes('https'))) fault='NETWORK_GUARD'
    const denial = audit.find(e=>e.kind==='denied')
    if(denial || !audit.some(e=>e.kind==='ready') || audit.some(e=>e.pid!==pid || e.kind==='unparsable')) {
      fault='ISOLATION_GUARD'
      const classes = new Map([['unexpected decoder arguments','MEDIA_ARGS'], ['unexpected process','PROCESS'],
        ['unexpected socket','SOCKET'], ['pending-media','MEDIA_PENDING'], ['window-focus','FOCUS']])
      report.isolation = denial ? classes.get(denial.operation) ?? 'DENIED' : 'AUDIT_INVALID'
    }
    report.preview = { started:audit.filter(e=>e.kind==='scratch-poster').length,
      completed:audit.filter(e=>e.kind==='scratch-poster-done').length }
    if(fault) throw Object.assign(new Error(),{tag:fault})
    return audit
  }
  async function guard(){
    const state = await instance.app.evaluate(({app,BrowserWindow})=>({
      user:app.getPath('userData'), app:app.getAppPath(), pid:process.pid,
      ready:globalThis.__entryProvider(), guard:globalThis.__guardProvider(),
      windows:BrowserWindow.getAllWindows().map(w=>[w.isFocused(),w.getOpacity(),w.isFocusable()])
    }))
    assert(state.ready && state.pid===pid && same(state.user,world.userDataDir) && same(state.app,root))
    assert.deepEqual(state.guard,{active:true,quietViolations:[]})
    assert.deepEqual(state.windows,[[false,0,false]])
    assert(same(fileURLToPath(page.url()),entry('dist/index.html')))
    ledger()
  }
  const shot = async name => {
    assert(/^[a-z-]+$/.test(name))
    assert.deepEqual(await page.evaluate(()=>({locale:localStorage.getItem('nomi:locale:v1'),
      theme:document.documentElement.dataset.theme})),profile)
    const png = await page.screenshot({timeout:DEFAULT_TIMEOUT_MS})
    const file = 'shot-'+(report.shots.length+1)+'-'+name+'.png'
    fs.writeFileSync(path.join(out,file),png,{flag:'wx'})
    report.shots.push({file,sha256:createHash('sha256').update(png).digest('hex')})
  }
  try {
    step('launch')
    instance = await launchNomiApp({name:'provider-journey',world,isolate:true,syntheticCredentialStorage:true,
      viewportSize,observeWindow:wire,initialLocalStorage:{...initialPreferences(profile),__nomiE2E:'1'},
      mainRequire:[entry('scripts/walkthrough-network-guard.cjs'),path.join(import.meta.dirname,'isolate.cjs'),QUIET_WALK_MODULE],
      args:['--no-proxy-server','--disable-background-networking','--disable-component-update','--disable-sync',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],
      env:{...media,TEMP:mediaTemp,TMP:mediaTemp,TMPDIR:mediaTemp,
        NOMI_JOURNEY_SANDBOX:base,NOMI_JOURNEY_WORLD:world.rootDir,NOMI_E2E_PRODUCTION_FIXTURE:'0',
        NOMI_TEST_NETWORK_REDIRECTS:JSON.stringify(local.redirects),NOMI_TEST_NETWORK_GUARD:'1',NOMI_WALK_NET_LOG:log}})
    instance.app.on('window',wire)
    pid = await instance.app.evaluate(()=>process.pid)
    page = instance.win
    await guard()
    report.freshBuildVerified = true
    step('open-project')
    await shell.assertInLibrary(page)
    const card = page.locator('[data-project-card="true"][data-project-id="'+fixture.paper+'"]')
    try { await card.click() } catch(e) { if(!page.isClosed()) throw e }
    await expect.poll(async()=>{
      page = await requireLiveWin(instance.app)
      return instance.app.windows().filter(w=>!w.isClosed()).length===1 && await shell.isInProject(page)
    },{timeout:WINDOW_HANDOFF_TIMEOUT_MS}).toBe(true)
    await page.setViewportSize(viewportSize)
    report.observations = await walk({win:page,shell,guard,shot,step,local,ux})
    await guard()
    assert.equal(report.shots.length,8)
    step('shutdown')
  } finally {
    try {
      if(instance) await instance.shutdown()
    } finally {
      await local.close()
    }
  }
  const child = instance.app.process()
  assert(child.exitCode===0 && !child.signalCode)
  const audit = ledger()
  assert(audit.some(e=>e.kind==='will-quit' && e.quietViolations.length===0))
  assert(audit.some(e=>e.kind==='runs' && e.limit===200))
  for(const key of ['info','usage']) assert(audit.some(e=>e.kind===key))
  for(const key of ['trial','save']) assert.equal(audit.filter(e=>e.kind===key).length,1)
  local.verify(2)
  assert.equal(report.preview.started,report.preview.completed)
  assert(!fs.readdirSync(mediaTemp).some(n=>n.startsWith('nomi-canvas-preview-')))
  report.preview.cleaned = true
  report.closed = true
  report.networkClean = true
  world.cleanup()
  verifyCheckout()
  step('complete')
  report.result='passed'
}

try { await run() }
catch(e) {
  const safe = ['NETWORK_GUARD','ISOLATION_GUARD','RENDERER_CRASH','RENDERER_ERROR']
  report.code = safe.includes(e?.tag) ? e.tag : e?.name==='TimeoutError' ? 'TIMEOUT'
    : e?.code==='ERR_ASSERTION' || e?.matcherResult ? 'ASSERTION' : 'INCOMPLETE'
  process.exitCode=1
} finally { saveFile('report.json',report) }
