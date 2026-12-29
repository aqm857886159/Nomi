// Hosted, local-only visual proof on a separately pinned development checkout.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { once } from 'node:events'

const head = process.argv[3]
assert.equal(process.argv[2],'--sha')
assert.match(head ?? '',/^[0-9a-f]{40}$/)
assert.equal(process.platform, 'win32')
assert.equal(process.versions.node.split('.')[0], '24')
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch')
assert.equal(process.env.GITHUB_REPOSITORY, 'aqm857886159/Nomi')
assert.equal(process.env.GITHUB_REF, 'refs/heads/test/windows-assistant-scenarios')
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
assert.ok(process.env.NOMI_GATES_LOCK_TOKEN)
for(const key of ['NOMI_SPEND_OK','NOMI_WALK_ALLOW_ORIGINS','NOMI_WALK_FOREGROUND_OK','ELECTRON_RUN_AS_NODE','ELECTRON_OVERRIDE_DIST_PATH','NOMI_TEST_NETWORK_REDIRECTS','NOMI_TEST_NETWORK_FIXTURE_ORIGINS']) assert.ok(!process.env[key],key)
assert.equal(process.argv.length, 4)
const root = fs.realpathSync(process.cwd())
assert.equal(root, fs.realpathSync(path.join(process.env.GITHUB_WORKSPACE, 'source')))
const temp = fs.realpathSync(process.env.RUNNER_TEMP)
const run = fs.mkdtempSync(path.join(temp, 'dock-'))
const output = path.join(temp, 'area-docks')
fs.mkdirSync(output)
const proof = {
  head, verifier: process.env.GITHUB_SHA, kind: 'development', fixture: 'local-only',
  viewport: { width: 1024, height: 720 }, result: 'incomplete', phase: 'setup', captures: [],
}
function save(phase) {
  proof.phase = phase
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(proof, null, 2) + '\n')
}
save('setup')
const subdir = name => {
  const p = path.join(run, name)
  fs.mkdirSync(p)
  return p
}
// Drop workflow secrets, account settings, external endpoints and proxy overrides before fixture imports.
for (const key of Object.keys(process.env)) {
  if (!/^(path|pathext|systemroot|windir|comspec|systemdrive|programfiles(?:\(x86\))?|programw6432|processor_architecture|number_of_processors|os)$/i.test(key)) delete process.env[key]
}
const tmp = subdir('tmp')
const home = subdir('home')
const net = path.join(run, 'network.jsonl')
Object.assign(process.env, {
  TEMP: tmp, TMP: tmp, TMPDIR: tmp, USERPROFILE: home, HOME: home,
  APPDATA: subdir('roaming'), LOCALAPPDATA: subdir('local'),
  NOMI_WALK_OUT: subdir('shots'), EVIDENCE_DIR: subdir('feel'), NOMI_WALK_NET_LOG: net,
  NOMI_TEST_NETWORK_GUARD: '1', NOMI_DISABLE_AUTO_UPDATE: '1', NO_PROXY: '127.0.0.1,localhost,::1',
  GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0',
  NOMI_INTAKE_ENDPOINT: '', NOMI_INTAKE_TOKEN: '',
})
const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], { cwd: root, encoding: 'utf8' }).trim()
function checkHead() {
  assert.equal(git('rev-parse', 'HEAD'), head)
  assert.equal(git('status', '--porcelain', '--untracked-files=normal'), '', '只能使用干净的、已经构建好的独占树')
}
save('source')
checkHead()
const digest = b => createHash('sha256').update(b).digest('hex')
const ux = path.join(root, 'tests', 'ux')
const require = createRequire(path.join(root, 'package.json'))
const electronDir=path.dirname(require.resolve('electron'))
assert.equal(fs.readFileSync(path.join(electronDir,'path.txt'),'utf8').trim(),'electron.exe')
assert.ok(fs.statSync(path.join(electronDir,'dist/electron.exe')).isFile())
const helper = name => import(pathToFileURL(path.join(ux,name+'.mjs')).href)
const { launchNomiApp } = await helper('_launchApp')
const { buildWorld } = await helper('_world')
const { expect, clickOrFail, expectHittable, screenshotSettled } = await helper('_assert')
const { waitForCanvasViewportSettled, readCanvasViewport, sameCanvasViewport, CANVAS_VIEWPORT_TOLERANCE: tolerance } = await helper('_canvasHit')
const { initialPreferences } = await helper('uiDriverOptions')
const { requireLiveWin } = await helper('_liveWindow')
const { resizeWindow } = await helper('_timelineProject')
const { buildPng } = await helper('_mcpL2Fixture')
const { stationTimeout } = await helper('_station-budget')
const shell = await helper('_shell')
const timeout = stationTimeout({operations:2})
const fixture = name => path.join(root,'tests/fixtures/old-user-data/projects',name,'project')
const read = file => JSON.parse(fs.readFileSync(file,'utf8'))
const seed = fixture('v0.25.1-timeline')
const { id, payload } = read(path.join(seed,'.nomi/project.json'))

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
  const {APIMART_IMAGE_MODELS}=require('tsx/cjs/api').require(path.join(root,'electron/catalog/apimartImages.ts'),import.meta.url)
  const vendorKey='ux-local', modelKey='gpt-image-2.6-flare'
  const model=APIMART_IMAGE_MODELS.find(m=>m.modelKey===modelKey)
  const edit=model?.mappings.find(m=>m.taskKind==='image_edit')
  assert(model && edit?.create.method==='POST' && edit.create.path==='/v1/images/generations')
  assert(edit.create.body.markup_url && edit.create.body.image_urls)
  assert.match(sink.origin,/^http:\/\/127\.0\.0\.1:\d+$/)
  proof.catalog={vendorKey,modelKey,task:edit.taskKind,credential:false,providerVerified:false}
  return {
    vendors:[{key:vendorKey,name:'Local fixture',authType:'none',providerKind:'openai-compatible',enabled:true,baseUrlHint:sink.origin}],
    models:[{vendorKey,modelKey,labelZh:model.labelZh,kind:'image',enabled:true,meta:{archetypeId:model.archetypeId}}],
    mappings:[{...edit,id:'ux-area-edit',vendorKey,modelKey,enabled:true,create:{...edit.create,headers:{'Content-Type':'application/json'}}}],
  }
}

