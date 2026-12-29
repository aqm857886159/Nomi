// Two stills from the edge fixture, no model, no audio and no export.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {crc32,deflateSync} from 'node:zlib'

const id = 'seam-preview-391'
export function ordinarySample({buildWorld,tmp,read,digest,proof}) {
  const projectId=id, heroId='before-upload', title='接缝预览'
  const result={id:'baseline-still',type:'image',versionNo:1,createdAt:1700000000000,
    url:'nomi-local://asset/'+projectId+'/assets/generated/swatches.png',previewState:'source'}
  // Retain the two original source identities, labels and frame windows.
  const hero={id:heroId,title,kind:'image',categoryId:'shots',shotIndex:1,renderKind:'shot-frame',position:{x:-169,y:-226},size:{width:339,height:452},
    prompt:'',references:[],meta:{size:'3:4',imageWidth:384,imageHeight:512,imageAspectRatio:0.75},result,history:[result],resultVersionMax:1,status:'success',runs:[]}
  const candidateResult={...result,id:'candidate-image',url:'nomi-local://asset/'+projectId+'/assets/generated/candidate.png'}
  const candidate={...hero,id:'candidate',title:'夜间站台',shotIndex:2,position:{x:200,y:-226},result:candidateResult,history:[candidateResult]}
  const clip={id:'static',sourceNodeId:heroId,type:'image',label:title,url:result.url,
    startFrame:0,endFrame:60,frameCount:60,offsetStartFrame:0,offsetEndFrame:0}
  const following={...clip,id:'following',sourceNodeId:'candidate',label:candidate.title,url:candidateResult.url,startFrame:60,endFrame:120}
  const payload={
    generationCanvas:{nodes:[hero,candidate],edges:[],groups:[],selectedNodeIds:[],canvasZoom:1,canvasPan:{x:0,y:0}},
    timeline:{version:1,fps:30,scale:1,playheadFrame:0,textClips:[],transitions:[],
      tracks:['image','video','audio'].map(type=>({id:type+'Track',type,label:type,clips:type==='image'?[clip,following]:[]}))}
  }
  const world=buildWorld({rootDir:path.join(tmp,'ordinary'),builtinSeeds:false,projects:[{id,name:title,payload}]})
  const folder=fs.realpathSync(world.projects[0].lastKnownRootPath)
  assert.equal(path.dirname(folder),fs.realpathSync(world.projectsDir))
  assert.ok(folder.startsWith(fs.realpathSync(tmp)+path.sep))
  const assets=path.join(folder,'assets/generated')
  fs.mkdirSync(assets,{recursive:true})
  assert.equal(fs.realpathSync(assets),assets)
  const files=['swatches.png','candidate.png'].map(name=>path.join(assets,name))
  files.forEach((file,i)=>fs.writeFileSync(file,swatches(i*2),{flag:'wx'}))
  const inputs=()=>files.map(file=>digest(fs.readFileSync(file)))
  proof.inputs=inputs()
  assert.deepEqual(proof.inputs,[
    '38dcbedac7ee5a2c0211dada5d4f69f23f8af6dbdfed244d12d2ec1e9575a3d3',
    '1e8aae8e45ee82185dd54eb6dfc7b066a594ac1ab75e712bfa349d737d2284fb',
  ])
  const saved=()=>{
    const project=read(path.join(folder,'.nomi/project.json'))
    assert.equal(project.id,id)
    const t=project.payload.timeline
    const clips=t.tracks.flatMap(row=>row.clips)
    return {fps:t.fps,text:t.textClips,seams:t.transitions??[],clips:clips.map(c=>({
      id:c.id,source:c.sourceNodeId,url:c.url,type:c.type,start:c.startFrame,end:c.endFrame,
      frames:c.frameCount,offsets:[c.offsetStartFrame,c.offsetEndFrame],
    }))}
  }
  const baseline=saved()
  assert.deepEqual(baseline,{fps:30,text:[],seams:[],clips:[clip,following].map(c=>({
    id:c.id,source:c.sourceNodeId,url:c.url,type:'image',start:c.startFrame,end:c.endFrame,frames:60,offsets:[0,0],
  }))})
  proof.baseline=baseline
  return {world,saved,baseline,inputs}
}

