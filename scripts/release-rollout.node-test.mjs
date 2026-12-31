import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import test from 'node:test'
import yaml from 'js-yaml'
import { makeTempDir } from './_test-temp.mjs'
import { installers, LATEST_API_PATH, RELEASES_PATH, SITE } from './marketing/downloads.mjs'
import { METADATA, percentage, planMetadata, planPause, rollout, runRollout } from './release-rollout.mjs'
const sha = t => crypto.createHash('sha256').update(t).digest('hex')
const matrix = { percentages: [20, 100], invalidPercentages: [undefined, '', 0, 101, -1, 1.5, '20x', 'NaN', '1e1'] }
function fixture(value) {
  const text = `version: 1.2.3\nfiles:\n  - url: installer.zip\n    sha512: unchanged\n    size: 42\n${value === undefined ? '' : `stagingPercentage: ${value}\n`}`
  return { 'latest.yml': text, 'latest-mac.yml': text, 'SHA256SUMS.txt': METADATA.map(n => `${sha(text)}  ${n}\n`).join('') + 'a'.repeat(64) + '  installer.zip\n' }
}
for (const n of matrix.percentages) test(`manifest fixture writes ${n} on both platforms with valid checksums`, () => {
  const original = fixture(), plan = planMetadata(original, n, '1.2.3')
  for (const name of METADATA) {
    const doc = yaml.load(plan.files[name]);assert.equal(doc.stagingPercentage, n)
    assert.deepEqual(doc.files, yaml.load(original[name]).files)
    assert.ok(plan.files['SHA256SUMS.txt'].includes(`${sha(plan.files[name])}  ${name}`))
  }
  assert.ok(plan.files['SHA256SUMS.txt'].includes('a'.repeat(64) + '  installer.zip'))
})
for (const n of matrix.invalidPercentages) test(`reject invalid percentage ${n}`, () => assert.throws(() => percentage(n), /整数/))
for (const mutation of [files => delete files['latest-mac.yml'], files => files['latest.yml'] += 'stagingPercentage: 10\nstagingPercentage: 20\n', files => files['latest-mac.yml'] = '[]', files => files['latest-mac.yml'] = files['latest-mac.yml'].replace('1.2.3', '1.2.2'), files => files['SHA256SUMS.txt'] = 'bad']) test('invalid platform metadata fails before local writes', () => {
  const dir = makeTempDir('nomi-release-fixture-');const files = fixture();mutation(files)
  try {
    for (const [n,t] of Object.entries(files)) fs.writeFileSync(path.join(dir,n),t)
    assert.throws(() => runRollout(['prepare','--dir',dir,'--tag','v1.2.3','--percentage','20','--yes'], { log() {} }))
    assert.equal(fs.readFileSync(path.join(dir,'latest.yml'),'utf8'), files['latest.yml'])
  } finally { fs.rmSync(dir,{recursive:true,force:true}) }
})
const prior = { id: 1, tag_name: 'v1.2.2', draft: false, prerelease: false,
  assets: Object.values(installers).map(({ file }) => ({ name: file, state: 'uploaded', size: 1 })) }
