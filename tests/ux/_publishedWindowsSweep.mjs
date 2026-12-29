import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const tag = 'ee69feca7ea48e292b619eb925a3aeb6141ec044'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const entry = 'tests/ux/windows-freeze-sweep.walk.mjs'
const source = path.join(root, 'source')
const git = (...args) => execFileSync('git', args, {cwd: source, encoding: 'utf8'}).trim()
const bin = path.join(process.env.RUNNER_TEMP, 'published-package', 'Nomi.exe')
const shots = path.join(source, 'tests/ux/shots/windows-freeze-sweep')
assert.equal(process.platform, 'win32')
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch')
assert.equal(process.env.GITHUB_REF, 'refs/heads/test/windows-release-sweep-0251')
assert.equal(process.env.GITHUB_REPOSITORY.toLowerCase(), 'aqm857886159/nomi')
assert.equal(process.env.SWEEP_SHA, tag)
assert.equal(git('rev-parse','HEAD'), tag)
assert.equal(git('status','--porcelain','--untracked-files=normal'), '')
assert.equal(git('rev-parse','HEAD:' + entry), '069b6c350222c14ed6a218352755a69e7f195c8e')
assert.equal(fs.realpathSync.native(bin).toLowerCase(), bin.toLowerCase())
assert.equal(fs.statSync(bin).size, 235533824)
assert(!fs.existsSync(shots))
const prepared = fs.readFileSync(path.join(root, entry))
assert.equal(createHash('sha256').update(prepared.toString('utf8').replace(/\r\n/g,'\n')).digest('hex'), '131bfd8275139ba0e67a0d88ac179c6d8b2c56bfb0495495c0c8daf6849105c5')
// Keep all helpers, fixtures, the launcher and the app at the tag. Only the UI probe is adapted.
fs.writeFileSync(path.join(source, entry), prepared)
assert.equal(git('diff','--name-only'), entry)
const steps = [...prepared.toString('utf8').matchAll(/await step\('([^']+)'/g)].map(m => m[1])
assert.equal(steps.length, 12)
const safeKeys = ['SystemRoot','WINDIR','ComSpec','PATHEXT','SystemDrive','ProgramFiles','ProgramData','OS','Path','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE']
const results = []
for (const held of [false,true]) {
  const fresh = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'sweep-'))
  const env = Object.fromEntries(safeKeys.filter(k=>process.env[k]).map(k=>[k,process.env[k]]))
  for(const name of ['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP','XDG_CONFIG_HOME']){
    env[name] = path.join(fresh,name)
    fs.mkdirSync(env[name])
  }
  Object.assign(env, { NOMI_DISABLE_AUTO_UPDATE:'1', NOMI_TEST_NETWORK_GUARD:'1', NOMI_WALK_FOREGROUND_OK:'1',
    SWEEP_EXE:bin, SWEEP_SHA:tag, SWEEP_RUNNER:'windows-2025-hosted' })
  const id = held ? 'published-held' : 'published'
  const dest = path.join(shots,id)
  assert(!fs.existsSync(dest))
  const run = spawnSync(process.execPath,[entry,'--label','published',...(held?['--held']:[])],{
    cwd:source,env,stdio:['ignore','inherit','inherit'],windowsHide:true,timeout:15*60*1000,
  })
  if(run.error) throw run.error
  // Stop if launch or baseline was invalid. Do not mistake timeout or skip for a clean run.
  assert.equal(run.status, 0)
  const json = file => JSON.parse(fs.readFileSync(path.join(dest,file+'.json'),'utf8'))
  const report = json('report'), proof = json('observers')
  assert.equal(json('identity').packaged,true)
  assert.equal(report.held,held)
  assert.equal(report.label,id)
  assert.equal(report.freezeMs,1000)
  assert.deepEqual(report.steps.map(s=>s.name),steps)
  assert.deepEqual(report.leftoverLocks,[])
  assert.deepEqual(report.pageErrors,[])
  assert.equal(proof.jobs,1)
  assert.equal(proof.confirmedHolds > 0,held)
  assert.equal(proof.focusPairs.length,3)
  report.steps.forEach((s,i)=>{
    assert(s.ok && s.frameGap>0 && s.frameGap<=1000 && s.reading.frames>0)
    assert.deepEqual(s.gpuGone,[])
    assert(fs.statSync(path.join(dest,String(i+1).padStart(2,'0')+'.png')).size>0)
  })
  results.push({id,maxFrameMs:Math.max(...report.steps.map(s=>s.frameGap)),heldFiles:proof.confirmedHolds})
}
console.log('Visual inspection pending', results)