// The archived legacy case reuses the same URL for both versions. Seed only its completed pair,
// with separate synthetic pixels and paths, before any application opens the workspace.
function makeArea(projectId){
  const {payload}=read(path.join(fixture('v0.25.1-area-edit-resaved'),'.nomi/project.json'))
  const image=payload.generationCanvas.nodes.find(n=>n.kind==='image')

  assert.equal(image?.categoryId,'shots')
  const {PNG}=require('pngjs')
  const original = buildPng(480, 832, [55, 110, 160, 255])
  const painted = PNG.sync.read(original)
  for (let y = 300; y < 450; y++) for (let x = 130; x < 326; x++) {
    painted.data.set([228, 83, 52, 255], (y * painted.width + x) * 4)
  }
  const pictures = [original, PNG.sync.write(painted)]
  proof.fixtureHashes=pictures.map(digest)
  assert.notEqual(...proof.fixtureHashes)
  const files=['before.png','after.png']
  const versions=[...image.history].sort((a,b)=>b.versionNo-a.versionNo).map(({id,type,versionNo,taskId,createdAt})=>({
    id,type,versionNo,taskId,createdAt,url:'nomi-local://asset/'+projectId+'/assets/generated/'+files[versionNo-1]}))
  const success=image.runs.filter(r=>r.status==='success').map(({id,taskId,taskKind,status,startedAt,updatedAt,completedAt,attempt,resultId})=>
    ({id,taskId,taskKind,status,startedAt,updatedAt,completedAt,attempt,resultId,projectId}))
  assert.equal(success.length,2)
  const card={...image,status:'success',references:[],history:versions,result:versions[0],runs:success,position:{x:120,y:100}}
  return {card,files,pictures}
}

