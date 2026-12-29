// One manual hosted check. Use the pinned walk's original URL and all of its assertions.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const head='5ab7fd251a0a11662fc2f6eeedec2833f9d451dc'
const env=process.env
assert(process.platform==='win32' && process.arch==='x64' && process.versions.node.split('.')[0]==='24')
assert(env.GITHUB_ACTIONS==='true' && env.CI==='true' && env.RUNNER_ENVIRONMENT==='github-hosted' && env.RUNNER_OS==='Windows')
assert(env.GITHUB_REPOSITORY==='aqm857886159/Nomi' && env.GITHUB_EVENT_NAME==='workflow_dispatch')
assert(env.GITHUB_REF==='refs/heads/test/windows-assistant-scenarios' && env.CHECKED_REF===head)
assert(process.argv.length===2 && !process.execArgv.length && !env.NODE_OPTIONS && !env.ELECTRON_RUN_AS_NODE)
const root=path.join(env.GITHUB_WORKSPACE,'source')
const repo=f=>path.join(root,f)
const local=f=>path.join(import.meta.dirname,f)
const same=(a,b)=>path.relative(a,b)===''
assert(same(process.cwd(),root) && same(fs.realpathSync.native(root),root))
assert(same(import.meta.dirname,path.join(env.GITHUB_WORKSPACE,'scripts/testing/synthetic-switch')))
const temp=fs.realpathSync.native(env.RUNNER_TEMP)
const out=path.join(temp,'synthetic-switch')
fs.mkdirSync(out)
const summary={result:'failed',stage:'source',source:head,verifier:env.GITHUB_SHA}
const step=value=>{summary.stage=value}
const digest=b=>createHash('sha256').update(b).digest('hex')
const json=f=>JSON.parse(fs.readFileSync(f,'utf8'))
const git=(...args)=>execFileSync('git',['-c','core.longpaths=true','--no-lazy-fetch','--no-optional-locks',...args],
  {cwd:root,windowsHide:true,encoding:'utf8'}).trim()
