import process from 'node:process'
import console from 'node:console'
import { Buffer } from 'node:buffer'
import { URL } from 'node:url'
// Browser globals are evaluated inside the active Playwright page.
/* global document, getSelection, performance, window */
// Run only against two already authenticated binaries on a disposable hosted runner.
// The caller owns installer provenance and registration. This test never installs either app.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import { once } from 'node:events'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const { values: args } = parseArgs({
  options: Object.fromEntries(['repo','app','legacy','out','stamp'].map(k=>[k,{type:'string'}])),
})
const env = process.env
assert(process.platform === 'win32' && process.arch === 'x64' && process.versions.node.startsWith('24.'))
assert(env.GITHUB_ACTIONS === 'true' && env.CI === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted')
assert(env.RUNNER_OS === 'Windows' && env.GITHUB_EVENT_NAME === 'workflow_dispatch')
assert.match(args.stamp ?? '', /^[a-f0-9]{40}$/)
for (const key of ['NODE_OPTIONS','ELECTRON_RUN_AS_NODE','ELECTRON_OVERRIDE_DIST_PATH','NOMI_SPEND_OK','NOMI_WALK_ALLOW_ORIGINS',
  'NOMI_WALK_FOREGROUND_OK','NOMI_TEST_NETWORK_FIXTURE_ORIGINS','NOMI_TEST_NETWORK_REDIRECTS']) assert(!env[key],key)

function local(file) {
  assert(/^[A-Za-z]:[\\/]/.test(file ?? '') && !file.slice(2).includes(':'))
  assert(!file.split(/[\\/]/).includes('..'))
  const expected=path.resolve(file)
  assert.equal(fs.realpathSync.native(expected).toLowerCase(),expected.toLowerCase(),'linked path')
  return fs.realpathSync.native(expected)
}
function inside(root,file) {
  const rel=path.relative(root,file)
  assert(rel && !path.isAbsolute(rel) && !rel.split(path.sep).includes('..'),'outside isolated root')
  return file
}
const repo=local(args.repo)
const runner=local(env.RUNNER_TEMP)
const here=path.dirname(fileURLToPath(import.meta.url))
assert.equal(local(path.resolve(here,'../..')),repo)
const app=local(args.app),legacy=local(args.legacy)
assert.equal(path.basename(app),'Nomi.exe')
assert.equal(path.basename(legacy),'Nomi.exe')
assert.notEqual(app.toLowerCase(),legacy.toLowerCase())
const stage=inside(runner,path.dirname(path.dirname(app)))
assert.equal(app,path.join(stage,'installed','Nomi.exe'))
assert.equal(legacy,path.join(stage,'legacy','Nomi.exe'))
const uninstaller=local(path.join(path.dirname(app),'Uninstall Nomi.exe'))
assert(fs.statSync(uninstaller).isFile())
assert(path.isAbsolute(args.out) && !args.out.split(/[\\/]/).includes('..'))
assert(/^[\w.-]+$/.test(path.basename(args.out)) && !/[. ]$/.test(args.out))
const dir=inside(runner,path.join(local(path.dirname(args.out)),path.basename(args.out)))
for(const root of [repo,stage]) {
  const rel=path.relative(root,dir)
  assert(path.isAbsolute(rel) || rel.split(path.sep)[0]==='..','evidence inside source or binary')
}
fs.mkdirSync(dir)
assert.equal(local(dir),dir)
const evidence=name=>inside(dir,path.join(dir,name))
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'))
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex')
function digest(file) {
  const hash=crypto.createHash('sha256'),buf=Buffer.allocUnsafe(1024*1024)
  const fd=fs.openSync(file,'r')
  try {
    for(let n;(n=fs.readSync(fd,buf))>0;) hash.update(buf.subarray(0,n))
    return hash.digest('hex')
  } finally { fs.closeSync(fd) }
}
const stamp={version:2,tree:args.stamp}
const require=createRequire(import.meta.url)
// Electron's index.js can install a missing binary, even when passed an installed app.
// The outer identity check owns version probing. Resolve without executing that entry.
const launcher=createRequire(path.join(repo,'tests/ux/_launchApp.mjs'))
const modules=local(path.join(repo,'node_modules'))
const runtime=inside(modules,path.dirname(launcher.resolve('electron')))
assert.equal(fs.readFileSync(local(path.join(runtime,'path.txt')),'utf8'),'electron.exe')
assert(fs.lstatSync(local(path.join(runtime,'dist','electron.exe'))).isFile())
const {extractFile}=require('@electron/asar')
function binary(file,version) {
  const asar=local(path.join(path.dirname(file),'resources/app.asar'))
  const content=name=>JSON.parse(extractFile(asar,path.normalize(name)).toString('utf8'))
  const pkg=content('package.json')
  assert.equal(pkg.name,'nomi')
  assert.equal(pkg.version,version)
  if (file===app) for (const key of ['dist','dist-electron']) assert.deepEqual(content(key+'/build-stamp.json'),stamp)
  const ids={exe:digest(file),asar:digest(asar)}
  if (file===legacy) assert.deepEqual(ids,{
    exe:'9a17d1097ea7e68e599341a0b2fbb66575d71ba9b64b8d42cb813098b4154404',
    asar:'1ae5a3747cc48ae44188e9fff26a2c97e707ca2679b4b97bbc2d96631aa025ed',
  })
  return ids
}
const binaries=()=>({legacy:binary(legacy,'0.25.1'),candidate:binary(app,'0.25.2')})
// verify-rc-install.ps1 writes this only after matching the actual installation to the candidate.
const proof=read(local(path.join(stage,'receipt.json')))
assert.equal(proof.installationExitCode,0)
assert.equal(proof.registryHive,'HKCU')
assert.equal(proof.appVersion,'0.25.2')
assert.equal(proof.displayVersion,proof.appVersion)
assert.equal(proof.removesOnlyOwnFiles,proof.appVersion)
assert.equal(proof.legacyVersion,'0.25.1')
assert.equal(local(proof.location),path.dirname(app))
assert.equal(local(proof.app),app)
assert.equal(local(proof.legacy),legacy)
assert.equal(digest(uninstaller),proof.uninstallerSha256)
assert.match(proof.installerSha256,/^[a-f0-9]{64}$/)
const verified=binaries()
assert.deepEqual(verified,{
  candidate:{exe:proof.appExeSha256,asar:proof.appAsarSha256},
  legacy:{exe:proof.legacyExeSha256,asar:proof.legacyAsarSha256},
})
const receipt={stamp,installerSha256:proof.installerSha256,binaries:verified,stage:'setup',windows:[],saves:[],visualReview:'pending',machineChecksPassed:false}

// Profiles and the raw guard journal stay outside the evidence tree. Do not inherit service credentials.
const scratch=inside(runner,path.join(runner,'upgrade-'+crypto.randomUUID()))
fs.mkdirSync(scratch)
assert.equal(local(scratch),scratch)
const temp=path.join(scratch,'tmp')
for(const key of Object.keys(env)) {
  if(!/^(SystemRoot|windir|ComSpec|PATH|PATHEXT|SystemDrive|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|OS|CI|RUNNER_ENVIRONMENT)$/i.test(key)) delete env[key]
}
for(const name of ['tmp','home','settings','local','feel']) fs.mkdirSync(path.join(scratch,name))
Object.assign(env,{
  PATH:[path.dirname(process.execPath),path.join(env.SystemRoot,'System32'),env.SystemRoot].join(';'),
  TSX_DISABLE_CACHE:'1',TEMP:temp,TMP:temp,TMPDIR:temp,HOME:path.join(scratch,'home'),USERPROFILE:path.join(scratch,'home'),
  HOMEDRIVE:scratch.slice(0,2),HOMEPATH:path.join(scratch,'home').slice(2),
  LOCALAPPDATA:path.join(scratch,'local'),APPDATA:path.join(scratch,'settings'),
  EVIDENCE_DIR:path.join(scratch,'feel'),NOMI_DISABLE_AUTO_UPDATE:'1',NOMI_MCP_HTTP_PORT:'0',
  NOMI_TEST_NETWORK_GUARD:'1',NOMI_WALK_ALLOW_ORIGINS:'',NOMI_WALK_FOREGROUND_OK:'',
})
assert.equal(os.tmpdir(),temp)
const { launchNomiApp }=await import('../ux/_launchApp.mjs')
const { buildWorld }=await import('../ux/_world.mjs')
const { expect,clickOrFail,screenshotSettled,expectAbsent,proveProbe }=await import('../ux/_assert.mjs')
const { panCanvasUntilInside }=await import('../ux/_canvasHit.mjs')
const { uiText }=await import('../ux/full-walk/invariants.mjs')
const { stationTimeout }=await import('../ux/_station-budget.mjs')
const { requireLiveWin }=await import('../ux/_liveWindow.mjs')
const { initialPreferences }=await import('../ux/uiDriverOptions.mjs')
const { buildPng }=await import('../ux/_mcpL2Fixture.mjs')
const shell=await import('../ux/_shell.mjs')
const timeout=stationTimeout({operations:2})
const snap=async(win,name)=>screenshotSettled(win,{path:evidence(name+'.png')})
const observer=path.join(here,'installed-upgrade-observer.cjs')
const fixture=name=>path.join(repo,'tests/fixtures/old-user-data/projects',name)
const first=timeline=>timeline.tracks.find(track=>track.id==='videoTrack').clips[0]
const words=node=>[node?.text ?? '',...(node?.content ?? []).map(words)].join('')
const {require:load}=require('tsx/cjs/api')
const fromSource=file=>load(path.join(repo,file),import.meta.url)
const {loadTimeline,saveTimeline}=fromSource('src/workbench/timeline/kernel/timelineSavedForm.ts')
const {editTimeline}=fromSource('src/workbench/timeline/kernel/timelineKernel.ts')
const {saveWorkspaceProject}=fromSource('electron/workspace/workspaceRepository.ts')
const originalCaption='第一句字幕',editedCaption='周日的列车'
const jsonl=name=>fs.readFileSync(inside(scratch,path.join(scratch,name)),'utf8').trim().split(/\r?\n/).map(s=>JSON.parse(s))
let world,folder,projectId,nodeId,baseline,seed,current,uuid,expectedHashes,chatFile,chatHash,turns,history,captionId,assetDigests,expectedText
function checkGuard(label) {
  const rows = jsonl(label + '-network.jsonl')
  const loaded = rows.find(row => row.kind === 'guard-loaded' && row.processType === 'browser')
  for (const layer of ['fetch', 'http', 'https', 'socket', 'chromium']) assert(loaded?.layers?.includes(layer), 'missing ' + layer)
  assert(!rows.some(row => row.kind === 'guard-error' || row.kind.startsWith('allowed-') || row.kind==='redirected'), 'network guard incomplete')
  return { layers:loaded.layers, blockedAttempts:rows.filter(row => row.kind === 'blocked').length }
}
const checkFolder = root => {
  assert.equal(path.dirname(root), world.projectsDir)
  assert.equal(fs.realpathSync(root), root)
  assert(!fs.lstatSync(root).isSymbolicLink())
  return root
}
function checkedFile(file) {
  inside(folder, file)
  assert.equal(fs.realpathSync(file), file)
  assert(fs.lstatSync(file).isFile())
  return file
}
const manifest = () => checkedFile(path.join(checkFolder(folder),'.nomi','project.json'))
const disk=()=>{const record=read(manifest());assert.equal(record.id,projectId);if(uuid)assert.equal(record.immutableProjectUuid,uuid);return record}
const cardOf = record => {
  assert.equal(record.id, projectId)
  const matches = record.payload.generationCanvas.nodes.filter(item => item.id === nodeId)
  assert.equal(matches.length, 1)
  return matches[0]
}
function assetHash(url) {
  const target = new URL(url)
  assert.equal(target.protocol, 'nomi-local:')
  assert.equal(target.hostname, 'asset')
  const [id, ...parts] = target.pathname.slice(1).split('/').map(decodeURIComponent)
  assert.equal(id, projectId)
  assert.equal(parts[0], 'assets')
  assert(parts.every(p => p && !/[\\/:]/.test(p) && p !== '.' && p !== '..'))
  return digest(checkedFile(path.join(folder, ...parts)))
}
function checkVersions(doc) {
  const node = cardOf(doc)
  // nodeResultLifecycle.appendNodeResultVersion prepends new versions. Keep this raw
  // invariant separate from the earlier hand-shaped regression fixture's array order.
  assert.deepEqual(node.history?.map(v => v.versionNo), [2, 1], 'raw newest first')
  const versions = [...node.history].reverse().map(v => ({ id:v.id, no:v.versionNo, url:v.url, hash:assetHash(v.url) }))
  assert.deepEqual(versions.map(v => v.hash), expectedHashes, 'both PNG contents and order')
  assert(versions.every(v => v.id) && versions[0].id !== versions[1].id)
  const success = node.runs.filter(row => row.status === 'success' && row.attempt?.editedFrom)
  assert.equal(success.length, 1)
  assert.equal(success[0].attempt.editedFrom, versions[0].id)
  assert([success[0].resultId, ...(success[0].resultIds ?? [])].includes(versions[1].id))
  const snapshot = { versions, current:node.result.id, url:node.result.url,
    from:success[0].attempt.editedFrom, run:success[0].id, task:success[0].taskId }
  assert.equal(snapshot.current, versions[1].id)
  assert.equal(snapshot.url, versions[1].url)
  if (baseline) assert.deepEqual(snapshot, baseline)
  return snapshot
}
async function readBridge(win) {
  return win.evaluate(id => window.nomiDesktop.projects.readAsync(id), projectId)
}
const nodeCard = win => win.locator('.react-flow__node[data-id="' + nodeId + '"]').first()
const strip = (win, kind) => win.locator('[data-region-strip="' + kind + '"]:visible').first()
const action = (win, id) => clickOrFail(win.locator('[data-toolbar-action="' + id + '"]:visible').first(), id)
async function activateRegion(win, target) {
  await clickOrFail(win.locator('[data-toolbar-action-menu="refine"]:visible').first(), '改图')
  await action(win, 'region-edit')
  await expect(strip(win, target)).toBeVisible({ timeout })
}

function setupStory(s) {
  world=s.world; folder=s.rootPath; projectId=s.projectId
  expectedText=s.initial
  const src=fixture('v0.24.1-multiturn-session')
  const m=read(path.join(src,'manifest.json'))
  const input=inside(src,path.join(src,m.session))
  assert.equal(fs.realpathSync(input),input)
  chatFile=inside(folder,path.resolve(folder,path.relative(path.join(src,'project'),input)))
  fs.mkdirSync(path.dirname(chatFile),{recursive:true})
  fs.copyFileSync(input,chatFile,fs.constants.COPYFILE_EXCL)
  chatHash=digest(input)
  turns=fs.readFileSync(input,'utf8').trim().split(/\r?\n/).flatMap(line=>[JSON.parse(line)].flat()).map(x=>x.message)
    .filter(m=>['nomi.input','assistant'].includes(m?.role)).map(m=>({role:m.role==='nomi.input'?'user':'assistant',
      text:typeof m.content==='string'?m.content:m.content.map(t=>t.text).join('')}))
  assert.deepEqual(turns.map(t=>t.role),Array(4).fill(['user','assistant']).flat())
  receipt.session={id:m.sessionId,sha256:chatHash,turns:4}
  captionId=disk().payload.timeline.textClips[0].id
  assetDigests=assetFiles()
  receipt.assets=assetDigests
}
function assetFiles(){
  return ['fixture-video.mp4','test-upload.png','real-narration.mp3'].map(name=>digest(checkedFile(path.join(folder,'assets/generated',name))))
}
// Keep the app's real image_edit mapping selectable without any API credentials.
// Any HTTP traffic to this local fixture is a failure, even during shutdown.
async function refusalSink() {
  let hits = 0
  const server = createServer((req, res) => {
    hits++
    req.resume()
    res.writeHead(403, { connection: 'close' })
    res.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { address, port } = server.address()
  assert.equal(address, '127.0.0.1')
  return {
    origin: 'http://127.0.0.1:' + port,
    hits: () => hits,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  }
}

let sink
function areaCatalog(){
  const {APIMART_IMAGE_MODELS}=require('tsx/cjs/api').require(path.join(repo,'electron/catalog/apimartImages.ts'),import.meta.url)
  const vendorKey='ux-local', modelKey='gpt-image-2.6-flare'
  const model=APIMART_IMAGE_MODELS.find(m=>m.modelKey===modelKey)
  const edit=model?.mappings.find(m=>m.taskKind==='image_edit')
  assert(model && edit?.create.method==='POST' && edit.create.path==='/v1/images/generations')
  assert(edit.create.body.markup_url && edit.create.body.image_urls)
  assert.match(sink.origin,/^http:\/\/127\.0\.0\.1:\d+$/)
  receipt.catalog={vendorKey,modelKey,task:edit.taskKind,credential:false,providerVerified:false}
  return {
    vendors:[{key:vendorKey,name:'Local fixture',authType:'none',providerKind:'openai-compatible',enabled:true,baseUrlHint:sink.origin}],
    models:[{vendorKey,modelKey,labelZh:model.labelZh,kind:'image',enabled:true,meta:{archetypeId:model.archetypeId}}],
    mappings:[{...edit,id:'ux-area-edit',vendorKey,modelKey,enabled:true,create:{...edit.create,headers:{'Content-Type':'application/json'}}}],
  }
}

// The archived legacy case reuses the same URL for both versions. Seed only its completed pair,
// with separate synthetic pixels and paths, before any application opens the workspace.
function makeArea(projectId){
  const {payload}=read(path.join(fixture('v0.25.1-area-edit-resaved'),'project/.nomi/project.json'))
  const image=payload.generationCanvas.nodes.find(n=>n.kind==='image')
  nodeId=image.id
  const {PNG}=require("pngjs")
  const original = buildPng(480, 832, [55, 110, 160, 255])
  const painted = PNG.sync.read(original)
  for (let y = 300; y < 450; y++) for (let x = 130; x < 326; x++) {
    painted.data.set([228, 83, 52, 255], (y * painted.width + x) * 4)
  }
  const pictures = [original, PNG.sync.write(painted)]
  expectedHashes=pictures.map(sha)
  receipt.fixtureHashes=expectedHashes
  assert.notEqual(...expectedHashes)
  const files=['before.png','after.png']
  const versions=[...image.history].sort((a,b)=>b.versionNo-a.versionNo).map(({id,type,versionNo,taskId,createdAt})=>({
    id,type,versionNo,taskId,createdAt,url:'nomi-local://asset/'+projectId+'/assets/generated/'+files[versionNo-1]}))
  const success=image.runs.filter(r=>r.status==='success').map(({id,taskId,taskKind,status,startedAt,updatedAt,completedAt,attempt,resultId})=>
    ({id,taskId,taskKind,status,startedAt,updatedAt,completedAt,attempt,resultId,projectId}))
  assert.equal(success.length,2)
  const card={...image,status:'success',references:[],history:versions,result:versions[0],runs:success,position:{x:120,y:100}}
  return {card,files,pictures}
}
async function seedData() {
  const src=path.join(fixture('v0.25.1-timeline'),'project')
  const orig=read(path.join(src,'.nomi/project.json'))
  const { id: projectId, payload } = orig
  const initial = '第一镜，列车驶进站台。'
  const { timeline, unread } = loadTimeline(payload.timeline)
  const clipId = first(timeline).id
  const frame = (fit, scale, offsetX, offsetY) => ({ kind: 'clip-framing', clipId, framing: { fit, scale, offsetX, offsetY } })
  const select = aspectRatio => ({ kind: 'aspect', aspectRatio, authority: 'explicit' })
  const edited = editTimeline(timeline, [
    frame('contain', 1.2, 0.08, 0.02),
    select('9:16'), frame('cover', 1.7, -0.18, 0.13),
    select('1:1'), frame('contain', 1.35, 0.1, -0.1),
  ])
  assert(edited.ok, JSON.stringify(edited.diagnostics))
  const savedTimeline = JSON.parse(JSON.stringify(saveTimeline(edited.timeline, unread)))
  assert.deepEqual(payload.generationCanvas.nodes,[])
  const area=makeArea(projectId)
  payload.generationCanvas.nodes.push(area.card)
  const world = buildWorld({ rootDir:path.join(temp,'p'), builtinSeeds:true, catalog:areaCatalog(), projects: [{ id: projectId, name: '雨站三种画幅', payload }] })
  try {
    assert.equal(local(world.rootDir),inside(temp,world.rootDir))
    const rootPath = world.projects[0].lastKnownRootPath
    assert.equal(local(rootPath),rootPath)
    assert.equal(world.projects[0].id, projectId)
    assert.equal(path.dirname(rootPath), world.projectsDir)
    const assets = path.join(rootPath, 'assets/generated')
    fs.mkdirSync(assets, { recursive: true })
    for (const name of ['fixture-video.mp4','test-upload.png','real-narration.mp3']) {
      fs.copyFileSync(path.join(src,'assets/generated',name),path.join(assets,name),fs.constants.COPYFILE_EXCL)
    }
    assert.equal(local(assets),assets)
    area.files.forEach((file,i)=>fs.writeFileSync(path.join(assets,file),area.pictures[i],{flag:'wx'}))
    const doc = payload.workbenchDocuments[0]
    doc.contentJson = { type:'doc',content:[{ type:'paragraph',content:[{ type:'text',text:initial }] }] }
    const deps = { settingsRoot:world.settingsDir, defaultProjectsRoot:world.projectsDir }
    await saveWorkspaceProject(projectId, { payload:{ ...payload, timeline:savedTimeline } }, deps)
    const file = path.join(rootPath,'.nomi','project.json')
    const raw = read(file)
    assert.equal(raw.id,projectId)
    assert(raw.timelineAspectsV1 && raw.immutableProjectUuid)
    assert.deepEqual(raw.payload.timeline.otherAspects,['9:16','1:1'])
    return {world,projectId,rootPath,initial,clipId,aspect:savedTimeline.aspect,expected:first(savedTimeline).framingIn}
  } catch(error) { world.cleanup(); throw error }
}

// A real upgrade sets one pending card. The old client keeps the highest seen version.
async function acknowledgeUpgrade(win,label,result){
  if(label!=='edit' && label!=='return')return
  const pending=()=>win.evaluate(async()=> (await window.nomiDesktop.update.snapshot()).memory.updatedCard)
  const update=await pending()
  if(label==='edit'){
    assert.equal(update?.fromVersion,'0.25.1')
    assert.equal(update.toVersion,'0.25.2')
    const dialog=win.getByTestId('whats-new-dialog')
    await expect(dialog).toBeVisible({timeout})
    await expect(dialog).toContainText(update.toVersion,{timeout})
    const shown=await proveProbe(dialog,'升级说明已出现')
    await snap(win,result.label==='edit' ? 'updated-to-0252' : 'chat-updated-to-0252')
    const start=dialog.getByRole('button',{name:uiText('zh-CN','updateReminder.showcase.start'),exact:true})
    await clickOrFail(start,'关闭新版本亮点')
    await expectAbsent(dialog,{provenBy:shown,message:'升级说明已关闭'})
    await expect.poll(pending,{timeout}).toBeNull()
    result.updateAcknowledged=update.toVersion
  }else assert.equal(update,null,'unexpected update reminder')
}
async function openCard(app,win,label,result){
  const card=win.locator('[data-project-card="true"][data-project-id="'+projectId+'"][role="button"]')
  const route=page=>page.url().includes('projectId='+projectId)
  if(!route(win)){
    await expect.poll(async()=>route(win)||await card.isVisible(),{timeout}).toBe(true)
  }
  await acknowledgeUpgrade(win,label,result)
  if(!route(win)){
    await expect(win.locator('[data-project-card="true"][role="button"]')).toHaveCount(1)
    try{await card.click()}catch(error){if(!win.isClosed())throw error}
  }
  await expect.poll(async()=>{
    current=await requireLiveWin(app)
    return !current.isClosed() && route(current) && await shell.isInProject(current)
  },{timeout}).toBe(true)
  assert.equal((await readBridge(current)).id,projectId)
}
// The launch helper can reject before it returns a session. Only copy bounded
// categories from this leg's two private journals, never the error text or URLs.
function seen(file, key, allowed) {
  try {
    const rows = jsonl(file)
    return [...new Set(rows.map(row => row?.[key]).filter(value => allowed.includes(value)))]
  } catch (error) {
    return error?.code === 'ENOENT' ? 'absent' : 'unreadable'
  }
}
function failureKind(error) {
  const message = String(error?.message ?? '')
  if (error?.code === 'ERR_ASSERTION') return 'assertion'
  if (message.includes('require before main failed')) return 'preload'
  if (message.includes('main entry never paused')) return 'main-entry'
  if (message.includes('inspector socket failed') || message.includes('never came up')) return 'inspector'
  if (message.includes('Process failed to launch!')) return 'launch-handshake-failed'
  if (error?.name === 'TimeoutError' || /Timeout .*exceeded/.test(message)) return 'timeout'
  if (/Target.*closed|Execution context was destroyed/.test(message)) return 'target-lost'
  if (message.includes('electron.launch')) return 'electron-launch'
  if (['ENOENT','EACCES','EPERM','EBUSY','EADDRINUSE','ECONNREFUSED'].includes(error?.code)) return error.code
  return 'other'
}
async function run(label, fn, leg=label) {
  receipt.stage = label
  const old = leg === 'old' || leg === 'origin'
  const prior=digest(manifest())
  const executablePath=old ? legacy : app
  const events = label + '-events.jsonl'
  const result = {label,cleanExit:false}
  const windows = leg===label ? receipt.windows : receipt.chatUpgrade.windows
  windows.push(result)
  receipt.position='launch'
  const session = await launchNomiApp({
    name:'installed-roundtrip-'+label, executablePath, world, isolate:true, syntheticCredentialStorage:true,
    waitForWindow:false,
    initialLocalStorage:initialPreferences({locale:'zh-CN',theme:'light'}),
    mainRequire:[path.join(repo,'scripts/walkthrough-network-guard.cjs'), observer],
    args:['--no-proxy-server','--disable-background-networking','--mute-audio',
      '--disable-sync','--disable-component-update','--disable-quic',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],
    env:{ NO_PROXY:'127.0.0.1,localhost', NOMI_LAB_TRUSTED_PRIVATE_ORIGINS:'',
      NOMI_INTAKE_ENDPOINT:'', NOMI_INTAKE_TOKEN:'', NOMI_DISABLE_AUTO_UPDATE:'1', NOMI_MCP_HTTP_PORT:'0', NOMI_WALK_ALLOW_ORIGINS:'', NOMI_E2E_PRODUCTION_FIXTURE:'0',
      NOMI_TEST_NETWORK_GUARD:'1', NOMI_TEST_NETWORK_FIXTURE_ORIGINS:'', NOMI_WALK_NET_LOG:path.join(scratch,label + '-network.jsonl'),
      NOMI_NATIVE_EVENTS:path.join(scratch,events) },
  })
  receipt.position='process-handle'
  const child = session.app.process()
  current = session.win
  try {
    receipt.position='first-window'
    current = await session.app.firstWindow({timeout})
    receipt.position='dom-ready'
    await current.waitForLoadState("domcontentloaded")
    receipt.position='main-state'
    const state = await session.app.evaluate(({ app }) => ({
      pid:process.pid, parent:process.ppid, exe:process.execPath, version:app.getVersion(),
      appPath:app.getAppPath(),packaged:app.isPackaged, user:app.getPath('userData'), quiet:!!globalThis.__nomiQuietWalk,
    }))
    receipt.position='binary-and-profile'
    assert.equal(state.packaged,true)
    assert(state.quiet && (state.pid === child.pid || (state.parent === child.pid && /cmd[.]exe$/i.test(child.spawnfile))))
    assert.equal(state.version, old ? '0.25.1' : '0.25.2')
    assert.equal(fs.realpathSync(state.exe).toLowerCase(), executablePath.toLowerCase())
    assert.equal(fs.realpathSync(state.user), world.userDataDir)
    const expectedRoot=path.join(path.dirname(executablePath),'resources/app.asar')
    assert.equal(fs.realpathSync(state.appPath).toLowerCase(),expectedRoot.toLowerCase())
    result.packaged=state.packaged
    result.pathAndProfileMatched=true
    result.pid = state.pid
    result.version = state.version
    receipt.position='network-guard'
    checkGuard(label)
    receipt.position='file-url'
    await current.waitForURL(/^file:/, { timeout })
    receipt.position='open-project'
    await openCard(session.app,current,leg,result)
    assert.equal(digest(manifest()),prior,'opening rewrote the manifest')
    result.readOnlyHash=prior
    await fn(current, world)
  } catch (error) {
    result.firstError = { at: receipt.position, kind: failureKind(error) }
    if (leg!==label) result.firstError.mainCodes=['agent_lane_conversation_private_access','agent_lane_workspace_stale','EACCES','EPERM']
      .filter(code=>session.mainLogTail().some(line=>line.includes(code)))
    if (current && !current.isClosed()) await current.screenshot({ path:evidence(label + '-failed.png') }).catch(() => {})
    throw error
  } finally {
    result.closing = 'shutdown'
    await session.shutdown()
    result.closing = 'guard-journal'
    result.network = checkGuard(label)
    result.closing = 'lifecycle-journal'
    const journal = jsonl(events)
    result.closing = 'verify-exit'
    assert.equal(result.network.blockedAttempts,0)
    if(sink)assert.equal(sink.hits(),0)
    assert(journal.some(e=>e.pid===result.pid && e.event==='boundary'))
    assert(journal.some(e=>e.event==='will-quit' && e.violations?.length===0))
    assert(!journal.some(e=>e.event==='project-route' && e.id!==projectId))
    result.cleanExit = child.exitCode === 0 && !child.signalCode && journal.some(e => e.pid === result.pid && e.event === 'quit' && e.code === 0)
    delete result.pid
    assert(result.cleanExit && !journal.some(e => ['foreground','clipboard-blocked','unexpected-dialog'].includes(e.event)), 'unclean close or unsupported interaction')
    delete result.closing
  }
}


function verifyChat(){
  assert.equal(digest(checkedFile(chatFile)),chatHash,'saved conversation changed')
}
async function inspectChat(win,label){
  verifyChat()
  await shell.ensureAgentPanelOpen(win,'核旧对话',{timeout})
  const panel=win.locator(shell.AGENT_PANEL).first()
  const blocks=panel.locator('[data-v4-block="user"],[data-v4-block="assistant"]')
  // All four user turns predate the format change. They must be visible in both versions.
  const norm=v=>v.replace(/[\s*#>_-]+/g,'')
  const marks=turns.map(t=>({role:t.role,mark:norm(t.text.split('\n')[0]).slice(0,22)}))
  assert(marks.every(m=>m.mark.length>1))
  await expect.poll(async()=>{
    const items=await blocks.evaluateAll(rows=>rows.map(el=>({role:el.dataset.v4Block,text:el.innerText})))
    let i=0
    for(const m of marks){
      while(i<items.length && (items[i].role!==m.role || !norm(items[i].text).includes(m.mark))) i++
      if(i===items.length)return false
      i++
    }
    return true
  },{timeout}).toBe(true)
  receipt.windows.at(-1).chat={orderedMessages:marks.length,existingFileUnchanged:true}
  await snap(win,label+'-conversation')
  await shell.collapseAgentPanel(win)
}
function verifyFrame(timeline,caption){
  const clip=first(timeline)
  assert.equal(timeline.aspect,seed.aspect)
  assert.equal(clip.id,seed.clipId)
  assert.equal(timeline.textClips.find(t=>t.id===captionId).text,caption)
  assert.deepEqual(clip.framing,{fit:'contain',scale:1.2,offsetX:0.08,offsetY:0.02})
  assert.deepEqual(timeline.otherAspects,['9:16','1:1'])
  assert.equal(timeline.viewAspect,'1:1')
  for(const ratio of ['9:16','1:1'])assert.deepEqual(clip.framingIn[ratio],seed.expected[ratio])
}
const currentWords=record=>words(record.payload.workbenchDocuments[0].contentJson)
async function editorOf(win){
  await shell.switchWorkspace(win,'creation')
  await win.locator('[data-creation-editor="true"]:visible,[data-storyboard-plan-footer="true"]:visible').first().waitFor({timeout})
  await shell.showCreationDocument(win)
  const field=win.locator('[data-creation-editor] .ProseMirror[contenteditable="true"]:visible').first()
  await expect.poll(()=>field.textContent(),{timeout}).toBe(expectedText)
  return field
}
async function append(win,field,addition,label){
  const last=disk().revision
  await field.click()
  await win.keyboard.press('Control+End')
  assert(await field.evaluate(el=>el===document.activeElement && el.contains(getSelection()?.focusNode)))
  await win.keyboard.insertText(addition)
  expectedText+=addition
  await expect.poll(()=>field.textContent(),{timeout}).toBe(expectedText)
  await expect.poll(()=>{const row=disk();return row.revision>last && currentWords(row)===expectedText},{timeout}).toBe(true)
  receipt.saves.push({label,before:last,revision:disk().revision,sha256:digest(manifest())})
  await snap(win,label)
}
const captionSelector=()=>'.workbench-preview .workbench-timeline [data-text-clip-id="'+captionId+'"]'
const versions=async win=>{
  const reply=await win.evaluate(id=>window.nomiDesktop.projects.timelineVersions.list(id),projectId)
  assert.equal(reply.ok,true)
  return reply.value.rows
}
async function inspectHistory(win,label){
  await shell.switchWorkspace(win,'preview')
  const cap=win.locator(captionSelector())
  if(label==='edit'){
    await expect(cap).toHaveAttribute('aria-label',originalCaption,{timeout})
    const revision=disk().revision
    // A single click only selects. The installed window can start with its inspector collapsed.
    receipt.position='caption-inline-edit'
    await cap.dblclick()
    const input=win.locator('.workbench-preview textarea.workbench-preview-player__text-edit:focus')
    await expect(input).toHaveValue(originalCaption)
    await input.fill(editedCaption)
    await input.press('Enter')
    receipt.position='caption-committed'
    await expect.poll(()=>disk().revision>revision && disk().payload.timeline.textClips[0].text===editedCaption,{timeout}).toBe(true)
    receipt.position='timeline-version-created'
    await expect.poll(async()=>(await versions(win)).length,{timeout}).toBeGreaterThan(0)
    for(const row of await versions(win)){
      const result=await win.evaluate(([id,v])=>window.nomiDesktop.projects.timelineVersions.read(id,v),[projectId,row.id])
      assert(result.ok)
      if(result.value.timeline.textClips[0]?.text===originalCaption){
        assert(/^\d{8}T\d{6}Z-[0-9a-f]{16}$/.test(row.id))
        history={id:row.id,content:row.content}
        history.sha256=digest(historyFile())
        receipt.history=history
        break
      }
    }
    assert(history,'no original cut retained')
  }
  await expect(cap).toHaveAttribute('aria-label',editedCaption,{timeout})
  const readback=(await readBridge(win)).payload.timeline
  verifyFrame(readback,editedCaption)
  if(label==='return')receipt.returnFraming={primary:first(readback).framing,other:first(readback).framingIn}
  await snap(win,label+'-timeline')
  if(label==='return'){
    receipt.position='preview-history'
    assert((await versions(win)).some(r=>r.id===history.id && r.content===history.content))
    await win.locator('.workbench-preview [data-toolbar-item="versions"]:visible').click()
    const row=win.locator('[data-version-row="'+history.id+'"]')
    await row.locator('button').first().click()
    await win.locator('[data-version-bar]').waitFor({timeout})
    await expect(cap).toHaveAttribute('aria-label',originalCaption,{timeout})
    await snap(win,'history-preview')
    await win.locator('[data-version-leave="true"]').click()
    await expect(cap).toHaveAttribute('aria-label',editedCaption,{timeout})
  }
}
function historyFile(){return checkedFile(path.join(folder,'.nomi/timeline-versions',history.id+'.json.gz'))}
async function storyLeg(label){
  await run(label,async win=>{
    receipt.position='reopen-content'
    checkVersions(await readBridge(win))
    const field=await editorOf(win)
    receipt.position='saved-conversation'
    await inspectChat(win,label)
    receipt.position='edit-document'
    if(label==='origin')await append(win,field,'旧版先写。','origin-saved')
    if(label==='edit'){
      verifyFrame((await readBridge(win)).payload.timeline,originalCaption)
      await append(win,field,'新版续写。','candidate-saved')
      receipt.position='timeline-history'
      await inspectHistory(win,label)
      receipt.position='edited-image'
      await inspectImage(win,label)
    }
    if(label==='old'){
      for(const [i,part] of ['第二镜，家里拍的雨滴。','第三镜，灯光亮起。'].entries()){
        await append(win,field,part,'downgrade-'+(i+1))
        const saved=disk()
        const timeline=saved.payload.timeline
        const clip=first(timeline)
        const protectedHash=sha(JSON.stringify(saved.timelineAspectsV1))
        assert.equal(protectedHash,receipt.protection)
        assert.equal(timeline.textClips[0].text,editedCaption)
        assert.equal(timeline.aspect,seed.aspect)
        assert.equal(clip.id,seed.clipId)
        assert.deepEqual(clip.framing,receipt.candidateFraming.primary)
        const dropped=['otherAspects','viewAspect'].filter(key=>!Object.hasOwn(timeline,key))
        if(!Object.hasOwn(clip,'framingIn')) dropped.push('firstVideoClip.framingIn')
        assert.deepEqual(dropped,['otherAspects','viewAspect','firstVideoClip.framingIn'])
        receipt.saves.at(-1).downgrade={revision:saved.revision,aspect:timeline.aspect,
          primary:clip.framing,dropped,protectedHash}
      }
    }
    if(label==='return'){
      assert.equal(currentWords(await readBridge(win)),expectedText)
      receipt.position='timeline-history'
      await inspectHistory(win,label)
      receipt.position='edited-image'
      await inspectImage(win,label)
    }
  })
  receipt.position='saved-on-disk'
  verifyChat()
  const record=disk()
  checkVersions(record)
  assert.equal(currentWords(record),expectedText)
  receipt.windows.at(-1).savedRevision=record.revision
  receipt.windows.at(-1).savedImageVersions=cardOf(record).history.map(v=>v.versionNo)
  assert.deepEqual(assetFiles(),assetDigests)
  if(label==='edit'){
    verifyFrame(disk().payload.timeline,editedCaption)
    receipt.candidateFraming={primary:first(disk().payload.timeline).framing,other:first(disk().payload.timeline).framingIn}
    receipt.protection=sha(JSON.stringify(disk().timelineAspectsV1))
  }
  if(label==='old'){
    const timeline=disk().payload.timeline
    assert(!timeline.otherAspects && !timeline.viewAspect && !first(timeline).framingIn)
    assert.equal(sha(JSON.stringify(disk().timelineAspectsV1)),receipt.protection)
  }
  if(history)assert.equal(digest(historyFile()),history.sha256)
}
async function inspectImage(win,label){
  checkVersions(await readBridge(win))
  await shell.switchWorkspace(win, 'generation')
  await shell.collapseAgentPanel(win)
  const card = nodeCard(win)
  const node = card.locator('.generation-canvas-v2-node').first()
  await expect(node).toBeVisible({ timeout })
  await node.click({ position:{ x:8,y:8 } })
  await activateRegion(win, 'edited')
  const previous = card.locator('[data-region-before]').first()
  await expect(previous).toHaveAttribute('data-region-before','false')
  await expect.poll(() => previous.evaluate(el => el.complete && el.naturalWidth === 480 && el.naturalHeight === 832), { timeout }).toBe(true)
  await snap(win,label+'-edited-image')
  if (label==='edit'){
    await action(win,'region-close')
    return
  }
  receipt.position='compare-original'
  const peek = win.locator('[data-toolbar-action="region-peek"]:visible').first()
  await peek.hover()
  // RegionEditStrip distinguishes a toggle (<300 ms) from a hold. Use the same
  // 450 ms gesture as edit-one-area.walk and measure real events, not screenshot time.
  const gesture = await peek.evaluateHandle(button => {
    const press = {}
    button.addEventListener('pointerdown', e => {
      if (!e.isTrusted || e.button !== 0) return
      press.down = e.timeStamp
      window.addEventListener('pointerup', up => {
        if (up.isTrusted && up.pointerId === e.pointerId) press.duration = up.timeStamp - press.down
      }, { capture: true, once: true })
    }, { capture: true, once: true })
    return press
  })
  await win.mouse.down()
  try {
    await expect(previous).toHaveAttribute('data-region-before','true')
    await expect(previous).toBeVisible()
    await expect(peek).toHaveAttribute('aria-pressed','true')
    await snap(win,'06-original-held')
    await win.waitForFunction(press => performance.now() - press.down >= 450, gesture, { timeout })
  } finally { await win.mouse.up() }
  receipt.originalHeldMs = await gesture.evaluate(press => press.duration)
  await gesture.dispose()
  assert(receipt.originalHeldMs >= 300, 'expected a long press on the original image control')
  await expect(previous).toHaveAttribute('data-region-before','false')
  await expect(previous).toBeHidden()
  await expect(peek).toHaveAttribute('aria-pressed','false')
  await snap(win,'07-edited-released')
  const main = async () => cardOf(await readBridge(win)).result?.id
  receipt.position='revert-image'
  await action(win, 'region-back')
  await expect.poll(main,{ timeout }).toBe(baseline.versions[0].id)
  await snap(win,'08-reverted')
  // On a new session the prior job settled before 'since'. Use the existing version grid to restore it.
  await action(win, 'region-close')
  receipt.position='restore-image'
  const badge = card.locator('button[data-version-badge]').first()
  await expect(badge).toHaveText(String(baseline.versions.length), { timeout })
  // The portrait node can extend above the clipped stage. Its sibling's actions sit above the same top edge.
  const moved = await panCanvasUntilInside(win, badge, { margin: { top: 100 }, maxSteps: 2 })
  assert(moved.ok, 'version badge did not enter the canvas')
  await expect(badge).toBeInViewport({ ratio: 1, timeout })
  await clickOrFail(badge, '版本历史')
  const edited = win.locator('[data-version-grid="' + nodeId + '"] [data-version-card="2"]').first()
  await expect(edited).toHaveAttribute('data-version-identity', baseline.current, { timeout })
  await edited.hover()
  await clickOrFail(edited.locator('[data-toolbar-action="set-primary"]').first(), '把改后第二版设为主图')
  await expect.poll(main,{ timeout }).toBe(baseline.current)
  checkVersions(await readBridge(win))
  await snap(win,'09-restored')
  receipt.comparedOriginalAndRestored=true
}

// A separate world keeps the historical eight-message fixture byte-stable.
const {writeJsonFileAtomic}=fromSource('electron/jsonFile.ts')
const checkpoint=()=>writeJsonFileAtomic(evidence('receipt.json'),receipt)
assert(!fs.existsSync(evidence('receipt.json')))
async function conversationFirst(){
  receipt.stage='chat-setup'
  const {proveConversation}=await import('./installed-cards/upgrade-conversation.mjs')
  projectId='upgrade-conversation'
  world=buildWorld({rootDir:path.join(temp,'q'),builtinSeeds:false,projects:[{id:projectId,name:'雨后的站台'}]})
  try{
    assert.equal(local(world.rootDir),inside(temp,world.rootDir))
    assert.equal(world.projects[0].id,projectId)
    folder=checkFolder(world.projects[0].lastKnownRootPath)
    const proof=receipt.chatUpgrade={legacy:'verified-extracted-payload',candidate:'installed',provider:'scripted-loopback',windows:[],passed:false}
    await proveConversation({repo,world,folder,checkedFile,sha,exercise:run,timeout,proof,checkpoint,
      step:value=>{receipt.position=value},
      snap:async(win,name)=>{await snap(win,name);return {name,sha256:digest(evidence(name+'.png'))}}})
  }finally{world.cleanup();world=undefined}
}

try {
  try {
    await conversationFirst()
  } catch(error) {
    const chat=receipt.chatUpgrade
    const row=chat?.windows.at(-1)
    // Do not start another application after a launch, isolation or shutdown failure.
    if (!row?.cleanExit || row.closing || row.label!==receipt.stage || chat.passed ||
        !receipt.position?.startsWith('chat-')) throw error
    chat.failure={stage:receipt.stage,at:receipt.position,kind:failureKind(error)}
    process.exitCode=1
    checkpoint()
  }
  receipt.stage='roundtrip-setup'
  receipt.position='seed'
  sink=await refusalSink()
  seed=await seedData()
  world=seed.world
  setupStory(seed)
  uuid=disk().immutableProjectUuid
  assert(uuid)
  baseline=checkVersions(disk())
  receipt.image={source:baseline.from,versions:baseline.versions.map(v=>({version:v.no,hash:v.hash}))}
  for(const step of ['origin','edit','old','return']) await storyLeg(step)
  assert.deepEqual(receipt.windows.map(x=>x.version),['0.25.1','0.25.2','0.25.1','0.25.2'])
  assert.deepEqual(binaries(),receipt.binaries)
  receipt.stage='manual-review'
  receipt.position='done'
  if(sink){
    await sink.close()
    receipt.loopbackHits=sink.hits()
    sink=null
    assert.equal(receipt.loopbackHits,0)
  }
  receipt.roundtripPassed=true
  if(!receipt.chatUpgrade.passed){
    receipt.stage=receipt.chatUpgrade.failure.stage
    receipt.position=receipt.chatUpgrade.failure.at
    throw new Error('Conversation upgrade is incomplete')
  }
  receipt.machineChecksPassed=true
} catch(error) {
  const row = receipt.windows.at(-1) ?? receipt.chatUpgrade?.windows.at(-1)
  if (row && row.label === receipt.stage) {
    row.stop = {
      at: row.closing ?? receipt.position,
      kind: failureKind(error),
      guard: seen(row.label + '-network.jsonl', 'kind', ['guard-loaded','guard-error','blocked','allowed-request','redirected']),
      native: seen(row.label + '-events.jsonl', 'event', ['boundary','ready','window','exception','child-gone','will-quit','quit','process-exit']),
    }
  }
  receipt.error=error?.code==='ERR_ASSERTION'?'assertion':'journey-incomplete'
  process.exitCode=1
  console.error('Installed upgrade stopped during',receipt.stage,receipt.position ?? 'seed',receipt.error)
} finally {
  if(sink){
    await sink.close()
    receipt.loopbackHits=sink.hits()
  }
  for(const row of [...receipt.windows,...(receipt.chatUpgrade?.windows ?? [])]) delete row.pid
  checkpoint()
  world?.cleanup()
}