function swatches(variant=0){
  const w=384+variant*24,h=512+variant*32
  const u32=n=>{const b=Buffer.alloc(4); b.writeUInt32BE(n); return b}
  const chunk=(name,data)=>{
    const body=Buffer.concat([Buffer.from(name),data])
    return Buffer.concat([u32(data.length),body,u32(crc32(body))])
  }
  const scan=Buffer.alloc(h*(3*w+1))
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const p=y*(3*w+1)+1+x*3
    const r=Math.hypot(x-w/2,y-h*.44)
    const corner=Math.hypot(Math.min(x,w-1-x)-28,Math.min(y,h-1-y)-28)<12
    const rgb=variant && x < w/2 ? [37+variant*50,108,167] : corner?[175,69,27]:r<115?[236,150,98]:r<205?[41,92,107]:
      y>h*.78?[113,164,176]:[247-y*.04,241-y*.02,225]
    for(let k=0;k<3;k++)scan[p+k]=rgb[k]
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.concat([u32(w),u32(h),Buffer.from([8,2,0,0,0])])),
    chunk('IDAT',deflateSync(scan)),chunk('IEND',Buffer.alloc(0))])
}

// Real DOM input only. The capture listener records the complete gesture, including release.
async function shorten(win,first,handle,dx,expect) {
  const box=await handle.boundingBox()
  assert.ok(box && box.width>1 && box.height>1)
  const x=Math.floor(box.x+box.width/2), y=Math.floor(box.y+box.height/2)
  await win.mouse.move(x,y)
  assert.ok(await handle.evaluate((el,{x,y})=>el.contains(document.elementFromPoint(x,y)),{x,y}))
  const listener=await handle.evaluateHandle(el=>{
    const stop=new AbortController(), opts={capture:true,signal:stop.signal}
    const log={downs:0,moves:0,ups:0,invalid:false}
    const check=e=>{
      if(!e.isTrusted || e.pointerType!=='mouse' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)log.invalid=true
    }
    el.addEventListener('pointerdown',e=>{
      log.downs++; check(e)
      log.down=[e.clientX,e.clientY,e.button]
      window.addEventListener('keydown',()=>{log.invalid=true},opts)
      window.addEventListener('pointermove',move=>{
        check(move)
        if(move.pointerId!==e.pointerId || move.buttons!==1)log.invalid=true
        log.moves++
      },opts)
      window.addEventListener('pointercancel',()=>{log.invalid=true},opts)
      window.addEventListener('pointerup',up=>{
        check(up)
        if(up.pointerId!==e.pointerId)log.invalid=true
        log.ups++;log.up=[up.clientX,up.clientY,up.button]
        stop.abort()
      },opts)
    },opts)
    return log
  })
  const tag=first.locator('.workbench-timeline-clip__trim-tag')
  await win.mouse.down()
  try {
    await win.mouse.move(x-dx,y,{steps:6})
    await expect(tag).toBeVisible()
  } finally { await win.mouse.up() }
  const log=await listener.jsonValue()
  await listener.dispose()
  assert.ok(log.downs===1 && log.moves>0 && log.ups===1 && !log.invalid)
  assert.deepEqual(log.down,[x,y,0])
  assert.deepEqual(log.up,[x-dx,y,0])
  await expect(tag).toBeHidden()
  return log
}

