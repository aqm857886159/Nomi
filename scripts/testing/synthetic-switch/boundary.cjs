'use strict'
// Required by the isolated main process only, after Nomi's own quiet and network instruments.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const net=require('node:net')
const child=require('node:child_process')
const {app,clipboard,shell,dialog,utilityProcess}=require('electron')
const env=process.env
const output=env.SWITCH_PRIVATE
assert(process.platform==='win32' && process.type==='browser' && !app.isReady())
assert(env.RUNNER_ENVIRONMENT==='github-hosted' && env.CI==='true' && env.NOMI_E2E_ALLOW_MULTI_INSTANCE==='1')
assert(path.isAbsolute(output) && fs.realpathSync.native(output)===output)
assert(globalThis.__nomiQuietWalk && env.NOMI_TEST_NETWORK_GUARD==='1' &&
  env.NOMI_E2E==='1' && env.NOMI_E2E_SYNTHETIC_CREDENTIAL_STORAGE==='1' && env.NOMI_MCP_HTTP_PORT==='0')
for(const k of ['NOMI_WALK_FOREGROUND_OK','NOMI_WALK_ALLOW_ORIGINS','NOMI_TEST_NETWORK_REDIRECTS',
  'NOMI_TEST_NETWORK_FIXTURE_ORIGINS','NOMI_WALK_URL_REDIRECTS','NOMI_SPEND_OK',
  'NOMI_INTAKE_ENDPOINT','NOMI_INTAKE_TOKEN'])assert(!env[k],k)
const base=path.join(output,'sandbox'),world=env.SWITCH_WORLD
assert.equal(path.dirname(world),path.join(base,'tmp'))
const mediaTemp=path.join(world,'electron-tmp')
for(const f of [env.TEMP,env.TMP,env.TMPDIR,require('node:os').tmpdir()])assert.equal(fs.realpathSync.native(f),mediaTemp)
for(const k of ['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','NOMI_HOST_CONFIG_ROOT','NOMI_ELECTRON_USER_DATA_DIR',
  'NOMI_SETTINGS_DIR','NOMI_PROJECTS_DIR','NOMI_CAPABILITY_DIR']){
  const f=env[k],parent=k.startsWith('NOMI_')?world:base
  assert(path.isAbsolute(f) && fs.realpathSync.native(f)===f && f.startsWith(parent+path.sep),k)
}
const audit=path.join(output,'boundary.jsonl')
const note=(kind,data={})=>fs.appendFileSync(audit,JSON.stringify({kind,pid:process.pid,...data})+'\n')
function deny(kind){note('denied',{operation:kind});throw new Error('Isolation guard blocked an operation')}

