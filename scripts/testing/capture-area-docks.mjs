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
const timelineOnly = process.argv[4] === '--timeline'
const presetsOnly = process.argv[4] === '--presets'
const ordinaryOnly=process.argv[4]==='--ordinary'
const beforeTrim='6e56f3b3a7641ab8de405be49d1987a656db10ef'
if(ordinaryOnly)assert.ok([beforeTrim,'3fdc930b023bc68eb65a749c837a17f63f09f2d3'].includes(head))
assert.equal(process.argv.length,timelineOnly||presetsOnly||ordinaryOnly?5:4)
if(timelineOnly||presetsOnly)assert.equal(head,'e1849da22156df4ae87562410dc669c295f54f21')
const root = fs.realpathSync(process.cwd())
assert.equal(root, fs.realpathSync(path.join(process.env.GITHUB_WORKSPACE, 'source')))
const temp = fs.realpathSync(process.env.RUNNER_TEMP)
const run = fs.mkdtempSync(path.join(temp, 'dock-'))
const output = path.join(temp, ordinaryOnly?'ordinary-proof':presetsOnly?'preset-proof':timelineOnly?'timeline-proof':'area-docks')
fs.mkdirSync(output)
const proof = {
  head, verifier: process.env.GITHUB_SHA, kind: 'development', fixture: 'local-only',
  viewport: ordinaryOnly?{width:1292,height:806}:presetsOnly?{width:1440,height:900}:timelineOnly?{ width:1200,height:720 }:{ width: 1024, height: 720 }, result: 'incomplete', phase: 'setup', captures: [],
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
const { findCanvasBlankPoint, waitForCanvasViewportSettled, readCanvasViewport, sameCanvasViewport, CANVAS_VIEWPORT_TOLERANCE: tolerance } = await helper('_canvasHit')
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
const { id, payload } = ordinaryOnly?{id:'seam-preview-391'}:timelineOnly?{id:'three-frames-391'}:read(path.join(seed,'.nomi/project.json'))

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
async function open(session, projectId=id) {
  const {app,win}=session
  const route = page => page.url().includes('projectId='+projectId)
  const tile = win.locator('[data-project-card="true"][data-project-id="'+projectId+'"][role="button"]')
  await expect.poll(async()=>route(win)||await tile.isVisible(),{timeout}).toBe(true)
  if(!route(win)) {
    try { await clickOrFail(tile,presetsOnly?'打开布局样本':timelineOnly||ordinaryOnly?'打开合成时间轴':'打开竖图项目') } catch(error) { if(!win.isClosed()) throw error }
  }
  let page
  await expect.poll(async()=>{
    page=await requireLiveWin(app)
    return route(page) && await shell.isInProject(page)
  },{timeout}).toBe(true)
  await resizeWindow(app,page,proof.viewport.width,proof.viewport.height)
  await shell.switchWorkspace(page,presetsOnly||timelineOnly||ordinaryOnly?'preview':'generation')
  if(!presetsOnly)await shell.collapseAgentPanel(page)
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
  // Record only trusted events, not parameters, content, IDs, local URLs or selectors from the user.
  const taps=await node.evaluateHandle(el=>{
    const log=[]
    document.addEventListener('pointerdown',event=>{
      if(event.isTrusted && event.button===1) log.pan={x:event.clientX,y:event.clientY,cardBottom:el.getBoundingClientRect().bottom}
      if(!event.isTrusted || event.button!==0) return
      const target=event.target
      const k=target.closest('[data-toolbar-action-menu="refine"]')?'refine':
        target.closest('[data-toolbar-action="region-edit"]')?'area':
        el.contains(target)?'image':'control'
      log.push({k,t:event.timeStamp,x:event.clientX,y:event.clientY,cardBottom:el.getBoundingClientRect().bottom})
    },true)
    return log
  })
  save('select-card')
  await expectHittable(node,'选中竖图')
  await win.mouse.click(box.x+box.width/2,box.y+box.height/2)
  const menu=win.locator('[data-toolbar-action-menu="refine"]:visible').first()
  // Recreate the remembered position with one real middle drag, independent of the selection animation.
  const composer=outer.locator('[data-composer-host="canvas"]')
  await expect(composer).toHaveCount(1,{timeout})
  await expect(menu).toBeVisible({timeout})
  const selected=await waitForCanvasViewportSettled(win)
  const bottom=()=>node.evaluate(el=>el.getBoundingClientRect().bottom)
  const target=box.y+box.height, from=await bottom(), dy=target-from
  proof.reposition={selected,target,from,dy}
  save('restore-card')
  assert.ok(Math.abs(target-497)<=tolerance.px && dy>tolerance.px,'expected selection to raise this card')
  const start=await findCanvasBlankPoint(win,{inset:48+Math.ceil(dy)})
  assert.ok(start,'no blank pane for the full gesture')
  proof.reposition.start=start
  await win.mouse.move(start.x,start.y)
  await win.mouse.down({button:'middle'})
  try { await win.mouse.move(start.x,start.y+dy,{steps:8}) }
  finally { await win.mouse.up({button:'middle'}) }
  const restored=await waitForCanvasViewportSettled(win)
  proof.reposition.press=await taps.evaluate(log=>log.pan)
  proof.reposition.restored=restored
  proof.reposition.bottom=await bottom()
  save('verify-restored')
  assert.ok(proof.reposition.press && Math.abs(proof.reposition.press.cardBottom-from)<=tolerance.px,'missing middle drag at rest')
  assert.ok(sameCanvasViewport(restored,proof.before),'drag did not restore the remembered viewport')
  assert.ok(Math.abs(proof.reposition.bottom-target)<=tolerance.px,'card moved relative to the canvas')
  await expect(composer).toHaveCount(1,{timeout})
  await expectHittable(menu,'改图')
  const r=await menu.boundingBox()
  await win.mouse.click(r.x+r.width/2,r.y+r.height/2)
  await clickOrFail(win.locator('[data-toolbar-action="region-edit"]:visible'),'改一块')
  proof.opens=await taps.evaluate(log=>log.slice(0,3))
  await taps.dispose()
  save('edited')
  assert.deepEqual(proof.opens.map(t=>t.k),['image','refine','area'])
  assert.ok(proof.opens.every(t=>Math.abs(t.cardBottom-target)<=tolerance.px),'card drifted before activation')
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


// Only on the pinned, hosted checkout. One project with two adjacent cards, a previously
// disconnected B->C transition and a constant 1 kHz calibration signal. No media downloads.
function timelineSample() {
  const clip = (key, startFrame, endFrame, type = 'image') => ({
    id:key, sourceNodeId:'source-'+key, label:key, type, startFrame, endFrame, frameCount:endFrame-startFrame,
    offsetStartFrame:0, offsetEndFrame:0, url:'nomi-local://asset/'+id+'/assets/generated/'+key+(type==='image'?'.png':'.wav'),
  })
  const images = [clip('A',0,60),clip('B',60,120),clip('C',150,210)]
  const audio = clip('tone',0,270,'audio')
  const seam = {fromClipId:'B',toClipId:'C',type:'dissolve',durationFrames:6}
  const timeline = {
    version:1,fps:30,scale:2,playheadFrame:0,textClips:[],transitions:[seam],
    aspect:'16:9',aspectAuthority:'explicit',resolution:'720p',quality:'standard',
    tracks:['image','video','audio'].map(type=>({id:type+'Track',type,label:type,
      clips:type==='image'?images:type==='audio'?[audio]:[]})),
  }
  const generationCanvas = {nodes:[],edges:[],groups:[],selectedNodeIds:[]}
  const world = buildWorld({rootDir:path.join(tmp,'gap'),builtinSeeds:false,
    projects:[{id,name:'Timeline calibration',payload:{timeline,generationCanvas}}]})
  const folder = fs.realpathSync(world.projects[0].lastKnownRootPath)
  assert.equal(path.dirname(folder),fs.realpathSync(world.projectsDir))
  assert.ok(folder.startsWith(fs.realpathSync(tmp)+path.sep))
  const assets = path.join(folder,'assets/generated')
  fs.mkdirSync(assets,{recursive:true})
  assert.equal(fs.realpathSync(assets),assets)
  const colors = [[36,124,213,255],[214,125,41,255],[38,167,90,255]]
  images.forEach(({id:key},i)=>fs.writeFileSync(path.join(assets,key+'.png'),buildPng(640,360,colors[i]),{flag:'wx'}))
  const ffmpeg = require('ffmpeg-static'), probe = require('@ffprobe-installer/ffprobe').path
  const media = (exe,args) => execFileSync(exe,args,{windowsHide:true,timeout:stationTimeout(),stdio:['ignore','pipe','pipe']})
  media(ffmpeg,['-nostdin','-v','error','-n','-f','lavfi','-i','sine=frequency=1000:sample_rate=48000:duration=9',
    '-c:a','pcm_s16le',path.join(assets,'tone.wav')])
  const inputs = () => ['A.png','B.png','C.png','tone.wav'].map(name=>({name,sha256:digest(fs.readFileSync(path.join(assets,name)))}))
  proof.inputs = inputs()
  const saved = () => {
    const project = read(path.join(folder,'.nomi/project.json'))
    assert.equal(project.id,id)
    const t = project.payload.timeline
    assert.equal(t.textClips.length,0)
    return {fps:t.fps,resolution:t.resolution,aspect:t.aspect,clips:t.tracks.flatMap(row=>row.clips)
      .map(({id,type,startFrame,endFrame,url,sourceNodeId})=>[id,type,startFrame,endFrame,url,sourceNodeId]),
      seams:t.transitions??[]}
  }
  const jobDir = path.join(folder,'.nomi/jobs')
  const fileDir = path.join(folder,'exports')
  function list(dir) {
    if(!fs.existsSync(dir))return []
    assert.equal(fs.realpathSync(dir),dir)
    return fs.readdirSync(dir)
  }
  const status = () => {
    const entries=list(jobDir)
    if(!entries.length)return 'not-created'
    assert.equal(entries.length,1)
    const file=path.join(jobDir,entries[0],'job.json')
    try {
      assert.equal(fs.realpathSync(file),file)
      return read(file).status
    } catch(error) {
      if(error.code==='ENOENT')return 'publishing'
      throw error
    }
  }
  const job = () => {
    const entries = list(jobDir)
    assert.equal(entries.length,1)
    const dir = path.join(jobDir,entries[0])
    const file = path.join(dir,'job.json')
    assert.equal(fs.realpathSync(file),file)
    const item = read(file)
    assert.ok(item.projectId===id && item.id===entries[0] && item.projectDir===folder && item.jobDir===dir)
    assert.equal(item.status,'succeeded')
    const films = list(fileDir)
    assert.equal(films.length,1)
    assert.match(films[0],/\.mp4$/i)
    const mp4 = path.join(fileDir,films[0])
    assert.equal(fs.realpathSync(mp4),mp4)
    assert.equal(item.result.relativeOutputPath,'exports/'+films[0])
    return {mp4,jobId:item.id,check:item.result.selfCheck,sha256:digest(fs.readFileSync(mp4))}
  }
  assert.deepEqual([list(jobDir),list(fileDir)],[[],[]])
  return {world,inputs,saved,job,status,seam,ffmpeg,probe,media}
}

// Verify the persisted job and edit before the normal launcher closes its temporary world.
function verifySaved(scene) {
  assert.deepEqual(scene.inputs(),proof.inputs)
  assert.deepEqual(scene.saved(),scene.expected)
  const {jobId,sha256,check} = scene.job()
  assert.deepEqual({jobId,sha256,check},proof.output)
  proof.readBeforeClose = true
}

async function inspectTimeline(win, scene) {
  const {startPreviewExport} = await helper('_previewExport')
  const {proveProbe,expectAbsent} = await helper('_assert')
  const {uiText,uiTextWith} = await helper('full-walk/invariants')
  const {saved,job,seam,ffmpeg,probe,media} = scene
  proof.fixture = {signalHz:1000, audioSeconds:9, pictures:3, size:[640,360], offline:true}
  proof.viewport.actual=await win.evaluate(()=>[innerWidth,innerHeight])
  const panel = win.locator('#editing-surface-main [data-shortcut-surface=timeline]:visible')
  const clip = key => panel.locator('[data-testid="timeline-clip"][data-clip-id="'+key+'"]')
  const marker = panel.locator('[data-transition-from="B"][data-transition-to="C"][data-timeline-transition="not_contiguous"]')
  const stage = win.locator('.workbench-preview-player__stage:visible')
  const initial = saved()
  const spans = state => state.clips.map(([name,,start,end])=>[name,start,end])
  assert.deepEqual(spans(initial),[['A',0,60],['B',60,120],['C',150,210],['tone',0,270]])
  assert.deepEqual(initial.seams,[seam])
  assert.deepEqual([initial.fps,initial.resolution,initial.aspect],[30,'720p','16:9'])
  proof.initial = spans(initial)
  win.setDefaultTimeout(stationTimeout())
  await expect(win.locator('html')).toHaveAttribute('data-theme','light')
  await expect(marker).toBeVisible()
  await expect(panel.locator('[data-testid="timeline-clip"]')).toHaveCount(4)
  await win.evaluate(()=>{
    const events=window.__gapObservations={up:null,starts:0,cancels:0}
    window.addEventListener('nomi-preview-export',()=>events.starts++)
    window.addEventListener('nomi-preview-export-cancel',()=>events.cancels++)
    window.addEventListener('pointerup',e=>{
      if(e.altKey)events.up={trusted:e.isTrusted,altKey:e.altKey,x:e.clientX,y:e.clientY}
    },true)
  })

  save('trim')
  const first = clip('A')
  await clickOrFail(first,'选中第一镜')
  await expect(first).toHaveAttribute('data-selected','true')
  const original = await first.boundingBox()
  const next = await clip('B').boundingBox()
  assert.ok(original.width>35 && Math.abs(next.x-original.x-original.width-1)<1)
  const handle = first.locator('.workbench-timeline-clip__handle--right')
  const box = await handle.boundingBox()
  const x = Math.floor(box.x+box.width/2), y = Math.floor(box.y+box.height/2)
  const endX = x-Math.round(original.width*0.35)
  await win.mouse.move(x,y)
  assert.ok(await handle.evaluate((el,{x,y})=>el.contains(document.elementFromPoint(x,y)),{x,y}))
  await win.mouse.down()
  try {
    await win.mouse.move(endX,y,{steps:6})
    await expect(first.locator('.workbench-timeline-clip__trim-tag')).toBeVisible()
    await win.keyboard.down('Alt')
    await expect.poll(async()=>Math.abs((await clip('B').boundingBox()).x-next.x)).toBeLessThan(1)
    await expect.poll(async()=>original.width-(await first.boundingBox()).width).toBeGreaterThan(15)
    await win.mouse.up()
  } finally { await win.keyboard.up('Alt') }
  const release=await win.evaluate(()=>window.__gapObservations.up)
  assert.ok(release?.trusted && release.altKey && release.x===endX && release.y===y)
  await expect.poll(()=>saved().clips[0][3],{timeout}).toBeLessThan(60)
  const trimmed = saved(), end = trimmed.clips[0][3]
  assert.ok(Number.isInteger(end) && Math.abs(end-39)<=1)
  const expected=structuredClone(initial)
  expected.clips[0][3]=end
  assert.deepEqual(trimmed,expected)
  proof.trim={release,spans:spans(trimmed)}

  const park = async (locale, left, right, file) => {
    save(file)
    const ruler = panel.locator('.workbench-timeline__ruler-content')
    const axis = await ruler.boundingBox()
    const to = Math.round((left+right)/2)
    await win.mouse.click(to,Math.floor(axis.y+axis.height/2))
    await win.mouse.move(5,5)
    const notice = stage.locator('[data-playhead-notice="gap"]')
    await expect(notice).toBeVisible()
    await expect(notice.locator('span').last()).toHaveText(uiText(locale,'timelinePreview.gapHint'))
    const headBox = await panel.locator('[data-timeline-playhead]').boundingBox()
    const observed = headBox.x+headBox.width/2
    assert.ok(left<observed && observed<right && Math.abs(observed-to)<3)
    const text = await notice.innerText()
    const time = await win.locator('[data-preview-timecode]:visible').innerText()
    await capture(win,file)
    return {left,right,observed,text,time}
  }
  const a=await first.boundingBox(), b=await clip('B').boundingBox()
  assert.ok(Math.abs(b.x-next.x)<1 && b.x-a.x-a.width>15)
  proof.gap=await park('zh-CN',a.x+a.width,b.x,'01-gap')
  assert.deepEqual(saved(),trimmed)
  save('disconnected')
  const prior = await proveProbe(marker,'原有的 B → C 未相接转场，先证实标记存在')
  await clickOrFail(marker,'点失效转场')
  const picker = win.getByRole('dialog',{name:uiText('zh-CN','timelineEditor.transition.pickerTitle'),exact:true})
  const reason = uiText('zh-CN','timelineEditor.transition.reasons.not_contiguous')
  await expect(picker).toContainText(reason)
  await expect(picker.locator('button[aria-pressed],output')).toHaveCount(0)
  const remove = picker.getByRole('button',{name:uiText('zh-CN','timelineEditor.transition.remove'),exact:true})
  await expect(remove).toBeEnabled()
  assert.deepEqual(saved(),trimmed)
  await capture(win,'02-invalid')
  await clickOrFail(remove,'仅删掉 B → C 转场')
  await expectAbsent(marker,{provenBy:prior,message:'失效转场已从当前时间轴删除'})
  await expect(picker).toBeHidden()
  scene.expected={...trimmed,seams:[]}
  await expect.poll(saved,{timeout}).toEqual(scene.expected)
  proof.transition={reason,prior:trimmed.seams,after:saved().seams,spans:spans(saved())}
  await capture(win,'03-removed')

  save('english-dark')
  const dialog = await shell.openSettings(win,{tab:'general'})
  for(const key of ['theme="dark"','locale="en"']){
    const target=dialog.locator('[data-settings-'+key+']')
    await clickOrFail(target,key)
    await expect(target).toHaveAttribute('aria-pressed','true')
  }
  await shell.closeSettings(win)
  await expect(win.locator('html')).toHaveAttribute('data-theme','dark')
  const c=await clip('C').boundingBox(), signal=await clip('tone').boundingBox()
  assert.ok(signal.x+signal.width>c.x+c.width+15)
  proof.tail=await park('en',c.x+c.width,signal.x+signal.width,'04-tail')
  assert.deepEqual(saved(),scene.expected)
  assert.deepEqual(scene.inputs(),proof.inputs)
  save('export-720')
  const top=win.locator('[data-shell-topbar] [data-shell-export]:visible')
  await expect(top).toHaveAttribute('aria-label',uiText('en','timelinePreview.exportMp4'))
  await startPreviewExport(win,'Export one 720p MP4',async card=>{
    await expect(card.locator('[data-export-aspect]')).toHaveCount(1)
    await expect(card.locator('[data-export-aspect="16:9"] input')).toBeChecked()
    const size=card.getByRole('radiogroup',{name:uiText('en','timelinePreview.exportCard.resolution'),exact:true})
    await expect(size.getByRole('radio',{name:'720p',exact:true})).toHaveAttribute('aria-checked','true')
    await expect(size.getByRole('radio',{name:'1080p',exact:true})).toHaveAttribute('aria-checked','false')
    assert.equal(saved().resolution,'720p')
    await capture(win,'05-720p')
  })
  await expect.poll(()=>win.evaluate(()=>window.__gapObservations.starts)).toBe(1)
  await expect(top).toHaveAttribute('data-export-busy','false',{timeout:stationTimeout({operations:5})})
  await expect.poll(()=>scene.status(),{timeout}).toMatch(/^(succeeded|failed|cancelled)$/)
  proof.jobStatus=scene.status()
  save('measure')
  const {jobId,check,sha256,mp4}=job()
  proof.output={jobId,check,sha256}
  assert.ok(check.contentDecoded && check.audioExpected && check.audio==='present')
  assert.ok(check.width===1280 && check.height===720 && Math.abs(check.durationSeconds-9)<0.1)
  const ranges=check.blackRanges
  assert.equal(ranges?.length,3)
  for(const [i,[from,to]] of [[end/30,2],[4,5],[7,9]].entries()){
    assert.ok(Math.abs(ranges[i].startSeconds-from)<0.1 && Math.abs(ranges[i].endSeconds-to)<0.1)
  }
  const {streams}=JSON.parse(media(probe,['-v','error','-protocol_whitelist','file','-show_entries',
    'stream=codec_type,duration,width,height','-of','json',mp4]).toString('utf8'))
  proof.streams=streams
  assert.deepEqual(streams.map(s=>s.codec_type).sort(),['audio','video'])
  assert.ok(streams.every(s=>Math.abs(Number(s.duration)-9)<0.1))
  const videoInfo=streams.find(s=>s.codec_type==='video')
  assert.equal(videoInfo.width,1280)
  assert.equal(videoInfo.height,720)
  const input=['-nostdin','-v','error','-xerror','-protocol_whitelist','file','-i',mp4]
  const luma=media(ffmpeg,[...input,'-map','0:v:0','-vf','fps=10,scale=8:8:flags=area,format=gray','-f','rawvideo','-'])
  const pcm=media(ffmpeg,[...input,'-ss','8','-t','0.2','-map','0:a:0','-ac','1','-ar','48000','-f','s16le','-'])
  assert.ok(pcm.length>=18000 && luma.length>=88*64)
  let peak=0
  for(let i=0;i<pcm.length;i+=2)peak=Math.max(peak,Math.abs(pcm.readInt16LE(i)))
  const samples=[5,16,30,45,60,80].map(i=>{
    const pixels=luma.subarray(i*64,i*64+64)
    return {time:i/10,min:Math.min(...pixels),max:Math.max(...pixels)}
  })
  proof.decode={samples,peakAt8s:peak}
  assert.ok(peak>128 && samples.every(({min,max},i)=>i%2?max<=24:min>45))

  save('player')
  const tasks=win.locator('[data-nomi-right-panel="tasks"]')
  if(!await tasks.isVisible())await clickOrFail(win.locator('[data-task-center-trigger]:visible'),'Open tasks')
  assert.match(jobId,/^[a-z0-9_-]+$/i)
  const row=tasks.locator('[data-task-id="export-job:'+jobId+'"][data-task-group="done"]')
  const play=row.locator('[data-task-action="play_export_output"]')
  await expect(play).toHaveText(uiText('en','taskCenter.exportJob.revealOutput'))
  await capture(win,'06-finished')
  await clickOrFail(play,'View this completed export')
  const player=win.locator('[data-asset-preview-dialog]')
  const video=player.locator('video')
  const positions=player.locator('[data-export-markers] button')
  await expect(positions).toHaveCount(3)
  const labels=await positions.allInnerTexts()
  const rounded=t=>Math.round(t*100)/100
  assert.deepEqual(labels,ranges.map(r=>uiTextWith('en','timelinePreview.exportCheck.blackRange',
    {from:rounded(r.startSeconds),to:rounded(r.endSeconds)})))
  const url='nomi-local://asset/'+[id,'exports',path.basename(mp4)].map(encodeURIComponent).join('/')
  const playback=()=>video.evaluate((v,url)=>({same:v.currentSrc===url,time:v.currentTime,ended:v.ended,
    ready:v.readyState,seeking:v.seeking,error:v.error?.code??0,frames:v.getVideoPlaybackQuality().totalVideoFrames}),url)
  await expect.poll(playback,{timeout}).toMatchObject({same:true,ended:true,error:0})
  const beforeSeek=await playback()
  assert.ok(beforeSeek.frames>0 && Math.abs(beforeSeek.time-9)<0.1)
  await capture(win,'07-ended')
  save('seek-tail')
  await clickOrFail(positions.nth(2),'Seek to the measured black tail')
  await expect.poll(async()=>{
    const p=await playback()
    return p.same && !p.error && !p.seeking && !p.ended && p.ready>=2 && Math.abs(p.time-ranges[2].startSeconds)<0.1
  }).toBe(true)
  proof.player={labels,beforeSeek,afterSeek:await playback()}
  await capture(win,'08-located')
  await win.keyboard.press('Escape')
  await expect(player).toBeHidden()
  await expect(play).toBeVisible()
  proof.events=await win.evaluate(()=>window.__gapObservations)
  assert.deepEqual(proof.events,{up:release,starts:1,cancels:0})
  verifySaved(scene)
  assert.equal(proof.captures.length,8)
  fs.copyFileSync(mp4,path.join(output,'tail-720p.mp4'),fs.constants.COPYFILE_EXCL)
  assert.equal(digest(fs.readFileSync(path.join(output,'tail-720p.mp4'))),sha256)
}

let session, world, page
let success=false
try {
  if(presetsOnly)save('preset-helper')
  const presets=presetsOnly?await import("./layout-preset-samples.mjs"):null
  if(ordinaryOnly)save('ordinary-helper')
  const ordinary=ordinaryOnly?await import('./ordinary-trim.mjs'):null
  save('fixture')
  sink=await refusalSink()
  const scene=ordinaryOnly?ordinary.ordinarySample({tmp,read,digest,buildWorld,proof}):presetsOnly?presets.presetSample({seed,tmp,read,digest,buildWorld,proof}):timelineOnly?timelineSample():setup()
  world=scene.world
  save('launch')
  session=await launchNomiApp({
    name:ordinaryOnly?'ordinary-trim':presetsOnly?'layout-read-proof':timelineOnly?'gap-tail-proof':'region-dock-proof', world, isolate:true, syntheticCredentialStorage:true,
    viewportSize:proof.viewport, initialLocalStorage:{...initialPreferences({locale:'zh-CN',theme:'light'}),...(presetsOnly?{__nomiE2E:'1'}:{})},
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
  if(presetsOnly)await presets.inspectPresets(scene,{
    session,open:async(win,key)=>(page=await open({app:session.app,win},key)),proof,save,capture,
    shell,requireLiveWin,helper,clickOrFail,expect,timeout,
  })
  else {
    page=await open(session)
    if(ordinaryOnly)await ordinary.inspectOrdinary(page,scene,{old:head===beforeTrim,proof,save,capture,shell,clickOrFail,expect,timeout})
    else if(timelineOnly)await inspectTimeline(page,scene)
    else await inspect(page,scene.card)
  }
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
