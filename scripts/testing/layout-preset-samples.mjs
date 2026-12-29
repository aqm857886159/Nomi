import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

// One desktop session. Old shape, public static fixture only. No model, playback or export.
export function presetSample({seed,tmp,read,digest,buildWorld,proof}) {
  const prior=read(path.join(seed,'.nomi/project.json')).payload.editingPanelLayout
  const visible={source:true,inspector:true,assistant:true}
  assert.deepEqual(prior,{preset:'default',sourceWidth:300,timelineHeight:260,inspectorWidth:240,assistantWidth:390,visibility:visible})
  // v0.25.1 panelLayout.ts:29–34. Reset was an action writing default, not a stored enum.
  const cases=[
    {preset:'result',visibility:{source:false,inspector:false,assistant:false}},
    {preset:'portrait',sourceWidth:260,inspectorWidth:220,assistantWidth:320,timelineHeight:240},
    // Synthetic tie with the new default. The compatibility marker alone must suppress its tick.
    {preset:'reset',sourceWidth:332,timelineHeight:300},
    {},
    // A truly unknown string is a control, NOT evidence of an old named preset.
    {preset:'unknown-fixture'},
  ].map(patch=>({...prior,...patch}))
  const source=path.join(seed,'assets/generated/test-upload.png')
  const sha=digest(fs.readFileSync(source))
  const projects=cases.map(layout=>{
    const key='layout-'+layout.preset
    const frame={id:'still',sourceNodeId:'still-source',label:'Still',type:'image',startFrame:0,endFrame:60,frameCount:60,
      offsetStartFrame:0,offsetEndFrame:0,url:'nomi-local://asset/'+key+'/assets/generated/test-upload.png'}
    const timeline={version:1,fps:30,scale:2,playheadFrame:0,textClips:[],transitions:[],aspect:'16:9',
      aspectAuthority:'explicit',resolution:'720p',quality:'standard',
      tracks:['image','video','audio'].map(type=>({id:type+'Track',type,label:type,clips:type==='image'?[frame]:[]}))}
    return {id:key,name:key,payload:{timeline,editingPanelLayout:structuredClone(layout),
      generationCanvas:{nodes:[],edges:[],groups:[],selectedNodeIds:[]}}}
  })
  const world=buildWorld({rootDir:path.join(tmp,'layouts'),builtinSeeds:false,projects})
  const checks=projects.map(({id},index)=>{
    const folder=fs.realpathSync(world.projects.find(p=>p.id===id).lastKnownRootPath)
    assert.equal(path.dirname(folder),fs.realpathSync(world.projectsDir))
    assert.ok(folder.startsWith(fs.realpathSync(tmp)+path.sep))
    const assets=path.join(folder,'assets/generated')
    fs.mkdirSync(assets,{recursive:true})
    assert.equal(fs.realpathSync(assets),assets)
    const dest=path.join(assets,'test-upload.png')
    fs.copyFileSync(source,dest,fs.constants.COPYFILE_EXCL)
    const check=()=>{
      const saved=read(path.join(folder,'.nomi/project.json'))
      assert.equal(saved.id,id)
      assert.deepEqual(saved.payload.editingPanelLayout,cases[index])
      assert.equal(digest(fs.readFileSync(dest)),sha)
    }
    check()
    return {id,raw:cases[index],check}
  })
  proof.fixture={sourceSha256:sha,syntheticProjects:cases.length}
  return {world,checks}
}

export async function inspectPresets(scene,{session,open,proof,save,capture,shell,requireLiveWin,helper,clickOrFail,expect,timeout}) {
  const {uiText}=await helper('full-walk/invariants')
  proof.layouts=[]
  for(const [i,{id:key,raw,check}] of scene.checks.entries()){
    save('open-'+raw.preset)
    const win=await requireLiveWin(session.app)
    const page=await open(win,key)
    const locale=i<2?'zh-CN':'en'
    if(locale==='en' && await page.locator('html').getAttribute('data-theme')!=='dark'){
      const dialog=await shell.openSettings(page,{tab:'general'})
      for(const setting of ['theme="dark"','locale="en"']){
        const target=dialog.locator('[data-settings-'+setting+']')
        await clickOrFail(target,setting)
        await expect(target).toHaveAttribute('aria-pressed','true')
      }
      await shell.closeSettings(page)
    }
    const theme=i<2?'light':'dark'
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme)
    await expect(page.locator('#editing-surface-main [data-testid="timeline-clip"][data-clip-id="still"]:visible')).toHaveCount(1,{timeout})
    const custom=['result','portrait','reset'].includes(raw.preset)
    const expected={sourceWidth:custom?raw.sourceWidth:332,timelineHeight:custom?raw.timelineHeight:300,
      assistantWidth:raw.assistantWidth,visibility:{source:raw.visibility.source,rightCard:true},rightCardWidth:null}
    const readLayout=()=>page.evaluate(async()=> (await window.__nomiCapabilityApply('layout.read',{})).layout)
    const measure=()=>page.evaluate(()=>{
      const width=selector=>Math.round(document.querySelector(selector)?.getBoundingClientRect().width??-1)
      return {viewport:[innerWidth,innerHeight],source:width('[data-testid="editing-surface-source"]'),
        rail:!!document.querySelector('[data-testid="editing-surface-source"] .workbench-panel-rail'),
        right:width('#editing-surface-assistant')-8}
    })
    const entry={raw,locale,theme}
    proof.layouts.push(entry)
    save('read-'+raw.preset)
    await expect.poll(async()=>entry.layout=await readLayout(),{timeout}).toEqual(expected)
    await expect.poll(async()=>{
      const measured=entry.dimensions=await measure()
      return measured.viewport[0]===1440 && measured.viewport[1]===900 && measured.rail===!raw.visibility.source &&
        Math.abs(measured.source-(raw.visibility.source?expected.sourceWidth:32))<=1 && Math.abs(measured.right-332)<=1
    },{timeout}).toBe(true)
    check()
    save('menu-'+raw.preset)
    const word=s=>uiText(locale,'timelinePreview.previewLayout.'+s)
    const title={name:word('title'),exact:true}
    await clickOrFail(page.locator('[data-shell-topbar]').getByRole('button',title),'打开布局菜单')
    const menu=page.getByRole('menu',title)
    const radios=menu.getByRole('menuitemradio')
    const checks=menu.getByRole('menuitemcheckbox')
    await expect(menu).toBeVisible({timeout})
    await expect(menu.locator('[role^="menuitem"]')).toHaveCount(4)
    await expect(radios).toHaveText([word('presets.default'),word('presets.focus')])
    await expect(checks).toHaveText([word('panels.source'),word('panels.rightCard')])
    const states=items=>items.evaluateAll(all=>all.map(el=>el.getAttribute('aria-checked')))
    entry.radios=await states(radios)
    entry.toggles=await states(checks)
    await capture(page,'0'+(i+1)+'-'+raw.preset)
    save('check-'+raw.preset)
    assert.deepEqual(entry.radios,[String(!custom),'false'])
    assert.deepEqual(entry.toggles,[String(raw.visibility.source),'true'])
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    assert.deepEqual(await readLayout(),expected)
    await shell.backToLibrary(page,{timeout})
    check()
    entry.unchanged=true
  }
  assert.equal(proof.captures.length,5)
  scene.checks.forEach(({check})=>check())
  proof.preserved=true
}
