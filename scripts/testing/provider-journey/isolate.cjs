'use strict'
// Required by the isolated main process only, between Nomi's network and quiet instruments, before app startup.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const net=require('node:net')
const child=require('node:child_process')
const {app,clipboard,shell,utilityProcess}=require('electron')
const env=process.env
assert(process.type==='browser' && env.NOMI_E2E_ALLOW_MULTI_INSTANCE==='1' && env.NOMI_TEST_NETWORK_GUARD==='1' &&
  env.NOMI_E2E==='1' && env.NOMI_E2E_SYNTHETIC_CREDENTIAL_STORAGE==='1' && env.NOMI_MCP_HTTP_PORT==='0')
for(const key of ['NOMI_WALK_FOREGROUND_OK','NOMI_WALK_ALLOW_ORIGINS',
  'NOMI_TEST_NETWORK_FIXTURE_ORIGINS','NOMI_WALK_URL_REDIRECTS','NOMI_SPEND_OK'])assert(!env[key],key)
const base=env.NOMI_JOURNEY_SANDBOX
const world=env.NOMI_JOURNEY_WORLD
assert.equal(path.dirname(world),path.join(base,'tmp'))
const mediaTemp=path.join(world,'electron-tmp')
for(const f of [env.TEMP,env.TMP,env.TMPDIR,require('node:os').tmpdir()]) assert.equal(fs.realpathSync(f),mediaTemp)
for(const key of ['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP',
  'NOMI_HOST_CONFIG_ROOT','NOMI_ELECTRON_USER_DATA_DIR','NOMI_SETTINGS_DIR','NOMI_PROJECTS_DIR','NOMI_CAPABILITY_DIR']){
  const file=env[key],parent=key.startsWith('NOMI_')?world:base
  assert(path.isAbsolute(file) && fs.realpathSync(file).startsWith(parent+path.sep),key)
}
const audit=path.join(base,'audit.jsonl')
const note=(kind,data={})=>fs.appendFileSync(audit,JSON.stringify({kind,at:Date.now(),pid:process.pid,...data})+'\n')
function deny(kind) {note('denied',{operation:kind});throw new Error('fixture denied '+kind)}
function stopMethods(obj,names) {
  for(const name of names.split(' '))if(typeof obj?.[name]==='function'){
    const stop=()=>deny(name)
    Object.defineProperty(obj,name,{value:stop,configurable:false,writable:false})
    assert.equal(obj[name],stop)
  }
}
stopMethods(clipboard,'read write writeText writeImage writeBuffer writeHTML writeBookmark writeRTF clear readText readImage readBuffer readHTML readBookmark readRTF availableFormats has readFindText writeFindText')
stopMethods(child,'exec execFile execSync execFileSync spawnSync fork')
// Real generated videos go through the product decoder and poster writer.
// Only its two bundled programs may run hidden, with strictly local fixture files.
const nativeSpawn=child.spawn,mediaPids=new Set()
const withinWorld=f=>typeof f==='string' && path.isAbsolute(f) && fs.realpathSync.native(f).startsWith(world+path.sep)
const tools=[env.NOMI_FFPROBE_PATH,env.NOMI_FFMPEG_PATH]
if(!tools.every((f,i)=>path.isAbsolute(f) && fs.statSync(f).isFile() &&
    path.basename(f)===(i?'ffmpeg.exe':'ffprobe.exe')))deny('missing media tool')