export async function inspectOrdinary(win,scene,{old,proof,save,capture,shell,clickOrFail,expect,timeout}) {
  const {saved,baseline,inputs}=scene
  const panel=win.locator('#editing-surface-main [data-shortcut-surface=timeline]:visible')
  const first=panel.locator('[data-testid="timeline-clip"][data-clip-id="static"]')
  const handle=first.locator('.workbench-timeline-clip__handle--right')
  const undo=panel.locator('[data-toolbar-item="undo"]')
  const span=s=>s.clips.map(c=>[c.start,c.end])
  const size=()=>panel.evaluate(node=>{
    const at=id=>node.querySelector('[data-testid="timeline-clip"][data-clip-id="'+id+'"]').getBoundingClientRect()
    const a=at('static'), b=at('following')
    return {a:a.width,b:b.width,gap:b.left-a.right,topDelta:b.top-a.top}
  })
  // The clip paint leaves one CSS pixel between adjacent frame intervals.
  const matches=(m,frames,gap)=>m.b>35 && Math.abs(m.topDelta)<1 &&
    Math.abs(m.a+1-(m.b+1)*frames/60)<1 && Math.abs(m.gap-1-(m.b+1)*gap/60)<1
  proof.viewport.actual=await win.evaluate(()=>[innerWidth,innerHeight])
  assert.deepEqual(proof.viewport.actual,[1292,806])
  const exports=await win.evaluateHandle(()=>{
    const counts={starts:0,cancels:0}
    window.addEventListener('nomi-preview-export',()=>counts.starts++)
    window.addEventListener('nomi-preview-export-cancel',()=>counts.cancels++)
    return counts
  })
  proof.runs=[]
  proof.expected=old?'gap-reproduced':'follow-confirmed'
  await expect(panel.locator('[data-testid="timeline-clip"]')).toHaveCount(2)
  for(const [lang,theme] of [['zh','light'],['en','dark']]){
    save(lang+'-before')
    if(lang==='en'){
      const dialog=await shell.openSettings(win,{tab:'general'})
      for(const attr of ['theme="dark"','locale="en"']){
        const target=dialog.locator('[data-settings-'+attr+']')
        await clickOrFail(target,attr)
        await expect(target).toHaveAttribute('aria-pressed','true')
      }
      await shell.closeSettings(win)
    }
    await expect(win.locator('html')).toHaveAttribute('data-theme',theme)
    await expect(undo).toBeDisabled()
    if(await first.getAttribute('data-selected')!=='true')await clickOrFail(first,'Select the first shot')
    await expect(first).toHaveAttribute('data-selected','true')
    await expect(handle).toHaveAttribute('aria-label',lang==='zh'?'调整片段终点':'Adjust clip end')
    await expect.poll(async()=>matches(await size(),60,0),{timeout}).toBe(true)
    await capture(win,lang+'-before')
    const before=await size()
    assert.ok(matches(before,60,0))
    assert.deepEqual(saved(),baseline)
    const run={lang,theme,before,initial:span(baseline)}
    proof.runs.push(run)
    save(lang+'-trim')
    run.release=await shorten(win,first,handle,Math.round((before.b+1)*21/60),expect)
    await expect(undo).toBeEnabled()
    await expect.poll(()=>{
      const t=saved()
      run.persisted=span(t)
      return t.clips[0].end
    },{timeout}).toBe(39)
    const observed=saved()
    run.persisted=span(observed)
    run.gapFrames=observed.clips[1].start-observed.clips[0].end
    run.after=await size()
    save(lang+'-released')
    const wanted=structuredClone(baseline)
    Object.assign(wanted.clips[0],{end:39,frames:39})
    if(!old)Object.assign(wanted.clips[1],{start:39,end:99})
    assert.deepEqual(observed,wanted)
    await expect.poll(async()=>matches(await size(),39,old?21:0),{timeout}).toBe(true)
    run.after=await size()
    await capture(win,lang+'-released')
    assert.ok(matches(await size(),39,old?21:0))
    assert.deepEqual(saved(),wanted)
    assert.deepEqual(inputs(),proof.inputs)
    run.observed=run.gapFrames===0?'follow-confirmed':'gap-reproduced'
    save(lang+'-undo')
    await clickOrFail(undo,'Undo this one ordinary trim')
    await expect(undo).toBeDisabled()
    await expect.poll(saved,{timeout}).toEqual(baseline)
    await expect.poll(async()=>matches(await size(),60,0),{timeout}).toBe(true)
    assert.deepEqual(inputs(),proof.inputs)
    run.restored=span(saved())
    run.oneUndo=true
  }
  assert.equal(proof.captures.length,4)
  proof.exports=await exports.jsonValue()
  await exports.dispose()
  assert.deepEqual(proof.exports,{starts:0,cancels:0})
  proof.readBeforeClose=true
}