function verify(){
  assert.equal(git('rev-parse','HEAD'),head)
  assert.equal(git('-C','..','rev-parse','HEAD'),summary.verifier)
  git('-C','..','diff','--exit-code','HEAD','--','scripts/testing/synthetic-switch')
  assert.equal(git('status','--porcelain','--untracked-files=all'),'')
}
async function run(){
  verify()
  const dir=fs.mkdtempSync(path.join(temp,'switch-private-'))
  const at=n=>path.join(dir,n)
  const sub=n=>at(path.join('sandbox',n))
  fs.mkdirSync(sub(''))
  for(const name of ['tmp','home','local','appdata'])fs.mkdirSync(sub(name))
  for(const name of Object.keys(env)){
    if(!/^(SystemRoot|windir|ComSpec|PATH|PATHEXT|SystemDrive|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|OS|CI|RUNNER_ENVIRONMENT)$/i.test(name))delete env[name]
  }
  Object.assign(env,{HOME:sub('home'),USERPROFILE:sub('home'),HOMEDRIVE:dir.slice(0,2),HOMEPATH:sub('home').slice(2),
    APPDATA:sub('appdata'),LOCALAPPDATA:sub('local'),TEMP:sub('tmp'),TMP:sub('tmp'),TMPDIR:sub('tmp'),
    GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'core.longpaths',GIT_CONFIG_VALUE_0:'true',GIT_NO_LAZY_FETCH:'1',
    GIT_TERMINAL_PROMPT:'0',EVIDENCE_DIR:dir,ELECTRON_SKIP_BINARY_DOWNLOAD:'1',NOMI_BACKGROUND_MODE:'single',
    NOMI_INTAKE_ENDPOINT:'',NOMI_INTAKE_TOKEN:'',NOMI_DISABLE_AUTO_UPDATE:'1',NOMI_TEST_NETWORK_GUARD:'1'})
  assert(same(os.homedir(),sub('home')) && same(os.tmpdir(),sub('tmp')))
  step('build')
  const stamp=json(repo('dist/build-stamp.json'))
  assert(stamp.version===2 && /^[a-f0-9]{40}$/.test(stamp.tree))
  assert.deepEqual(stamp,json(repo('dist-electron/build-stamp.json')))
  summary.buildTree=stamp.tree
  assert.equal(fs.readFileSync(repo('node_modules/electron/path.txt'),'utf8').trim(),'electron.exe')
  assert(fs.statSync(repo('node_modules/electron/dist/electron.exe')).isFile())
  const product=createRequire(repo('package.json'))
  const [decoder,probe]=[product('ffmpeg-static'),product('@ffprobe-installer/ffprobe').path].map(file=>{
    const bin=fs.realpathSync.native(file)
    assert(fs.statSync(bin).isFile() && bin.startsWith(repo('node_modules')+path.sep))
    return bin
  })
  const media={NOMI_FFMPEG_PATH:decoder,NOMI_FFPROBE_PATH:probe,
    SWITCH_PROBE_SHA:digest(fs.readFileSync(probe)),SWITCH_DECODE_SHA:digest(fs.readFileSync(decoder))}
  assert.equal(media.SWITCH_DECODE_SHA,'04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00')
  assert.equal(digest(fs.readFileSync(repo('resources/onboarding-demo/shot-4.jpg'))),
    'a3881cc8291599e0504727a521b1c34940ecbaa64dbda2d777e4abedb330bb19')
  const walk=repo('tests/ux/project-switch-background-run.walk.mjs')
  let source=fs.readFileSync(walk,'utf8').replace(/\r\n/g,'\n')
  assert.equal(digest(source),'c8ab68466f3435b93f61ee3d56ab04f563ca9d0d5cfad635aa4cd38613ba1e5a')
  assert.equal(source.match(/\.screenshot\.e2eCapture\(\)/g)?.length,2)
  const {guardLoadedError,readNetLog}=await import(pathToFileURL(repo('tests/ux/_paidNetwork.mjs')).href)
  const net=at('network.jsonl')
  const events=()=>readNetLog(at('synthetic.jsonl'))
  let pid,ppid,port,launcher,armed
  function guard(){
    const log=readNetLog(net)
    assert(!guardLoadedError(log) && log.every(e=>e.pid===pid && e.kind==='guard-loaded' &&
      ['fetch','http','https','socket','chromium'].every(k=>e.layers.includes(k))),'network')
    const audit=readNetLog(at('boundary.jsonl'))
    const denied=audit.find(e=>e.kind==='denied')
    if(denied)summary.denied=['probe','decode','spawn','media-pending','media-exit','window-focus','non-fixture socket',
      'permission','webview','external-navigation','window-open','login'].includes(denied.operation)?denied.operation:'other'
    assert(audit[0]?.kind==='ready' && audit[0].ppid===ppid && audit.every(e=>e.pid===pid && (
      ['ready','decode','decode-finished','probe','probe-finished'].includes(e.kind) ||
      (e.kind==='will-quit' && !e.quietViolations.length) ||
      (e.kind==='fixture-socket' && e.port===String(port)))),'boundary')
    return audit
  }
  const proof={
    step,
    preloads:[repo('scripts/walkthrough-network-guard.cjs'),repo('tests/ux/_quietWalk.cjs'),
      local('boundary.cjs'),local('synthetic.cjs')],
    env(world,assignedPort){
      assert(same(path.dirname(fs.realpathSync.native(world)),sub('tmp')))
      assert(Number.isInteger(assignedPort) && assignedPort>0)
      port=assignedPort
      const tmp=path.join(world,'electron-tmp')
      fs.mkdirSync(tmp)
      return {...media,SWITCH_WORLD:world,SWITCH_PORT:String(port),SWITCH_SOURCE:root,SWITCH_PRIVATE:dir,
        TEMP:tmp,TMP:tmp,TMPDIR:tmp,NOMI_WALK_NET_LOG:net,NOMI_MCP_HTTP_PORT:'0',NOMI_E2E_PRODUCTION_FIXTURE:'0'}
    },
    async arm(app){
      step('isolation')
      launcher=app.process()
      const state=await app.evaluate(({app,BrowserWindow})=>({
        pid:process.pid,ppid:process.ppid,type:process.type,root:app.getAppPath(),log:process.env.NOMI_WALK_NET_LOG,
        windows:BrowserWindow.getAllWindows().map(w=>[w.isFocused(),w.getOpacity(),w.isFocusable()])
      }))
      pid=state.pid
      ppid=state.ppid
      assert([pid,ppid,launcher.pid].every(n=>Number.isSafeInteger(n)&&n>0))
      assert((pid===launcher.pid || ppid===launcher.pid) && launcher.exitCode===null && !launcher.signalCode)
      assert(state.type==='browser' && same(state.root,root) && same(state.log,net))
      assert.deepEqual(state.windows,[[false,0,false]])
      guard()
      const [sealed]=events()
      assert(sealed.kind==='sealed' && sealed.beforeReady && sealed.pid===pid && sealed.port===String(port))
      armed=await app.evaluate(({desktopCapturer})=>globalThis.__switchCapture(desktopCapturer,'arm'))
      assert(armed.pid===pid && armed.calls===0 && armed.pixelSha256===sealed.pixelSha256)
      step('background')
    },
    async preview(crop){
      guard()
      const result=await crop.locator('img').evaluate(async img=>{
        if(!img.src.startsWith('blob:'))throw Error('expected a memory preview')
        await img.decode()
        const width=img.naturalWidth,height=img.naturalHeight
        if(width!==640 || height!==360)throw Error('unexpected dimensions')
        const ctx=new OffscreenCanvas(width,height).getContext('2d')
        ctx.drawImage(img,0,0)
        const hash=await crypto.subtle.digest('SHA-256',ctx.getImageData(0,0,width,height).data)
        return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
      })
      assert.equal(result,armed.pixelSha256)
      summary.previewSha256=result
      step('escape')
    },
    held:app=>app.evaluate(({desktopCapturer})=>globalThis.__switchCapture(desktopCapturer,'held')),
    async release(app){
      guard()
      const released=await app.evaluate(({desktopCapturer})=>globalThis.__switchCapture(desktopCapturer,'release'))
      assert(released.pid===pid && released.calls===2)
      step('late-result')
    },
    async end(app){
      const stopped=await app.evaluate(({desktopCapturer})=>globalThis.__switchCapture(desktopCapturer,'end'))
      assert(stopped.pid===pid && stopped.calls===2 && !stopped.denied)
      step('shutdown')
    },
  }
  // In-memory insertions only. The original URL preserves all fixture paths and ownership checks.
  function before(anchor,text){
    assert.equal(source.split(anchor).length,2,anchor)
    source=source.replace(anchor,()=>text+anchor)
  }
  before('const { app, win } = await launchNomiApp({','const switchProof=globalThis.__switchProof\n')
  before('  userDataDir, settingsDir, projectsDir,',
    "  tempRoot, isolate:true, syntheticCredentialStorage:true, mainRequire:switchProof.preloads,\n  args:['--no-proxy-server','--disable-background-networking','--disable-component-update','--disable-sync',\n    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],\n")
  before('NOMI_RENDERER_URL:','...switchProof.env(tempRoot,port), ')
  before('  const projectA = await newBlankProject(win)','  await switchProof.arm(app)\n')
  before('    await win.evaluate(() => window.nomiDesktop.screenshot.e2eCapture())',"    switchProof.step('preview')\n")
  before("    checkCaptureMedia('确认前只预览')",'    await switchProof.preview(crop)\n')
  before('    const inFlightCapture =',"    switchProof.step('second-source')\n")
  before('    await leaveToLibrary(win)\n    await openFromLibrary(win, projectB)\n    report.screenshotRaceCaptureResult',
    "    await expect.poll(()=>switchProof.held(app),{timeout:stationTimeout({operations:2})}).toBe(true)\n    switchProof.step('switch-to-b')\n")
  before('    report.screenshotRaceCaptureResult = await inFlightCapture',
    "    await switchProof.release(app)\n")
  before("  report.result = 'passed'",'  await switchProof.end(app)\n')
  Object.defineProperty(globalThis,'__switchProof',{value:Object.freeze(proof)})
  const url=pathToFileURL(walk).href
  let requested=false,intercepted=false
  const registration=registerHooks({
    resolve(specifier,ctx,next){
      if(specifier==='synthetic:project-switch'){
        assert(!requested)
        requested=true
        return {url,format:'module',shortCircuit:true}
      }
      if(ctx.parentURL===url)assert(intercepted)
      return next(specifier,ctx)
    },
    load(id,ctx,next){
      if(id!==url)return next(id,ctx)
      assert(requested && !intercepted)
      intercepted=true
      return {source,format:'module',shortCircuit:true}
    }
  })
  step('launch')
  try{await import('synthetic:project-switch')}
  finally{registration.deregister()}
  step('receipts')
  assert(intercepted)
  const audit=guard()
  const count=kind=>audit.filter(e=>e.kind===kind).length
  assert(count('will-quit')===1 && count('decode')===1 && count('decode-finished')===1)
  assert(count('probe')>=2 && count('probe')===count('probe-finished'))
  assert(count('fixture-socket')>=1)
  assert(launcher.exitCode===0 && !launcher.signalCode)
  const captured=events()
  assert.deepEqual(captured.map(e=>e.kind),['sealed','arm','issued','held','release','issued','end'])
  assert(captured.every(e=>e.pid===pid && !e.denied && e.pixelSha256===summary.previewSha256))
  assert.equal(captured[2].pngSha256,captured[5].pngSha256)
  const walkReport=json(at('report.json'))
  assert(walkReport.mode==='single' && walkReport.result==='passed' && walkReport.provider==='loopback-http')
  assert(walkReport.paidCalls===0 && walkReport.expectedRequests===1 && walkReport.wireCalls.length===1)
  assert(walkReport.wireCalls[0].model==='switch-image' && walkReport.wireCalls[0].route==='/v1/images/generations')
  assert(walkReport.screenshotHotkey==='passed' && walkReport.screenshotRaceCaptureResult==='ok')
  assert.deepEqual(walkReport.screenshotRaceNewFilesInA,[])
  assert.equal(walkReport.bCanvasSha256After,walkReport.bCanvasSha256Before)
  verify()
  Object.assign(summary,{stage:'complete',result:'passed',sourceCalls:2,releaseAfterSwitch:true,
    requests:walkReport.wireCalls.length,paidCalls:walkReport.paidCalls,probes:count('probe'),checks:walkReport.checks.length,
    unchangedB:walkReport.bCanvasSha256After,captureReply:walkReport.screenshotRaceCaptureResult,
    rawReportSha256:digest(fs.readFileSync(at('report.json'))),closed:true,networkClean:true})
}
try{await run()}
catch(error){
  summary.code=error?.name==='TimeoutError'?'TIMEOUT':error?.code==='ERR_ASSERTION'||error?.matcherResult?'ASSERTION':'INCOMPLETE'
  process.exitCode=1
}finally{
  fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(summary,null,2)+'\n',{flag:'wx'})
}
