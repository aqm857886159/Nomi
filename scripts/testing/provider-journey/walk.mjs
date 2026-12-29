import assert from 'node:assert/strict'
import fixture from './fixture.cjs'
export async function walk({win:p,shell,guard,shot,step,local,ux}){
  const locale="zh-CN"
  const {A,B,modelKey,label,term,script,failureId}=fixture
  const {expect,DEFAULT_TIMEOUT_MS:timeout}=await ux('_assert')
  const {uiTextWith}=await ux('full-walk/invariants')
  const {findNodeHitPoint,pressConnectionStart,waitForCanvasViewportSettled}=await ux('_canvasHit')
  const {bringButtonIntoReach}=await ux('_generateReach')
  const t=(key,args)=>uiTextWith(locale,'onboardingProviders.'+key,args)
  const button=(scope,name)=>scope.getByRole('button',{name,exact:true})
  const dialog=p.locator('[data-model-settings-dialog]')
  const workspace=p.locator('[data-settings-model-workspace]')
  const detail=dialog.locator('[data-model-settings-model="'+modelKey+'"]')
  const task=p.locator('[data-model-settings-page="verification"][data-adapter-run-id="'+failureId+'"]')
  const row=task.locator('div[title="'+modelKey+'"]').locator('../../..')
  const ask=row.locator('[data-model-settings-assistant="'+modelKey+'"]')
  const record={}
  async function stage(name,n){
    await guard()
    local.verify(n)
    await shot(name)
  }
  // Query the product catalog before and after the real save.
  const catalog=()=>p.evaluate(async key=>(await window.nomiDesktop.modelCatalog.listModels({}))
    .filter(m=>m.modelKey===key)
    .map(m=>({vendor:m.vendorKey,available:m.availability.usable,reason:m.availability.reason??null,
      video:m.publishedModes?.includes('image_to_video')===true}))
    .sort((a,b)=>a.vendor.localeCompare(b.vendor)),modelKey)
  const pair=enabled=>[{vendor:A.key,available:true,reason:null,video:true},
    {vendor:B.key,available:enabled,reason:enabled?null:'model_unpublished',video:enabled}]
  async function identity(){
    await expect(detail.locator('header')).toContainText(B.name,{timeout})
    await expect(detail.locator('header')).toContainText(modelKey,{timeout})
  }
  await guard()
  step("lookup")
  await shell.openModelSettings(p)
  await expect.poll(catalog,{timeout}).toEqual(pair(false))
  record.before=await catalog()
  await workspace.locator('[data-board="settings.search"] input').fill(modelKey)
  const rows=workspace.getByRole('button').filter({hasText:modelKey})
  await expect(rows).toHaveCount(2,{timeout})
  await rows.filter({hasText:B.name}).click()
  await identity()
  await button(detail.locator('[data-model-adapter-state="needsTransport"]'),t('workspace.adapter.action.openTask')).click()
  await expect(ask).toBeVisible({timeout})
  step("assistant")
  await ask.click()
  const connected=task.locator('[data-model-home-assisted-onboarding="codex"]')
  await expect(connected.locator('[data-assisted-onboarding-copy]')).toBeVisible({timeout})
  await expect(connected).toContainText(modelKey,{timeout})
  const back=task.locator('[data-model-settings-back]')
  await expect(back).toBeFocused({timeout})
  await stage('assistant',0)
  step('return-focus')
  await p.keyboard.press('Enter')
  await expect(ask).toBeFocused({timeout})
  await stage('returned',0)
  step('manual-entry')
  await button(row,t('adapterVerification.action.manualSetup')).click()
  await identity()
  await button(detail,t('workspace.capability.openRequest',{name:label})).click()
  await button(dialog,t('customCall.scopeLabel')).click()
  const options=p.locator('[data-nomi-select-dropdown]:visible').getByRole('option')
  await options.filter({hasText:term}).click()
  const editor=dialog.getByRole('textbox',{name:t('customCall.scriptAriaScope',{name:label,scope:term}),exact:true})
  await expect(editor).toHaveValue('',{timeout})
  await editor.fill(script)
  await stage('manual',0)
  local.enter('trial')
  await button(dialog,t('customCall.testRun')).click()
  const save=button(dialog,t('customCall.saveScope',{scope:term}))
  await expect(save).toBeEnabled({timeout})
  local.verify(1)
  assert.deepEqual(await catalog(),pair(false),'test-run enabled model before save')
  local.enter('saved')
  await save.click()
  await identity()
  await expect.poll(catalog,{timeout}).toEqual(pair(true))
  record.saved=await catalog()
  await stage('published',1)
  step('open-canvas')
  await button(dialog,uiTextWith(locale,'settings.close')).click()
  await expect(dialog).toBeHidden({timeout})
  await shell.closeSettings(p)
  await shell.switchWorkspace(p,'generation')
  await shell.collapseAgentPanel(p)
  const selector=id=>'.react-flow__node[data-id="'+id+'"]'
  const composer=p.locator('[data-node-id="target"] .generation-canvas-v2-node__composer')
  const picker=button(composer,uiTextWith(locale,'generationCommon.parameters.model'))
  const send=composer.locator('button[data-bar-segment="generate"]')
  async function point(id){
    let result
    await expect.poll(async()=>{
      result=await findNodeHitPoint(p,{nodeSelector:selector(id)})
      return Boolean(result)
    },{timeout,message:'hit '+id}).toBe(true)
    return result
  }
  async function fit(){
    await shell.canvasFitView(p)
    await waitForCanvasViewportSettled(p)
  }
  async function select(){
    const q=await point('target')
    await p.mouse.click(q.x,q.y)
    await expect(picker).toBeVisible({timeout})
  }
  // The E2E store is a read-only observer.
  const read=()=>p.evaluate(()=>{
    const {nodes,edges}=window.__nomiCanvasStore.getState()
    const n=nodes.find(n=>n.id==='target')
    return !n?null:{model:n.meta?.modelKey,vendor:n.meta?.modelVendor,status:n.status,
      linked:edges.filter(e=>e.target===n.id).map(e=>e.source).sort(),
      resultId:n.result?.id??null,versions:(n.history??[]).map(m=>m.id)}
  })
  await fit()
  await select()
  const expected={model:modelKey,vendor:B.key,linked:['cast','clip','frame']}
  await expect.poll(read,{timeout}).toMatchObject({...expected,vendor:A.key,resultId:null})
  await bringButtonIntoReach(p,picker,'model')
  step('vendor-pair')
  await picker.click()
  // The automatic row also names the model. Only the exact model row owns the supplier chips.
  const group=options.filter({
    has:p.locator('[data-nomi-select-option-label]').and(p.getByText(label,{exact:true})),
  })
  await expect(group).toHaveCount(1,{timeout})
  const chips=group.locator('button[aria-pressed]')
  await expect(chips).toHaveCount(2,{timeout})
  const chip=v=>chips.filter({hasText:v.name})
  // Active chip indicates remembered preference, not the target's current route.
  await expect(chip(A)).toBeVisible({timeout})
  await expect(chip(B)).toBeVisible({timeout})
  record.preferred=await chips.evaluateAll(nodes=>nodes.map(n=>[n.getAttribute('aria-label'),n.getAttribute('aria-pressed')]))
  assert.equal(record.preferred.filter(([,v])=>v==='true').length,1)
  await stage('vendors',1)
  step('choose-b')
  await chip(B).click()
  step('verify-b-route')
  await expect.poll(read,{timeout}).toMatchObject({...expected,resultId:null})
  step('close-picker')
  if(await picker.getAttribute('aria-expanded')==='true')await picker.click()
  await expect(group).toBeHidden({timeout})
  step('reach-send')
  await expect(send).toBeEnabled({timeout})
  await bringButtonIntoReach(p,send,'generate')
  record.selected=await read()
  await stage('selected-b',1)
  local.enter('generation')
  await send.click()
  step('verify-generation')
  await expect.poll(read,{timeout}).toMatchObject({...expected,status:'success',resultId:expect.any(String)})
  record.success=await read()
  await stage('one-send',2)
  local.enter('limit')
  step('connect-extra-video')
  await fit()
  const handleSelector=selector('extra')+' .generation-canvas-react-flow__handle--source[data-side="right"]'
  await pressConnectionStart(p,{handleSelector})
  try{
    const q=await point('target')
    await p.mouse.move(q.x,q.y,{steps:12})
  }finally{await p.mouse.up()}
  const over={...expected,linked:['cast','clip','extra','frame']}
  step('verify-extra-video')
  // Refusing to create a fourth edge cannot be mistaken for refusing to dispatch.
  await expect.poll(read,{timeout,message:'retained both video references'}).toMatchObject(over)
  if(!await composer.isVisible())await select()
  step('limit-feedback')
  await expect(send).toBeVisible({timeout})
  const hint=uiTextWith(locale,'generationCommon.observability.error.referenceLimitExceeded.hint_video',{max:1,count:2})
  if(await send.isEnabled()){
    await bringButtonIntoReach(p,send,'request over limit')
    await send.click()
    record.refusal='click'
    await expect(p.locator('body')).toContainText(hint,{timeout,useInnerText:true})
  }else{
    record.refusal='disabled'
    const parent=send.locator('..')
    if(await parent.getAttribute('data-send-cost-trigger')!==null){
      await parent.hover()
      await expect(p.locator('[data-send-cost-hover]:visible')).toContainText(hint,{timeout})
    }else{
      await expect.poll(()=>parent.getAttribute('title'),{timeout}).toContain(hint)
    }
  }
  record.refused=await read()
  assert.deepEqual(record.refused.linked,over.linked)
  assert.equal(record.refused.vendor,B.key)
  assert.equal(record.refused.model,modelKey)
  assert.equal(record.refused.resultId,record.success.resultId)
  assert.deepEqual(record.refused.versions,record.success.versions)
  await stage('refused',2)
  return {before:record.before,saved:record.saved,selected:record.selected.vendor,refusal:record.refusal,
    references:record.refused.linked,versions:record.refused.versions.length}
}
