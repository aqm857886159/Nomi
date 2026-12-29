// Deploy beside manual16.mjs under tests/installer in a trusted RC checkout.
// The native observer must be listening before this entry starts.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { requireHosted, requestUpdateOnce, sha256 } from './manual16.mjs'

const normalize = p => path.resolve(p).toLowerCase()
function local(p) {
  assert.ok(/^[a-z]:[\\/]/i.test(p) && !p.slice(2).includes(':') && !p.split(/[\\/]/).includes('..'))
  assert.equal(normalize(fs.realpathSync.native(p)), normalize(p))
  return path.resolve(p)
}
const expected = {
  publishedSha256:'eb9b440df91b8c0ca96b6c923943c6a3f920aee545df4d67bc3ab263d005fbf4',
  legacyInstallerSha256:'a0b517070cbcc684ea574aec674d41c2a85717fd8e7481574e67d1842c58a683',
  exeSha256:'9a17d1097ea7e68e599341a0b2fbb66575d71ba9b64b8d42cb813098b4154404',
  asarSha256:'1ae5a3747cc48ae44188e9fff26a2c97e707ca2679b4b97bbc2d96631aa025ed',
}
let phase = 'context'
let result
const done = status => fs.writeFileSync(result, JSON.stringify({phase, status}),{flag:'wx'})
async function run() {
  const env=process.env
  requireHosted()
  assert.ok(process.versions.node.startsWith('24.') && env.CI==='true' && /^win25(?:-vs2026)?$/i.test(env.ImageOS))
  assert.ok(process.argv.length===4 && process.argv[2]==='--stage')
  const stage=local(process.argv[3])
  assert.equal(normalize(path.dirname(stage)),normalize(local(env.RUNNER_TEMP)))
  assert.match(path.basename(stage),/^stable-upgrade-[a-zA-Z0-9_-]+$/)
  const at = (...parts) => path.join(stage,...parts)
  const before=JSON.parse(fs.readFileSync(local(at('old.json')),'utf8'))
  assert.ok(before.runId===env.GITHUB_RUN_ID && /^[1-9]\d*$/.test(before.runId))
  assert.ok(before.version==='0.25.1' && before.registryHive==='HKCU' && before.installationExitCode===0 && before.updateSourceVerified===true)
  for(const [k,v] of Object.entries(expected)) assert.equal(before[k],v)
  const exe=local(at('Nomi','Nomi.exe'))
  const asar=local(at('Nomi','resources','app.asar'))
  assert.equal(normalize(before.installedExe),normalize(exe))
  assert.equal(normalize(before.pendingDir),normalize(at('local','nomi-updater','pending')))
  assert.equal(normalize(before.pendingExe),normalize(at('local','nomi-updater','pending','Nomi-win-x64.exe')))
  assert.equal(normalize(before.settingsDir),normalize(at('profile','settings')))
  fs.mkdirSync(at('driver')) // one empty runner, one attempt, no reuse
  result=at('driver','status.json')
  phase='runtime'
  const repo=local(path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'))
  const forLauncher=createRequire(path.join(repo,'tests','ux','_launchApp.mjs'))
  const runtime=local(path.dirname(forLauncher.resolve('electron')))
  assert.ok(normalize(runtime).startsWith(normalize(path.join(repo,'node_modules'))+path.sep))
  assert.equal(fs.readFileSync(local(path.join(runtime,'path.txt')),'utf8'),'electron.exe')
  assert.ok(fs.lstatSync(local(path.join(runtime,'dist','electron.exe'))).isFile())
  // Retain only runner identity and Windows essentials. Never copy provider credentials.
  for (const key of Object.keys(env)) {
    if (!/^(SystemRoot|windir|SystemDrive|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|OS|CI|RUNNER_(TEMP|ENVIRONMENT|ARCH|OS)|GITHUB_(ACTIONS|REPOSITORY|EVENT_NAME|RUN_ID|RUN_ATTEMPT))$/i.test(key)) delete env[key]
  }
  for(const folder of ['profile','home','local','roaming','tmp','feel']) fs.mkdirSync(at(folder))
  const system=env.SystemRoot
  Object.assign(env,{
    PATH:[path.dirname(process.execPath),path.join(system,'System32'),path.join(system,'System32','WindowsPowerShell','v1.0'),system].join(';'),
    ComSpec:path.join(system,'System32','cmd.exe'),PATHEXT:'.COM;.EXE;.BAT;.CMD',
    TEMP:at('tmp'),TMP:at('tmp'),TMPDIR:at('tmp'),HOME:at('home'),USERPROFILE:at('home'),
    HOMEDRIVE:stage.slice(0,2),HOMEPATH:at('home').slice(2),
    LOCALAPPDATA:at('local'),APPDATA:at('roaming'),EVIDENCE_DIR:at('feel'),
    TSX_DISABLE_CACHE:'1',NOMI_INTAKE_ENDPOINT:'',NOMI_INTAKE_TOKEN:'',NOMI_MCP_HTTP_PORT:'0',
    NOMI_TEST_NETWORK_GUARD:'1',NOMI_E2E_PRODUCTION_FIXTURE:'0',
  })
  phase='installed-identity'
  const require=createRequire(import.meta.url)
  const cfg=require('js-yaml').load(fs.readFileSync(local(at('Nomi','resources','app-update.yml')),'utf8'))
  assert.ok(cfg.provider==='github' && cfg.owner==='aqm857886159' && cfg.repo==='Nomi' &&
    !cfg.private && !cfg.token && (!cfg.host||cfg.host==='github.com') && (!cfg.protocol||cfg.protocol==='https') &&
    (!cfg.channel||cfg.channel==='latest') && cfg.updaterCacheDirName==='nomi-updater')
  const pendingDir=path.join(env.LOCALAPPDATA,cfg.updaterCacheDirName,'pending')
  assert.ok(!fs.existsSync(path.dirname(pendingDir)))
  assert.equal(await sha256(exe),expected.exeSha256)
  assert.equal(await sha256(asar),expected.asarSha256)
  const {launchNomiApp}=await import('../ux/_launchApp.mjs')
  phase='old-launch'
  const session=await launchNomiApp({
    name:'stable-update-once', executablePath:exe, tempRoot:at('profile'),
    isolate:true, syntheticCredentialStorage:true, requireSingleInstance:true, waitForWindow:false,
  })
  phase='old-window'
  const win=await session.app.firstWindow({timeout:60000})
  await win.waitForLoadState('domcontentloaded',{timeout:30000})
  const m=await session.app.evaluate(({app})=>({
    pid:process.pid, parent:process.ppid, appPath:app.getAppPath(), user:app.getPath('userData'),
    e2e:process.env.NOMI_E2E, single:process.env.NOMI_E2E_ALLOW_MULTI_INSTANCE,
    local:process.env.LOCALAPPDATA, quiet:!!globalThis.__nomiQuietWalk
  }))
  const child=session.app.process()
  assert.ok(m.quiet && m.e2e==='1' && m.single==='0')
  assert.ok(m.pid===child.pid || (m.parent===child.pid && /cmd[.]exe$/i.test(child.spawnfile)))
  assert.equal(normalize(local(m.appPath)),normalize(asar))
  assert.equal(normalize(local(m.user)),normalize(at('profile','user-data')))
  assert.equal(normalize(local(m.local)),normalize(env.LOCALAPPDATA))
  assert.equal(normalize(session.settingsDir),normalize(before.settingsDir))
  phase='empty-library'
  await win.locator('[data-library-first-run]').waitFor({state:'visible',timeout:60000})
  phase='single-check'
  await requestUpdateOnce({session:{...session,win},installedExe:exe,pendingDir,
    publisherConfigured:cfg.publisherName != null,publishedSha256:before.publishedSha256,out:at('ui')})
  done('restart-request-only')
}
run().catch(()=>{
  if (result) try { done('stopped') } catch {}
  process.stderr.write('Stable update stopped at '+phase+'. No second attempt.\n')
  process.exitCode=1
})
// No app.close(), forced quit, second launch, synthetic success or global key input.