// Only the two product commands reading the pinned loopback JPEG. No shell, network inputs or file outputs.
const expectedImage='a3881cc8291599e0504727a521b1c34940ecbaa64dbda2d777e4abedb330bb19'
const digest=f=>require('node:crypto').createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const sourceModules=path.join(env.SWITCH_SOURCE,'node_modules')+path.sep
const tools=[env.NOMI_FFMPEG_PATH,env.NOMI_FFPROBE_PATH]
for(const [i,file] of tools.entries()){
  assert(path.isAbsolute(file)&&fs.realpathSync.native(file).startsWith(sourceModules))
  assert.equal(path.basename(file),i?'ffprobe.exe':'ffmpeg.exe')
  assert.equal(digest(file),i?env.SWITCH_PROBE_SHA:env.SWITCH_DECODE_SHA)
}
const spawn=child.spawn.bind(child)
const pending=new Set()
let decoded=false
function fixtureDecode(exe,args,options){
  try{
    const probe=exe===tools[1]
    assert(probe || (exe===tools[0] && !decoded))
    const src=probe?args.at(-1):args[6]
    assert(path.isAbsolute(src)&&fs.realpathSync.native(src)===src&&src.startsWith(world+path.sep))
    assert(fs.lstatSync(src).isFile()&&fs.statSync(src).size===74882&&digest(src)===expectedImage)
    const local=['-v','error','-protocol_whitelist','file,pipe,data']
    assert.deepEqual(args,probe
      ? [...local,'-print_format','json','-show_format','-show_streams',src]
      : ['-hide_banner',...local,'-i',src,'-map','0:v:0','-frames:v','1','-f','framehash','-hash','crc32','-'])
    assert(options.shell===false&&options.windowsHide===true&&options.detached===false&&!options.cwd)
    assert.deepEqual(options.stdio,['pipe','pipe','pipe'])
    if(!probe)decoded=true
    const proc=spawn(exe,args,{shell:false,windowsHide:true,detached:false,stdio:['pipe','pipe','pipe'],cwd:base,
      env:{SystemRoot:env.SystemRoot,TEMP:env.TEMP,TMP:env.TMP}})
    pending.add(proc)
    note(probe?'probe':'decode')
    proc.once('close',code=>{
      pending.delete(proc)
      if(code!==0)note('denied',{operation:'media-exit'})
      else note(probe?'probe-finished':'decode-finished')
    })
    return proc
  }catch{return deny(exe===tools[1]?'probe':exe===tools[0]?'decode':'spawn')}
}
app.once('will-quit',()=>{if(pending.size)note('denied',{operation:'media-pending'})})
app.on('login',(e,_wc,_request,_info,reply)=>{e.preventDefault();reply();note('denied',{operation:'login'})})
fs.writeFileSync(path.join(env.NOMI_SETTINGS_DIR,'attention-sound.json'),JSON.stringify({enabled:false}),{flag:'wx'})
function stopMethods(obj,names) {
  for(const name of names.split(' '))if(typeof obj?.[name]==='function'){
    const stop=obj===child&&name==='spawn'?fixtureDecode:()=>deny(name)
    if(obj===shell) {
      // _quietWalk returns a fresh bound function on each shell read. A frozen
      // data property would make that Proxy get trap violate JS invariants.
      const read=()=>stop
      Object.defineProperty(obj,name,{get:read,set:undefined,configurable:false})
      const d=Object.getOwnPropertyDescriptor(obj,name)
      assert(!d.configurable && !d.set && d.get===read && d.get()===stop)
      assert.equal(typeof obj[name],'function')
      continue
    }
    Object.defineProperty(obj,name,{value:stop,configurable:false,writable:false})
    assert.equal(obj[name],stop)
  }
}
stopMethods(clipboard,'read write writeText writeImage writeBuffer writeHTML writeBookmark writeRTF clear readText readImage readBuffer readHTML readBookmark readRTF availableFormats has readFindText writeFindText')
stopMethods(child,'exec execFile execSync execFileSync spawn spawnSync fork')
stopMethods(utilityProcess,'fork')
stopMethods(shell,'trashItem writeShortcutLink readShortcutLink')
stopMethods(dialog,'showOpenDialog showOpenDialogSync showSaveDialog showSaveDialogSync showMessageBox showMessageBoxSync showCertificateTrustDialog')
app.on('browser-window-focus',()=>note('denied',{operation:'window-focus'}))
app.on('web-contents-created',(_,wc)=>{
  wc.on('will-attach-webview',event=>{event.preventDefault();note('denied',{operation:'webview'})})
  wc.session.setPermissionCheckHandler(()=>false)
  wc.session.setPermissionRequestHandler((_wc,_permission,respond)=>{respond(false);note('denied',{operation:'permission'})})
  wc.setWindowOpenHandler(()=>{note('denied',{operation:'window-open'});return {action:'deny'}})
  wc.on('will-navigate',(e,url)=>{
    if(!url.startsWith('file:')){e.preventDefault();note('denied',{operation:'external-navigation'})}
  })
})
// Product guards block remote traffic. Additionally restrict local Node clients to the issued fixture.
const original=net.Socket.prototype.connect
const port=env.SWITCH_PORT
net.Socket.prototype.connect=function(...args){
  const first=Array.isArray(args[0])?args[0]:args
  const o=typeof first[0]==='object'?first[0]:{port:first[0],host:first[1]}
  if(!port || o?.path || o?.host!=='127.0.0.1' || String(o.port)!==port)return deny('non-fixture socket')
  note('fixture-socket',{port})
  return original.apply(this,args)
}
const connect=net.Socket.prototype.connect
Object.defineProperty(globalThis,'__switchGuard',{value:()=>({
  active:connect===net.Socket.prototype.connect,
  quietViolations:globalThis.__nomiQuietWalk.events.map(e=>e.type).filter(t=>/^(shell|dialog)\./.test(t))
})})
app.once('will-quit',()=>note('will-quit',{quietViolations:globalThis.__switchGuard().quietViolations}))
note('ready',{ppid:process.ppid})