function setup() {
  // Same pair as installed-upgrade, with the actual intrinsic dimensions and the remembered viewport
  // in the fixture before the first app read. No injected selection, measurement or runtime changes.
  const {card, files, pictures} = makeArea(id)
  Object.assign(card.meta,{imageWidth:480, imageHeight:832, imageAspectRatio:480/832, previewHeight:520})
  assert.equal(payload.generationCanvas.nodes.length,0)
  payload.generationCanvas.nodes.push(card)
  payload.categoryViewports = {shots:{zoom:1,offset:{x:208,y:-167}}}
  const world = buildWorld({ rootDir:path.join(tmp,'scene'), builtinSeeds:true, catalog:areaCatalog(),
    projects:[{id,name:'雨站三种画幅',payload}] })
  assert.equal(world.projects[0].id,id)
  const folder = fs.realpathSync(world.projects[0].lastKnownRootPath)
  assert.equal(path.dirname(folder),fs.realpathSync(world.projectsDir))
  const assets = path.join(folder,'assets/generated')
  fs.mkdirSync(assets,{recursive:true})
  assert.equal(fs.realpathSync(assets),assets)
  for (const name of ['fixture-video.mp4','test-upload.png','real-narration.mp3']) {
    fs.copyFileSync(path.join(seed,'assets/generated',name),path.join(assets,name),fs.constants.COPYFILE_EXCL)
  }
  files.forEach((file,i)=>fs.writeFileSync(path.join(assets,file),pictures[i],{flag:'wx'}))
  return {world,card}
}
async function open(session) {
  const {app,win}=session
  const route = page => page.url().includes('projectId='+id)
  const tile = win.locator('[data-project-card="true"][data-project-id="'+id+'"][role="button"]')
  await expect.poll(async()=>route(win)||await tile.isVisible(),{timeout}).toBe(true)
  if(!route(win)) {
    try { await clickOrFail(tile,'打开竖图项目') } catch(error) { if(!win.isClosed()) throw error }
  }
  let page
  await expect.poll(async()=>{
    page=await requireLiveWin(app)
    return route(page) && await shell.isInProject(page)
  },{timeout}).toBe(true)
  await resizeWindow(app,page,proof.viewport.width,proof.viewport.height)
  await shell.switchWorkspace(page,'generation')
  await shell.collapseAgentPanel(page)
  return page
}
async function capture(win,name){
  const file=path.join(output,name+'.png')
  await screenshotSettled(win,{path:file})
  proof.captures.push({name:name+'.png',sha256:digest(fs.readFileSync(file))})
}
const bars={
  stage:'.generation-canvas-v2__stage',
  upper:'[data-node-floating-toolbar]:has([data-region-strip="edited"])',
  editor:'[data-composer-host="canvas"] [data-region-composer]',
  nav:shell.CANVAS_NAV_STACK+'[data-canvas-bottom-dock]',
  add:shell.CANVAS_ADD_BAR+'[data-canvas-bottom-dock]',
}
const targets={
  peek:bars.upper+' [data-toolbar-action="region-peek"]',
  back:bars.upper+' [data-toolbar-action="region-back"]',
  close:bars.upper+' [data-toolbar-action="region-close"]',
  text:bars.editor+' [data-region-text]',
  send:bars.editor+' button[data-bar-segment="generate"]',
  view:bars.nav+' [data-canvas-view-trigger]',
  more:bars.add+' [data-canvas-add-more]',
}
async function measurements(win) {
  return win.evaluate(({bars,targets})=>{
    const unique=selector=>{
      const list=[...document.querySelectorAll(selector)].filter(el=>el.checkVisibility() && el.getBoundingClientRect().width>0)
      if(list.length!==1) throw Error('expected a single '+selector)
      return list[0]
    }
    const box=el=>{const {left,top,right,bottom,width,height}=el.getBoundingClientRect();return {left,top,right,bottom,width,height}}
    const rects=Object.fromEntries(Object.entries(bars).map(([k,s])=>[k,box(unique(s))]))
    const controls=Object.fromEntries(Object.entries(targets).map(([k,s])=>{
      const el=unique(s), rect=box(el), x=(rect.left+rect.right)/2, y=(rect.top+rect.bottom)/2
      const at=document.elementFromPoint(x,y)
      return [k,{rect,x,y,hit:!!at&&el.contains(at),disabled:el.matches(':disabled,[aria-disabled=true]')}]
    }))
    const intersections={}
    for(const [a,b] of [['upper','editor'],['upper','nav'],['upper','add'],['editor','nav'],['editor','add'],['nav','add']]){
      const l=rects[a], r=rects[b]
      const dx=Math.max(0,Math.min(l.right,r.right)-Math.max(l.left,r.left))
      const dy=Math.max(0,Math.min(l.bottom,r.bottom)-Math.max(l.top,r.top))
      intersections[a+'-'+b]={dx,dy,area:dx*dy}
    }
    return {width:innerWidth,height:innerHeight,dpr:devicePixelRatio,rects,controls,intersections}
  },{bars,targets})
}

