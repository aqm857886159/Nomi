'use strict'
/* global module */
const process = module.require('node:process')
// Loaded before the product. Block native clipboard access, observe lifecycle only.
const {app, clipboard} = module.require('electron')
const assert = module.require('node:assert/strict')
const path = module.require('node:path')
const fs = module.require('node:fs')
const env = process.env
// Explicit empty strings prevent packaged fallback to the baked telemetry address.
assert(env.NOMI_INTAKE_ENDPOINT === '' && env.NOMI_INTAKE_TOKEN === '')
assert(env.NOMI_E2E === '1' && !env.NOMI_WALK_FOREGROUND_OK)
assert(env.NOMI_E2E_ALLOW_MULTI_INSTANCE === '1' && env.NOMI_MCP_HTTP_PORT === '0')
assert(env.NOMI_E2E_SYNTHETIC_CREDENTIAL_STORAGE === '1' && env.NOMI_TEST_NETWORK_GUARD === '1')
assert(!env.NOMI_SPEND_OK && !env.NOMI_WALK_ALLOW_ORIGINS && !env.NOMI_TEST_NETWORK_FIXTURE_ORIGINS && !env.NOMI_TEST_NETWORK_REDIRECTS)
assert(env.NOMI_E2E_PRODUCTION_FIXTURE==='0' && !env.NOMI_E2E_FIXTURE_BASE_URL)
const file = env.NOMI_NATIVE_EVENTS
const tmp=fs.realpathSync(env.TEMP)
const expected=fs.realpathSync(path.dirname(file))
assert.equal(expected,path.dirname(tmp))
assert(/^(?:origin|edit|old|return|chat-legacy|chat-upgrade|chat-reopen)-events\.jsonl$/.test(path.basename(file)))
const inside = p => assert(fs.realpathSync(p).startsWith(tmp+path.sep))
for(const key of ['NOMI_PROJECTS_DIR','NOMI_SETTINGS_DIR','NOMI_CAPABILITY_DIR','NOMI_ELECTRON_USER_DATA_DIR','NOMI_HOST_CONFIG_ROOT']) inside(env[key])
const note = (event,meta={}) => fs.appendFileSync(file, JSON.stringify({at:Date.now(),pid:process.pid,event,...meta})+'\n')
const denied = () => { note('clipboard-blocked'); throw Error('No clipboard in native sync check') }
const methods = ['write','writeText','writeImage','writeBuffer','writeHTML','writeBookmark','writeRTF','clear','read','readText','readImage','readBuffer','readHTML','readBookmark','readRTF','availableFormats','has','readFindText','writeFindText']
for(const name of methods) if(typeof clipboard[name]==='function') Object.defineProperty(clipboard,name,{value:denied,configurable:false})
assert(clipboard.readText===denied && clipboard.writeText===denied)
note('boundary',{profileLength:env.NOMI_ELECTRON_USER_DATA_DIR.length})
// Never take over crash handling. Record phase and error type, not the profile or message.
process.once('uncaughtExceptionMonitor',error=>note('exception',{type:error?.name,code:error?.code}))
process.once('exit',code=>note('process-exit',{code}))
app.once('ready',()=>note('ready'))
app.on('child-process-gone',(_,info)=>note('child-gone',{type:info.type,reason:info.reason,code:info.exitCode}))
app.on('browser-window-created',()=>note('window',{lock:app.hasSingleInstanceLock()}))
app.on('browser-window-focus',()=>note('foreground'))
app.on('web-contents-created',(_,wc)=>{
  const record = (_,url) => {
    const id = /[?&]projectId=([A-Za-z0-9_-]+)/.exec(url)?.[1]
    if(id) note('project-route',{id})
  }
  wc.on('did-navigate',record)
  wc.on('did-navigate-in-page',record)
})
app.on('before-quit',()=>note('before-quit'))
app.on('will-quit',()=>note('will-quit',{violations:globalThis.__nomiQuietWalk.events.filter(e=>/^(shell|dialog)\./.test(e.type)).map(e=>e.type)}))
app.on('quit',(_,code)=>note('quit',{code}))