test('pause preserves YAML and requests prerelease; missing previous stable is rejected', () => {
  const files = fixture(20), r = {...prior,id:2,tag_name:'v1.2.3'}
  assert.deepEqual(planPause(r,prior,files).files, files)
  assert.equal(planPause(r,prior,files).prerelease,true)
  for(const prev of [undefined,{...prior,tag_name:'v1.2.4'},{...prior,prerelease:true},{...prior,assets:[]}]) assert.throws(()=>planPause(r,prev,files))
})
function remote() {
  const files=fixture(20), calls=[], release={id:2,tag_name:'v1.2.3',draft:false,prerelease:false,immutable:false,updated_at:'fixed'}
  let latest=release
  const gh=args=>{
    calls.push(args)
    if(args[0]==='api') {
      const endpoint=args[1]
      if(endpoint.endsWith('immutable-releases')) return JSON.stringify({enabled:false})
      if(endpoint.endsWith('releases/latest')) return JSON.stringify(latest)
      if(endpoint.includes('releases?')) { assert.ok(args.includes('--jq'),'project release list before it enters bounded stdout');return JSON.stringify([release,prior]) }
      return JSON.stringify(release)
    }
    if(args[1]==='download') { const dir=args[args.indexOf('--dir')+1];for(const [n,t] of Object.entries(files))fs.writeFileSync(path.join(dir,n),t) }
    if(args[1]==='upload') for(const n of args.slice(3,args.indexOf('--repo')))files[path.basename(n)]=fs.readFileSync(n,'utf8')
    if(args[1]==='edit'){release.prerelease=true;latest=prior}
    return ''
  }
  return {gh,calls,files,release}
}
for(const action of ['full','pause']) for(const yes of [false,true])test(`${action} public mutation requires yes=${yes}, prints first, reads back`,()=>{
  const r=remote();let printed=false
  const gh=args=>{if(['edit','upload'].includes(args[1]))assert.equal(printed,true);return r.gh(args)}
  runRollout([action,'--tag','v1.2.3',...(yes?['--yes']:[])],{gh,log(){printed=true}})
  assert.equal(r.calls.some(a=>['upload','edit'].includes(a[1])),yes)
  if(action==='full')assert.equal(yaml.load(r.files['latest.yml']).stagingPercentage,yes?100:20)
  else assert.equal(r.release.prerelease,yes)
})
/** 官网存的那份：头几次还是旧的（GitHub 没全换过来），之后跟上。 */
function site(r, { late = 0, down = false } = {}) {
  const asked = [], old = JSON.stringify({ tag_name: 'v0.0.1' })
  const ask = async (url, init) => {
    asked.push([init.method, url])
    if (down) throw new Error('no route')
    const latest = asked.length <= late ? old : JSON.stringify({ tag_name: r.release.prerelease ? 'v1.2.2' : 'v1.2.3' })
    const files = Object.fromEntries(METADATA.map(n => [`${RELEASES_PATH}/download/v1.2.3/${n}`, r.files[n]]))
    return new Response(JSON.stringify({ at: 1, answers: { [LATEST_API_PATH]: latest, ...files } }))
  }
  return { asked, deps: { gh: r.gh, ask, log() {}, wait: async () => {} } }
}
for (const action of ['full', 'pause']) test(`${action} makes the site save the new answers and waits until they match`, async () => {
  const s = site(remote(), { late: 2 })
  await rollout([action, '--tag', 'v1.2.3', '--yes'], s.deps)
  assert.deepEqual(s.asked, Array(3).fill(['POST', `${SITE}${LATEST_API_PATH}`]))
  const plan = site(remote())
  await rollout([action, '--tag', 'v1.2.3'], plan.deps)
  assert.deepEqual(plan.asked, [])
})
for (const [name, broken] of [['stays behind', { late: 99 }], ['cannot be reached', { down: true }]]) test(`pause goes red when the site ${name}, and says GitHub is already paused`, async () => {
  const r = remote(), s = site(r, broken)
  await assert.rejects(rollout(['pause', '--tag', 'v1.2.3', '--yes'], s.deps), /GitHub 那头已经改好，官网存的那份没换成/)
  assert.equal(r.release.prerelease, true)
})
test('immutable release refuses full before downloading',()=>{
  const r=remote();r.release.immutable=true
  assert.throws(()=>runRollout(['full','--tag','v1.2.3','--yes'],{gh:r.gh}),/不可变/)
  assert.equal(r.calls.some(a=>a[1]==='upload'),false)
})
test('release workflow uses the single metadata writer after validation and before upload',()=>{
  const text=fs.readFileSync(new URL('../.github/workflows/desktop-release.yml',import.meta.url),'utf8')
  const workflow=yaml.load(text),job=workflow.jobs.promote,steps=job.steps
  assert.equal(workflow.on.workflow_dispatch.inputs.staging_percentage.default,'20')
  assert.equal(job.env.STAGING_PERCENTAGE,'${{ inputs.staging_percentage }}')
  const writers=steps.filter(s=>s.run?.includes('release-rollout.mjs'))
  assert.equal(writers.length,1)
  assert.equal(writers[0].run,'node scripts/release-rollout.mjs prepare --dir publish --tag "$RELEASE_TAG" --percentage "$STAGING_PERCENTAGE" --yes')
  assert.ok(steps.indexOf(writers[0])>steps.findIndex(s=>s.name==='Prepare and checksum public assets'))
  assert.ok(steps.indexOf(writers[0])<steps.findIndex(s=>s.name==='Upload and verify the exact RC artifacts'))
  for(const step of steps.filter(s=>s!==writers[0]))assert.doesNotMatch(step.run??'',/stagingPercentage|(?:sed|python|node\s+-[ep])[^\n]*(?:latest|publish|\.yml)/)
})

test('pause searches all pages for the highest lower stable version', () => {
  const r = remote()
  const gh = args => {
    if (args[1].includes('releases?')) {
      return JSON.stringify(args[1].endsWith('&page=1')
        ? [...Array(99).fill({ ...prior, tag_name: 'v1.2.10' }), { ...prior, tag_name: 'v1.1.99', id: 7 }]
        : [prior, { ...prior, tag_name: 'v1.2.1', id: 8 }])
    }
    return r.gh(args)
  }
  const plan = runRollout(['pause', '--tag', 'v1.2.3'], { gh, log() {} })
  assert.equal(plan.previous, prior.tag_name)
  assert.equal(plan.previousId, prior.id)
})

test('pause rejects any other latest identity or incomplete download set', () => {
  for (const change of [{ id: 9 }, { tag_name: 'v1.1.0' }, { assets: prior.assets.slice(1) }]) {
    const r = remote()
    const gh = args => r.release.prerelease && args[1].endsWith('releases/latest')
      ? JSON.stringify({ ...prior, ...change }) : r.gh(args)
    assert.throws(() => runRollout(['pause', '--tag', 'v1.2.3', '--yes'], { gh, log() {} }), /暂停读回失败|缺少安装包/)
  }
})