child.spawn=function(command,args,options){
  const pos=args.indexOf('-i'),input=pos===-1?args.at(-1):args[pos+1]
  const permit=options?.windowsHide===true && options.shell===false && !options.detached &&
    tools.includes(command) && args.every(v=>typeof v==='string' && !v.includes('://')) &&
    (input==='pipe:0'||withinWorld(input))
  if(!permit)return deny('unexpected process')
  const same=expected=>args.length===expected.length && args.every((v,i)=>v===expected[i])
  const prefix=['-v','error','-protocol_whitelist','file,pipe,data']
  const probe=command===tools[0] && (
    same([...prefix,'-print_format','json','-show_format','-show_streams',input]) ||
    same([...prefix,'-ignore_editlist','1','-count_packets','-show_entries',
      'stream=codec_type,codec_name,nb_frames,nb_read_packets:stream_disposition=attached_pic','-of','json',input]))
  const decode=command===tools[1] && same(['-hide_banner',...prefix,'-xerror','-threads','2','-i',input,
    '-map','0:V:0','-map','0:a?','-nostats','-progress','pipe:2','-f','null','-'])
  const output=args.at(-1),filter=args[args.indexOf('-vf')+1]
  const poster=command===tools[1] && same(['-hide_banner','-loglevel','error','-y','-ss','0','-i',input,
    '-an','-sn','-frames:v','1','-vf',filter,'-q:v','4',output]) &&
    /^scale=[a-z0-9=()':,\-]+$/.test(filter) && withinWorld(path.dirname(output)) &&
    output.includes('.pending-'+process.pid+'-') && output.endsWith('.jpg') && !fs.existsSync(output)
  if(!probe&&!decode&&!poster)return deny('unexpected decoder arguments')
  const proc=nativeSpawn.call(this,command,args,options)
  if(poster && path.dirname(path.dirname(output))===mediaTemp){
    note('scratch-poster')
    proc.once('close',code=>{if(code===0)note('scratch-poster-done')})
  }
  mediaPids.add(proc.pid)
  proc.once('close',()=>mediaPids.delete(proc.pid))
  return proc
}
app.once('will-quit',()=>{if(mediaPids.size)note('denied',{operation:'pending-media'})})

stopMethods(utilityProcess,'fork')
stopMethods(shell,'trashItem writeShortcutLink readShortcutLink')
assert.equal(typeof clipboard.writeText,'function')
app.on('login',(e,_wc,_request,_info,callback)=>{e.preventDefault();note('denied',{operation:'login'});callback()})
app.once('ready',()=>{assert(globalThis.__nomiQuietWalk,'quiet instruments did not start')})
app.on('browser-window-focus',()=>note('denied',{operation:'window-focus'}))
app.on('web-contents-created',(_,wc)=>{
  wc.on('will-attach-webview',event=>{event.preventDefault();note('denied',{operation:'webview'})})
  wc.session.setPermissionCheckHandler(()=>false)
  wc.session.setPermissionRequestHandler((_contents,permission,respond)=>{
    respond(false)
    note('denied',{operation:'permission:'+permission})
  })
  wc.setWindowOpenHandler(()=>{note('denied',{operation:'window-open'});return {action:'deny'}})
  wc.on('will-navigate',(e,url)=>{
    if(!url.startsWith('file:')){e.preventDefault();note('denied',{operation:'external-navigation'})}
  })
})
// Nomi's own product guard must rewrite the two reserved origins before any socket.
const fixture=require('./fixture.cjs')
const redirects=JSON.parse(env.NOMI_TEST_NETWORK_REDIRECTS)
assert.deepEqual(redirects.map(r=>r.from),fixture.vendors.map(v=>v.baseUrlHint))
const ports=new Set(redirects.map(r=>{
  const u=new URL(r.to)
  assert.equal(u.origin,r.to)
  assert.equal(u.protocol,'http:')
  assert.equal(u.hostname,'127.0.0.1')
  assert(Number(u.port)>1024)
  return Number(u.port)
}))
assert.equal(ports.size,2)
const guardedConnect=net.Socket.prototype.connect
net.Socket.prototype.connect=function(...args){
  const p=Array.isArray(args[0])?args[0]:args
  const target=typeof p[0]==='object'?p[0]:{host:p[1],port:p[0]}
  if(target?.host!=='127.0.0.1'||target.path||!ports.has(Number(target.port)))return deny('unexpected socket')
  return Reflect.apply(guardedConnect,this,args)
}
const connect=net.Socket.prototype.connect
Object.defineProperty(globalThis,'__guardProvider',{value:()=>({
  active:connect===net.Socket.prototype.connect,
  quietViolations:globalThis.__nomiQuietWalk.events.map(e=>e.type).filter(t=>/^(shell|dialog)\./.test(t))
})})
installFixture()
note('ready')
app.once('will-quit',()=>note('will-quit',{quietViolations:globalThis.__guardProvider().quietViolations}))

function installFixture(){
  const {ipcMain}=require('electron')
  const error=fixture.failedAttempt()
  const log=note
  function info(){
    const make=(key,on=false)=>({installed:on,appInstalled:on,configState:on?'current':'absent',
      configuredSettingsDir:env.NOMI_SETTINGS_DIR,configPath:path.join(env.NOMI_HOST_CONFIG_ROOT,key),
      revision:'r01',entryNotOwned:false})
    log('info')
    return {tokenReady:true,rpcRunning:true,trustedHosts:[],clients:{codex:make('codex',true),claude:make('claude'),workbuddy:make('workbuddy')},
      server:{command:'local-only',args:[],env:{}}}
  }
  const on=ipcMain.on,handle=ipcMain.handle
  const write=/^nomi:(?:dreamina:(?:login-|install)|capability:mcp-(?:verify|connect|install|uninstall|migrate|custom-profile-(?:register|remove))|integration-session:credential|integration-certification:(?:http:|cancel)|model-catalog:(?:custom-call:test-|docs:fetch|vendor-api-key:|(?:model|models|vendor|mapping):(?:upsert|retype|delete)|export|import)|feedback:(?:preview|send)|update:install|.*(?:login-start|sign-in|auth:login|trial:(?:new|run)|generate:start))/
  const permitted=new Map([
    ['nomi:model-catalog:custom-call:test-run','trial'],
    ['nomi:model-catalog:custom-call:test-cancel','stop'],
    ['nomi:model-catalog:model:upsert','save'],
    ['nomi:model-catalog:custom-call:config:save','empty-config'],
  ])
  function checked(channel,listener){
    const kind=permitted.get(channel)
    if(kind)return function(event,input,cfg){
      const correct=input?.vendorKey===fixture.B.key && input?.modelKey===fixture.modelKey
      const ok=kind==='trial'?correct && input.script===fixture.script && input.modeId===fixture.mode && input.taskKind===fixture.taskKind:
        kind==='save'?correct && input.customCall?.modes?.[fixture.mode]?.script===fixture.script:
        kind==='empty-config'?input===fixture.B.key && cfg?.entries?.length===0:true
      if(!ok)return deny('unexpected '+kind)
      log(kind)
      return Reflect.apply(listener,this,arguments)
    }
    return write.test(channel)?()=>deny(channel):listener
  }
  ipcMain.on=function(channel,listener){
    if(channel==='nomi:capability:mcp-info')return on.call(this,channel,event=>{
      event.returnValue={ok:true,value:info()}
    })
    return on.call(this,channel,checked(channel,listener))
  }
  const replies={
    'nomi:integration-certification:list':(_event,q)=>{
      log('runs',{limit:q?.limit})
      return {ok:true,runs:q?.activeOnly||q?.vendorKey && q.vendorKey!==fixture.B.key?[]:[error]}
    },
    'nomi:capability:mcp-usage':()=>{
      log('usage')
      return {codex:{lastSeenAt:Date.now(),lastCall:null,inFlight:0,callCount:0,reportedName:null}}
    },
  }
  ipcMain.handle=function(channel,listener){
    return handle.call(this,channel,Object.hasOwn(replies,channel)?replies[channel]:checked(channel,listener))
  }
  const installed=[ipcMain.on,ipcMain.handle]
  Object.defineProperty(globalThis,'__entryProvider',{value(){
    assert(ipcMain.on===installed[0] && ipcMain.handle===installed[1])
    return true
  }})
  log('init')
}
