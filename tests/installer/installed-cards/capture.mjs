import process from 'node:process'
import console from 'node:console'
import { Buffer } from 'node:buffer'
// Browser globals are evaluated inside the active Playwright page.
/* global Blob, atob, createImageBitmap, document, innerHeight, innerWidth, window */
// Use the project's own world, application, runtime loopback, UI and export drivers.
// The only synthetic bits are the starting scene and the assistant's three local protocol replies.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {verifyFilms} from './verify-films.mjs'

const shots={
  2:'b17803e98673c5c4463ed59df74cb21df31e6874de5056a56a5f5abc530b5a56',
  5:'db96d76df87d88863e9b6dd9497027cba9471735fb3cd530f26cf0bbb4f127fa',
  7:'69e46de40c787abb09af2574d145d4c11fc735b063d0f50b1d373658156186a9'
}
export async function capture(ctx){
  const {receipt,repo,base,guard,require,ux,executablePath,asar,locale,evidence,regular,under,digest,sha}=ctx
  const assistant=receipt.card==='assistant-edit'
  const zh=locale==='zh-CN'
  const {launchNomiApp}=await ux('_launchApp')
  const {buildWorld}=await ux('_world')
  const {expect,clickOrFail,waitForVisualQuiescence}=await ux('_assert')
  const shell=await ux('_shell')
  const {uiText}=await ux('full-walk/invariants')
  const {stationTimeout}=await ux('_station-budget')
  const {makeTempDir}=await import(pathToFileURL(path.join(repo,'scripts/_test-temp.mjs')))
  const ts=f=>require('tsx/cjs/api').require(path.join(repo,'src/workbench/timeline',f+'.ts'),import.meta.url)
  const {loadTimeline}=ts('kernel/timelineSavedForm')
  const framing=ts('clipFraming')
  const timeout=stationTimeout({operations:4})
  const story=assistant?[2,7,5]:[2,5,7]
  const labels=zh?{2:'初次相遇',5:'产品镜头',7:'一起看日落'}:{2:'First encounter',5:'Product shot',7:'Sunset together'}
  const projectId='robot-film'
  const projectName=zh?'小机器人的一天':'A day with a little robot'
  const scene=story.map((number,i)=>{
    const file='shot-'+number+'.jpg'
    const title=String(i+1).padStart(2,'0')+' · '+labels[number]
    const url='nomi-local://asset/'+projectId+'/assets/imported/'+file
    return {number,file,title,url,id:'clip-'+(i+1),sourceNodeId:'shot-'+number}
  })
  const nodes=scene.map((s,i)=>({id:s.sourceNodeId,kind:'image',title:s.title,categoryId:'shots',status:'success',prompt:'',
    position:{x:i*500,y:0},size:{width:432,height:243},references:[],history:[],meta:{source:'asset-upload'},
    result:{id:'plate-'+s.number,type:'image',url:s.url,thumbnailUrl:s.url,createdAt:i+1}}))
  const clips=scene.map((s,i)=>({id:s.id,type:'image',sourceNodeId:s.sourceNodeId,label:s.title,url:s.url,thumbnailUrl:s.url,
    startFrame:i*120,endFrame:(i+1)*120,frameCount:120,sourceAspectRatio:16/9,offsetStartFrame:0,offsetEndFrame:0}))
  const timeline={version:1,fps:30,aspect:'16:9',scale:1,playheadFrame:0,transitions:[],textClips:[],
    tracks:['image','video','audio'].map(type=>({id:type+'Track',type,label:type,clips:type==='image'?clips:[]}))}
  const rootDir=makeTempDir('nomi-c23-')
  under(evidence('tmp'),rootDir)
  const world=buildWorld({rootDir,builtinSeeds:false,projects:[{id:projectId,name:projectName,payload:{timeline,
    generationCanvas:{nodes,edges:[],groups:[],selectedNodeIds:[],canvasZoom:1,canvasPan:{x:0,y:0}}}}]})
  const folder=under(rootDir,world.projects[0].lastKnownRootPath)
  assert.equal(world.projects[0].id,projectId)
  assert.equal(fs.realpathSync(folder),folder)
  const imported=path.join(folder,'assets','imported')
  fs.mkdirSync(imported,{recursive:true})
  const media=scene.map(s=>{
    const source=regular(path.join(repo,'resources/onboarding-demo',s.file))
    const dest=path.join(imported,s.file)
    assert.equal(digest(source),shots[s.number])
    const bundled=require('@electron/asar').extractFile(asar,path.join('resources','onboarding-demo',s.file))
    assert.equal(sha(bundled),shots[s.number])
    fs.copyFileSync(source,dest,fs.constants.COPYFILE_EXCL)
    assert.equal(digest(regular(dest)),shots[s.number])
    return dest
  })
  receipt.scene=scene.map(({id,number,title,file})=>({id,title,file,sha256:shots[number]}))
  const jsonl=p=>fs.readFileSync(evidence(p),'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line))
  function checkNetwork(){
    const lines=jsonl('network.jsonl')
    const loaded=lines.find(l=>l.kind==='guard-loaded'&&l.processType==='browser')
    for(const layer of ['fetch','http','https','socket','chromium'])assert(loaded?.layers.includes(layer),'Guard did not load '+layer)
    receipt.network={layers:loaded.layers,blocked:lines.filter(l=>l.kind==='blocked').length,
      forbiddenEvents:lines.filter(l=>l.kind.startsWith('allowed-')||['redirected','guard-error'].includes(l.kind)).length}
    assert.deepEqual([...new Set(lines.map(l=>l.kind))],['guard-loaded'],'Unexpected network action')
  }
  let fixture,session,win,actionsComplete=false
  const advance=s=>{guard();receipt.stage=s;console.log(receipt.locale,receipt.card,s)}
  const capture=async(name,promote=false)=>{
    guard()
    await win.mouse.move(7,7)
    await waitForVisualQuiescence(win)
    await win.evaluate(()=>document.fonts.ready.then(()=>true))
    assert.deepEqual(await win.evaluate(()=>[innerWidth,innerHeight]),[1440,900])
    const png=await win.screenshot({path:evidence(name+'.png')})
    receipt.shots??=[]
    receipt.shots.push({name,sha256:sha(png)})
    if(promote){
      const cdp=await win.context().newCDPSession(win)
      try{
        const {data}=await cdp.send('Page.captureScreenshot',{format:'webp',quality:94,fromSurface:true})
        const bytes=Buffer.from(data,'base64')
        assert(bytes.length>0&&bytes.length<600000)
        assert.equal(bytes.subarray(8,12).toString('ascii'),'WEBP')
        const px=await win.evaluate(async raw=>{
          const image=await createImageBitmap(new Blob([Uint8Array.from(atob(raw),ch=>ch.charCodeAt(0))],{type:'image/webp'}))
          const size=[image.width,image.height];image.close();return size
        },data)
        assert.deepEqual(px,[1440,900])
        fs.writeFileSync(evidence(name+'.webp'),bytes,{flag:'wx'})
        receipt.capture={name,sha256:sha(bytes),bytes:bytes.length,pixels:px}
      }finally{await cdp.detach()}
    }
  }
  const state=async()=>{
    const raw=await win.evaluate(id=>window.nomiDesktop.projects.readAsync(id),projectId)
    assert.equal(raw?.id,projectId)
    assert.equal(fs.realpathSync.native(raw.lastKnownRootPath),fs.realpathSync.native(folder))
    const saved=raw?.payload?.timeline??raw?.timeline
    assert(saved?.tracks)
    const t=loadTimeline(saved).timeline
    assert.equal(t.fps,30)
    const images=t.tracks.flatMap(x=>x.clips).sort((x,y)=>x.startFrame-y.startFrame)
    assert.equal(images.length,3)
    const sequence=images.map(x=>{
      const src=scene.find(s=>s.id===x.id)
      assert(x.type==='image'&&src&&src.url===x.url&&x.sourceNodeId===src.sourceNodeId)
      return [x.id,x.startFrame,x.endFrame]
    })
    const focus=images.find(x=>x.id===clips[1].id)
    return {sequence,aspects:t.aspects,view:t.viewAspect,wide:framing.resolveClipFraming(focus,'16:9'),tall:framing.resolveClipFraming(focus,'9:16'),
      frames:images.map(x=>({'16:9':framing.resolveClipFraming(x,'16:9'),'9:16':framing.resolveClipFraming(x,'9:16')}))}
  }
  const order=indices=>indices.map((i,j)=>[clips[i].id,j*120,j*120+120])
  const waitOrder=async indices=>{
    await expect.poll(async()=>(await state()).sequence,{timeout}).toEqual(order(indices))
    const items=win.locator('.workbench-preview .workbench-timeline [data-testid="timeline-clip"]')
    await expect.poll(async()=>items.evaluateAll(nodes=>nodes.filter(x=>x.getBoundingClientRect().width>0)
      .sort((a,b)=>a.getBoundingClientRect().x-b.getBoundingClientRect().x).map(x=>x.dataset.clipId)),{timeout}).toEqual(indices.map(i=>clips[i].id))
    return state()
  }
  try{
    advance('prepare')
    if(assistant){
      const {createAgentRuntimeFixture}=await ux('agent-runtime-fixture')
      fixture=await createAgentRuntimeFixture({rootDir:repo,settingsDir:world.settingsDir,locale,generationProvider:'loopback',seedApimartKey:false})
      assert.match(fixture.baseURL,/^http:\/\/127\.0\.0\.1:\d+$/)
    }
    advance('launch')
    session=await launchNomiApp({
      name:'cards-'+receipt.card,world,isolate:true,syntheticCredentialStorage:true,executablePath,viewportSize:{width:1440,height:900},
      initialLocalStorage:{'nomi:locale:v1':locale,'nomi-color-scheme':'light','nomi:splash:v1':'seen',
        'nomi:journey-tour:v1':'seen','nomi:canvas-gesture-hint:v1':'seen'},
      mainRequire:[path.join(repo,'scripts/walkthrough-network-guard.cjs'),path.join(base,'observe.cjs')],
      args:['--force-device-scale-factor=1','--no-proxy-server','--disable-background-networking','--disable-sync','--disable-component-update',
        '--disable-quic','--mute-audio','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],
      env:{NOMI_DISABLE_AUTO_UPDATE:'1',NOMI_MCP_HTTP_PORT:'0',NOMI_WALK_ALLOW_ORIGINS:'',NOMI_E2E_PRODUCTION_FIXTURE:'0',
        NOMI_TEST_NETWORK_GUARD:'1',NOMI_TEST_NETWORK_FIXTURE_ORIGINS:'',NOMI_WALK_NET_LOG:evidence('network.jsonl'),
        NOMI_CARDS_LIFECYCLE:evidence('lifecycle.jsonl'),NO_PROXY:'127.0.0.1,localhost',
        NOMI_LAB_TRUSTED_PRIVATE_ORIGINS:''}
    })
    const app=session.app
    const child=app.process()
    win=session.win
    const actual=await app.evaluate(({app})=>({pid:process.pid,parent:process.ppid,exe:process.execPath,
      appPath:app.getAppPath(),version:app.getVersion(),packaged:app.isPackaged,user:app.getPath('userData'),
      quiet:!!globalThis.__nomiQuietWalk,fixture:process.env.NOMI_WALK_CREDENTIAL_SOURCE==='synthetic',packagedFixture:process.env.NOMI_E2E_PACKAGED_FIXTURE==='1'}))
    assert(actual.quiet&&actual.fixture&&!actual.packagedFixture)
    assert(actual.pid===child.pid||(actual.parent===child.pid&&/cmd[.]exe$/i.test(child.spawnfile)))
    assert.equal(actual.version,receipt.version)
    assert.equal(actual.packaged,true)
    assert.equal(fs.realpathSync(actual.user),world.userDataDir)
    assert.equal(fs.realpathSync(actual.exe).toLowerCase(),executablePath.toLowerCase())
    assert.equal(fs.realpathSync(actual.appPath).toLowerCase(),asar.toLowerCase())
    receipt.pid=actual.pid;receipt.isPackaged=actual.packaged
    checkNetwork()
    advance('open')
    await win.waitForURL(/^file:/,{timeout})
    const card=win.locator('[data-project-card="true"]').filter({hasText:projectName}).first()
    await expect(card).toBeVisible({timeout});await card.hover()
    await clickOrFail(card.getByRole('button',{name:/继续创作|Continue/}).first(),'Open the new isolated film')
    await expect.poll(()=>app.windows().some(w=>!w.isClosed()&&/[?&]projectId=robot-film(?:&|$)/.test(w.url())),{timeout}).toBe(true)
    win=app.windows().find(w=>!w.isClosed()&&/[?&]projectId=robot-film(?:&|$)/.test(w.url()))
    await win.waitForLoadState('domcontentloaded')
    if(win!==session.win){
      const size={width:1440,height:900}
      const host=await app.browserWindow(win)
      await host.evaluate((window,desired)=>window.setContentSize(desired.width,desired.height),size)
      await win.setViewportSize(size)
    }
    await shell.switchWorkspace(win,'preview')
    const stage=win.locator('.workbench-preview-player__stage[data-has-media="true"]:visible').first()
    await expect(stage).toBeVisible({timeout})
    receipt.initial=await waitOrder([0,1,2])
    assert.deepEqual(receipt.initial.aspects,['16:9'])
    const data={...ctx,fixture,win,advance,expect,clickOrFail,capture,state,waitOrder,shell,uiText,zh,scene,clips,stage,timeout,stationTimeout,framing,folder,media,waitForVisualQuiescence}
    if(assistant)await moveAndUndo(data)
    else await exportTwo(data)
    for(const [i,file] of media.entries())assert.equal(digest(regular(file)),receipt.scene[i].sha256)
    checkNetwork()
    actionsComplete=true
  }finally{
    try{
      if(session){
        const child=session.app.process()
        await session.shutdown()
        const events=jsonl('lifecycle.jsonl')
        receipt.cleanExit=child.exitCode===0&&!child.signalCode&&events.some(e=>e.pid===receipt.pid&&e.event==='quit'&&e.code===0)
        assert(events.some(e=>e.pid===receipt.pid&&e.event==='isolated'))
        assert(receipt.cleanExit&&!events.some(e=>['foreground','clipboard-blocked','unexpected-dialog'].includes(e.event)))
        checkNetwork()
      }
    }finally{
      try{
        if(fixture){
          await fixture.close()
          receipt.protocol=Object.fromEntries(['requests','images','videos','speeches','transcriptions','uploads','unexpected','modelListProbes','balanceProbes','accountBalanceProbes']
            .map(k=>[k,fixture[k].length]))
          if(actionsComplete){fixture.assertClean();assert.equal(receipt.protocol.requests,3)}
          for(const k of ['images','videos','speeches','transcriptions','uploads'])assert.equal(receipt.protocol[k],0,k)
        }
      }finally{world.cleanup()}
    }
  }
}

async function moveAndUndo({advance,fixture,win,expect,clickOrFail,capture,waitOrder,shell,uiText,zh,scene,clips,timeout,locale,receipt,ux,sha}){
  const {FIXTURE_TEXT_MODEL_LABEL,flattenRequestText}=await ux('agent-runtime-fixture')
  const {PREVIEW_PANEL,COMPOSER_INPUT,APPROVAL_CARD,chooseAssistantModel,hasToolResult,recorded,toolNames,sendPreview}=await ux('agent-runtime-walk-support')
  const prompt=zh?'把产品镜头挪到最前面':'Move the product shot to the very beginning.'
  const last=clips[2],first=clips[0]
  const label=zh?FIXTURE_TEXT_MODEL_LABEL:'Fixture Text'
  const readId='read-shot-order',editId='move-product-shot'
  const pick=(body,id)=>{
    const entry=body.messages.find(m=>m.role==='tool'&&m.tool_call_id===id)
    assert(entry)
    return typeof entry.content==='string'?entry.content:JSON.stringify(entry.content)
  }
  receipt.assistant={prompt,model:label,provider:'isolated scripted fixture',applied:false,undo:false}
  const agent=win.locator(PREVIEW_PANEL)
  advance('open-chat')
  await shell.ensureAgentPanelOpen(win)
  await expect(agent.locator(COMPOSER_INPUT)).toBeVisible({timeout})
  await chooseAssistantModel(win,label,PREVIEW_PANEL)
  const readCall=fixture.expectText({label:'read-before-moving',
    match:b=>flattenRequestText(b).includes(prompt)&&!hasToolResult(b,readId),
    reply:{type:'tool',id:readId,name:'read_timeline',args:{}}})
  const moveCall=fixture.expectText({label:'move-product-shot',
    match:b=>hasToolResult(b,readId)&&!hasToolResult(b,editId),reply:{type:'hold'}})
  const done=fixture.expectText({label:'move-tool-receipt',match:b=>hasToolResult(b,editId),reply:{type:'hold'}})
  await capture('before')
  advance('read-live-timeline')
  await sendPreview(win,prompt)
  const request=await recorded(readCall.received,'loopback read_timeline')
  for(const tool of ['read_timeline','move_clips','undo'])assert(toolNames(request.body).includes(tool),tool)
  const input=pick((await recorded(moveCall.received,'live clip ids')).body,readId)
  for(const s of scene)assert(input.includes(s.id),'read_timeline did not return '+s.id)
  assert(input.includes(last.label),'The last shot was not identified as the product shot')
  receipt.assistant.readHash=sha(input)
  advance('apply-one-move')
  const args={moves:[{clipId:last.id,beforeClipId:first.id}]}
  receipt.assistant.tool={name:'move_clips',args}
  moveCall.release({type:'tool',id:editId,name:'move_clips',args})
  const edited=pick((await recorded(done.received,'applied move_clips receipt')).body,editId)
  assert(/"applied"\s*:\s*true/.test(edited)&&edited.includes('The timeline edit is applied'),'No applied tool receipt')
  receipt.assistant.applied=true
  receipt.assistant.resultHash=sha(edited)
  const note=zh?'本地剪辑演练。':'Local editing rehearsal.'
  done.release({type:'text',text:note})
  receipt.moved=await waitOrder([2,0,1])
  await expect(win.locator(APPROVAL_CARD+':visible')).toHaveCount(0)
  const editing=win.locator('#editing-surface-assistant')
  const inspectorUndo=agent.locator('[data-v4-changes-undo]')
  const close=agent.locator('[data-inspector-close]')
  if(await close.isVisible()){
    await expect(inspectorUndo).toBeVisible({timeout})
    await clickOrFail(close,'Back to the chat')
  }
  await expect(editing).toHaveAttribute('data-editing-side','chat',{timeout})
  await expect(agent).toContainText(note,{timeout})
  const entry=agent.locator('[data-v4-block="tool"]:visible').filter({has:win.locator('[data-v4-receipt-view]')})
  await expect(entry).toHaveCount(1,{timeout})
  const undo=entry.getByRole('button',{name:uiText(locale,'common.undo'),exact:true})
  await expect(undo).toBeVisible()
  if(await entry.evaluate(e=>e.tagName==='DETAILS'&&!e.open))await clickOrFail(entry.locator('summary').first(),'Review the actual changes')
  const changed=entry.locator('li:visible')
  await expect(changed.first()).toBeVisible({timeout})
  const details=(await changed.allTextContents()).map(x=>x.trim())
  assert(details.some(x=>x.includes(zh?'产品镜头':'Product shot')))
  receipt.assistant.changeCount=details.length
  await expect(agent).toContainText(prompt)
  await capture('assistant-edit',true)
  advance('review-one-undo')
  await clickOrFail(entry.locator('[data-v4-receipt-view]'),'View edit on the timeline')
  await expect(win.locator('.workbench-preview [data-plan-preview-band][data-plan-preview-clip-id="'+last.id+'"]').first()).toBeVisible({timeout})
  await expect(inspectorUndo).toBeVisible({timeout})
  await capture('review')
  await clickOrFail(inspectorUndo,'Undo once')
  receipt.undone=await waitOrder([0,1,2])
  assert.deepEqual(receipt.undone.sequence,receipt.initial.sequence)
  assert.deepEqual(receipt.undone.frames,receipt.initial.frames)
  const undone=uiText(locale,'agentPanelV4.receiptUndone')
  await expect(agent).toContainText(undone,{timeout})
  await capture('undone')
  receipt.assistant.undo=true
}

async function exportTwo(ctx){
  const {receipt,win,advance,expect,clickOrFail,capture,state,waitOrder,uiText,locale,clips,stage,timeout,stationTimeout,folder,ux,waitForVisualQuiescence}=ctx
  const {startPreviewExport}=await ux('_previewExport')
  const wide='16:9',tall='9:16'
  const focus=win.locator('.workbench-preview .workbench-timeline [data-clip-id="'+clips[1].id+'"]')
  const ready=async aspect=>{
    await expect(stage).toHaveAttribute('data-aspect-ratio',aspect,{timeout})
    await win.evaluate(async()=>{
      await document.fonts.ready
      await Promise.all([...document.querySelectorAll('.workbench-preview-player__stage img,[data-export-aspect] img')].map(img=>img.decode()))
    })
  }
  const view=async aspect=>{
    const button=win.locator('[data-aspect-view="'+aspect+'"]:visible')
    if(!await button.isVisible())await clickOrFail(win.locator('[data-aspect-pill]:visible'),'Select active aspect')
    await clickOrFail(button,'View '+aspect)
    await ready(aspect)
  }
  advance('open-portrait')
  const collapseSources=win.locator('[data-preview-source-collapse]:visible')
  if(await collapseSources.isVisible())await clickOrFail(collapseSources,'Collapse sources')
  await ready(wide)
  await clickOrFail(focus,'Select the middle product shot')
  await expect(focus).toHaveAttribute('data-selected','true')
  await expect.poll(()=>stage.locator('img').evaluateAll(images=>images.some(i=>decodeURIComponent(i.currentSrc).includes('shot-5.jpg')&&i.naturalWidth===720&&i.naturalHeight===405)),{timeout}).toBe(true)
  await clickOrFail(win.locator('[data-aspect-pill]:visible'),'Aspect chooser')
  await clickOrFail(win.locator('[data-aspect="9:16"]:visible'),'Add portrait without dropping landscape')
  await ready(tall)
  const entry=win.locator('[data-shell-topbar] [data-shell-nomi-entry]')
  if(await entry.getAttribute('aria-pressed')==='false')await clickOrFail(entry,'Show the inspector')
  await expect(win.locator('[data-testid="preview-inspector-object"]:visible')).toBeVisible({timeout})
  const fill=win.getByRole('radio',{name:uiText(locale,'timelinePreview.previewInspector.barsOff'),exact:true})
  await clickOrFail(fill,'Fill the portrait frame')
  const size=win.locator('[data-testid="editing-surface-assistant"] input[inputmode="numeric"][aria-label]:visible')
  await size.fill('112');await size.press('Enter')
  await expect.poll(async()=>{const t=await state();return [t.aspects,t.tall.fit,t.tall.scale,t.wide]},{timeout})
    .toEqual([[wide,tall],'cover',1.12,receipt.initial.wide])
  await clickOrFail(entry,'Collapse the right dock')
  await expect(win.locator('[data-assistant-pane]:visible')).toHaveCount(0)
  await view(wide)
  await capture('wide')
  await view(tall)
  await capture('portrait-before')
  advance('pan-portrait-only')
  const box=await stage.boundingBox()
  assert(box&&box.width>100&&box.height>200&&Math.abs(box.width/box.height-9/16)<.02)
  const x=box.x+box.width*.43,y=box.y+box.height*.44
  await win.mouse.move(x,y);await win.mouse.down()
  try{await win.mouse.move(x+box.width*.048,y+box.height*.019,{steps:14})}finally{await win.mouse.up()}
  await expect.poll(async()=>{const t=await state();return t.tall.offsetX>.04&&t.tall.offsetY>.01},{timeout}).toBe(true)
  receipt.reframed=await waitOrder([0,1,2])
  const t=receipt.reframed
  assert.deepEqual(t.wide,receipt.initial.wide)
  assert.deepEqual(t.aspects,[wide,tall])
  assert.equal(t.tall.fit,'cover');assert.equal(t.tall.scale,1.12)
  assert(Math.max(Math.abs(t.tall.offsetX),Math.abs(t.tall.offsetY))<(t.tall.scale-1)/2)
  for(const index of [0,2])assert.deepEqual(t.frames[index],receipt.initial.frames[index])
  await capture('portrait-after')
  await view(wide);await capture('wide-after')
  assert.deepEqual((await state()).wide,receipt.initial.wide)
  await view(tall)
  const exportsDir=path.join(folder,'exports')
  const jobsDir=path.join(folder,'.nomi','jobs')
  const films=()=>fs.existsSync(exportsDir)?fs.readdirSync(exportsDir).filter(n=>/\.mp4$/i.test(n)):[]
  const jobs=()=>fs.existsSync(jobsDir)?fs.readdirSync(jobsDir,{recursive:true}).filter(n=>n.endsWith('job.json')).map(n=>ctx.read(ctx.regular(path.join(jobsDir,n)))):[]
  assert.equal(jobs().length,0);assert.equal(films().length,0)
  // Restore the real right dock so the export popover leaves the portrait unobscured.
  advance('export-layout')
  if(await entry.getAttribute('aria-pressed')==='false')await clickOrFail(entry,'Restore the right dock')
  await expect(win.locator('[data-assistant-pane]:visible')).toBeVisible({timeout})
  await ready(tall)
  advance('export-dialog')
  await startPreviewExport(win,'Export both formats once',async card=>{
    await clickOrFail(card.getByRole('radio',{name:'720p',exact:true}),'Select 720p')
    await expect(card.getByRole('radio',{name:'720p',exact:true})).toHaveAttribute('aria-checked','true')
    await ready(tall)
    const rows=card.locator('[data-export-aspect]')
    await expect(rows).toHaveCount(2)
    receipt.rows=await rows.evaluateAll(nodes=>nodes.map(el=>({aspect:el.dataset.exportAspect,checked:el.querySelector('input')?.checked,
      images:[...el.querySelectorAll('img')].map(i=>[i.naturalWidth,i.naturalHeight])})))
    assert.deepEqual(receipt.rows.map(x=>x.aspect),[wide,tall])
    assert(receipt.rows.every(r=>r.checked&&r.images.some(([w,h])=>w===720&&h===405)))
    const start=card.locator('[data-export-start]')
    await expect(start).toBeEnabled()
    receipt.action=(await start.innerText()).trim()
    assert(receipt.action.includes('2'))
    await waitForVisualQuiescence(win)
    const [s,b]=await Promise.all([stage.boundingBox(),card.boundingBox()])
    receipt.geometry={stage:s,popover:b}
    assert(b&&s&&b.x>=s.x+s.width&&b.y+b.height<=900,'The export popover must leave the portrait visible')
    await capture('framing',true)
    advance('export-two-files')
  })
  await expect.poll(()=>{
    const records=jobs()
    if(records.some(j=>['failed','cancelled'].includes(j.status)))return 'terminal-error'
    return records.length===2&&records.every(j=>j.status==='succeeded')&&films().length===2?'done':'pending'
  },{timeout:stationTimeout({operations:12})}).not.toBe('pending')
  receipt.jobs=jobs().map(j=>j.status)
  assert.deepEqual(receipt.jobs,['succeeded','succeeded'])
  assert.equal(films().length,2)
  await expect(win.locator('[data-shell-export][data-export-busy="false"]').first()).toBeVisible({timeout})
  await capture('completed')
  advance('decode-both-films')
  const results=films().map(name=>ctx.regular(ctx.under(exportsDir,path.join(exportsDir,name))))
  receipt.films=verifyFilms(ctx,results,t.frames)
  const post=await waitOrder([0,1,2])
  assert.deepEqual(post.frames,t.frames);assert.deepEqual(post.aspects,t.aspects)
}