async function inspect(win,card){
  const outer=win.locator('.react-flow__node[data-id="'+card.id+'"]')
  const node=outer.locator('.generation-canvas-v2-node').first()
  const button=k=>win.locator(targets[k])
  const old=outer.locator('[data-region-before]').first()
  const matches=async()=>{
    const value=await win.evaluate(async({id,nodeId})=>{
      const project=await window.nomiDesktop.projects.readAsync(id)
      const nodes=project.payload.generationCanvas.nodes
      const item=nodes.find(n=>n.id===nodeId)
      return {count:nodes.length,active:item?.result?.id,versions:item?.history?.map(v=>v.id).sort()}
    },{id,nodeId:card.id})
    assert.deepEqual(value,{count:1,active:card.result.id,versions:card.history.map(v=>v.id).sort()})
  }
  save('precondition')
  await expect(node).toBeVisible({timeout})
  await matches()
  await expect(win.locator(bars.add)).toBeVisible({timeout})
  await expect(win.locator(bars.nav)).toBeVisible({timeout})
  proof.before=await waitForCanvasViewportSettled(win)
  const box=await node.boundingBox()
  proof.card=box
  assert.ok(box && Math.abs(box.width-300)<=tolerance.px && Math.abs(box.height-520)<=tolerance.px)
  assert.ok(sameCanvasViewport(proof.before,{x:208,y:-167,zoom:1}),'not the remembered view')
  assert.equal(await outer.locator('[data-composer-host="canvas"]').count(),0)
  await capture(win,'01-open')
  assert.equal(await outer.locator('[data-composer-host="canvas"]').count(),0)
  // Never wait for pan stability between selecting the card and pressing the menu.
  // Record only trusted events, not parameters, content, IDs, local URLs or selectors from the user.
  const taps=await node.evaluateHandle(el=>{
    const log=[]
    document.addEventListener('pointerdown',event=>{
      if(!event.isTrusted || event.button!==0) return
      const target=event.target
      const k=target.closest('[data-toolbar-action-menu="refine"]')?'refine':
        target.closest('[data-toolbar-action="region-edit"]')?'area':
        el.contains(target)?'image':'control'
      log.push({k,t:event.timeStamp,x:event.clientX,y:event.clientY,cardBottom:el.getBoundingClientRect().bottom})
    },true)
    return log
  })
  save('rapid-select')
  await expectHittable(node,'选中竖图')
  await win.mouse.click(box.x+box.width/2,box.y+box.height/2)
  const menu=win.locator('[data-toolbar-action-menu="refine"]:visible').first()
  await expectHittable(menu,'改图')
  const r=await menu.boundingBox()
  await win.mouse.click(r.x+r.width/2,r.y+r.height/2)
  await clickOrFail(win.locator('[data-toolbar-action="region-edit"]:visible'),'改一块')
  proof.opens=await taps.evaluate(log=>log.slice(0,3))
  await taps.dispose()
  save('edited')
  assert.deepEqual(proof.opens.map(t=>t.k),['image','refine','area'])
  await expect(old).toHaveAttribute('data-region-before','false',{timeout})
  await expect.poll(()=>old.evaluate(el=>el.complete && el.naturalWidth===480 && el.naturalHeight===832),{timeout}).toBe(true)
  await expect(button('text')).toBeVisible({timeout})
  await expect(button('send')).toBeVisible({timeout})
  await expect(win.locator(bars.editor)).toContainText('GPT Image 2.6 Flare',{timeout})
  proof.after=await waitForCanvasViewportSettled(win)
  proof.edited=await measurements(win)
  await capture(win,'02-edited')
  save('peek')
  const peek=button('peek')
  await expectHittable(peek,'看改之前')
  const p=proof.edited.controls.peek
  await win.mouse.move(p.x,p.y)
  const gesture=await peek.evaluateHandle(el=>{
    const press={}
    el.addEventListener('pointerdown',event=>{
      if(!event.isTrusted || event.button!==0)return
      press.start=event.timeStamp
      window.addEventListener('pointerup',up=>{
        if(up.isTrusted && up.pointerId===event.pointerId)press.ms=up.timeStamp-press.start
      },{once:true,capture:true})
    },{once:true,capture:true})
    return press
  })
  await win.mouse.down()
  try {
    await expect(old).toHaveAttribute('data-region-before','true')
    await expect(peek).toHaveAttribute('aria-pressed','true')
    await expect(old).toBeVisible()
    proof.held=await measurements(win)
    proof.heldViewport=await readCanvasViewport(win)
    await capture(win,'03-held')
    await win.waitForFunction(p=>performance.now()-p.start>=450,gesture,{timeout})
  } finally { await win.mouse.up() }
  proof.holdMs=await gesture.evaluate(p=>p.ms)
  await gesture.dispose()
  assert.ok(proof.holdMs>=300)
  await expect(old).toHaveAttribute('data-region-before','false')
  await expect(peek).toHaveAttribute('aria-pressed','false')
  await expect(old).toBeHidden()
  proof.released=await measurements(win)
  await capture(win,'04-released')
  save('geometry')
  const {rects}=proof.edited
  const releasedCard=await node.boundingBox()
  const topAtOpen=rects.editor.top+proof.opens[2].cardBottom-(releasedCard.y+releasedCard.height)
  const preBottom=topAtOpen+rects.editor.height
  proof.collisionAtActivation=preBottom-Math.min(rects.nav.top,rects.add.top)
  const errors=[]
  for(const [phase,frame] of Object.entries({edited:proof.edited,held:proof.held,released:proof.released})){
    if(frame.width!==1024 || frame.height!==720)errors.push(phase+':window')
    const {stage,...panels}=frame.rects
    for(const [name,b] of Object.entries(panels)){
      if(!b.width || !b.height || b.top<stage.top-tolerance.px || b.left<stage.left-tolerance.px ||
         b.bottom>stage.bottom+tolerance.px || b.right>stage.right+tolerance.px)errors.push(phase+':outside:'+name)
    }
    for(const [name,hit] of Object.entries(frame.intersections)){
      if(hit.dx>tolerance.px && hit.dy>tolerance.px)errors.push(phase+':overlap:'+name)
    }
    for(const [name,control] of Object.entries(frame.controls)){
      if(name==='send'){
        if(!control.disabled)errors.push(phase+':send-enabled')
      }else if(!control.hit || control.disabled)errors.push(phase+':unavailable:'+name)
    }
  }
  proof.errors=errors
  save('geometry-checked')
  assert.deepEqual(errors,[])
  assert.ok(proof.collisionAtActivation>tolerance.px,'no overlap at activation: cannot certify the regression')
  assert.ok(sameCanvasViewport(proof.after,proof.heldViewport))
  assert.ok(Math.abs(proof.before.zoom-proof.after.zoom)<=tolerance.zoom)
  assert.ok(Math.abs(proof.before.x-proof.after.x)<=tolerance.px)
  assert.ok(sameCanvasViewport(proof.after,await readCanvasViewport(win)))
  assert.ok(Math.abs(rects.editor.bottom-Math.min(rects.nav.top,rects.add.top))<=tolerance.px,'did not move just the covered distance')
  for(const k of ['back','close','text','view','more'])await expectHittable(button(k),k)
  proof.clicked=['peek']
  for(const k of ['text','view','more']){
    save('click-'+k)
    const el=button(k)
    await expectHittable(el,k)
    const {x,y}=proof.released.controls[k]
    await win.mouse.click(x,y)
    if(k==='text')await expect(el).toBeFocused()
    else{
      await expect(el).toHaveAttribute('aria-expanded','true')
      await expect(win.locator(k==='view'?'[data-canvas-view-options]':shell.CANVAS_ADD_MORE_MENU).first()).toBeVisible()
      await win.keyboard.press('Escape')
      await expect(el).toHaveAttribute('aria-expanded','false')
    }
    await expect(button('text')).toBeVisible()
    proof.clicked.push(k)
  }
  assert.ok(sameCanvasViewport(proof.after,await readCanvasViewport(win)))
  await matches()
  proof.versionsIntact=true
}

let session, world, page
let success=false
try {
  save('fixture')
  sink=await refusalSink()
  const scene=setup()
  world=scene.world
  save('launch')
  session=await launchNomiApp({
    name:'region-dock-proof', world, isolate:true, syntheticCredentialStorage:true,
    viewportSize:proof.viewport, initialLocalStorage:initialPreferences({locale:'zh-CN',theme:'light'}),
    mainRequire:[path.join(root,'scripts/walkthrough-network-guard.cjs')],
    args:['--no-proxy-server','--disable-background-networking','--mute-audio',
      '--disable-sync','--disable-component-update','--disable-quic',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],
    env:{NOMI_MCP_HTTP_PORT:'0',NOMI_TEST_NETWORK_GUARD:'1',NOMI_WALK_ALLOW_ORIGINS:'',
      NOMI_TEST_NETWORK_FIXTURE_ORIGINS:'',NOMI_LAB_TRUSTED_PRIVATE_ORIGINS:'',
      NOMI_DISABLE_AUTO_UPDATE:'1',NOMI_WALK_NET_LOG:net},
  })
  // On Windows Playwright starts Electron via a shell. Bind the log to the app itself.
  const browser=await session.app.evaluate(({app})=>({pid:process.pid,type:process.type,packaged:app.isPackaged}))
  proof.mainPid=browser.pid
  proof.launcherPid=session.app.process().pid
  assert.ok(Number.isSafeInteger(browser.pid)&&browser.pid>0)
  assert.equal(browser.type,'browser')
  assert.equal(browser.packaged,false)
  assert.equal(fs.readFileSync(path.join(world.userDataDir,'.nomi-walk-credential-source'),'utf8'),'synthetic')
  save('open')
  page=await open(session)
  await inspect(page,scene.card)
  success=true
} catch(error) {
  proof.failure={phase:proof.phase,code:error?.code==='ERR_ASSERTION'?'assertion':error?.name==='TimeoutError'?'timeout':'incomplete'}
  if(page && !page.isClosed())await capture(page,'failure').catch(()=>{})
} finally {
  save('cleanup')
  try {
    if(session){
      const pid=proof.mainPid
      await session.close()
      proof.closed=true
      const records=fs.readFileSync(net,'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line))
      const loaded=records.find(e=>e.pid===pid && e.kind==='guard-loaded' && e.processType==='browser')
      proof.guard={mainProcessMatched:Boolean(loaded),layers:loaded?.layers ?? [],blocked:records.filter(e=>e.kind==='blocked').length,
        errors:records.filter(e=>e.kind==='guard-error').length,requests:sink.hits()}
      for(const layer of ['fetch','http','https','socket','chromium'])assert.ok(proof.guard.layers.includes(layer))
      assert.equal(proof.guard.blocked+proof.guard.errors+proof.guard.requests,0)
      checkHead()
    }
  } catch { success=false;proof.cleanupFailed=true }
  finally {
    if(sink)await sink.close()
    world?.cleanup()
  }
  proof.result=success?'passed':'failed'
  save('finished')
  if(!success)process.exitCode=1
}
