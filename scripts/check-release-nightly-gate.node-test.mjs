import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { load } from 'js-yaml'
import { WALK_SKIPPED_EXIT_CODE } from '../tests/ux/_walkSkipCode.mjs'
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import { evaluateNightlyGate, checkReleaseNightly } from './check-release-nightly-gate.mjs'
import { candidateSha, eight, evaluationDate, fixture, packaged, perf, repository, waiver } from './testSupport/releaseNightlyFixture.mjs'

const workflow = (file) => load(fs.readFileSync(new URL(`../.github/workflows/${file}.yml`, import.meta.url), 'utf8'))
const gateScript = fileURLToPath(new URL('./check-release-nightly-gate.mjs', import.meta.url))
const manifestPath = 'docs/release/0.26-blockers.json'
const manifest = JSON.parse(fs.readFileSync(new URL(`../${manifestPath}`, import.meta.url), 'utf8'))
// Only the fixture assigns PRs to pending work. Never trust a local "merged" flag.
const resolved = { blockers: manifest.blockers.map(({ pr, title }, i) => ({ pr: pr ?? 90000 + i, title })) }
const mergedPull = (number) => ({
  number, merged: true, merged_at: '2026-12-20T04:59:06Z', merge_commit_sha: number.toString(16).padStart(40, '0'),
})

test('Dec 19 eight-red replay — BLOCK all 8 unwaived walks', (t) => {
  const result = evaluateNightlyGate(fixture(eight))
  assert.equal(result.ok, false)
  assert.deepEqual(result.blockingWalks.toSorted(), eight.toSorted())
  for (const walk of eight) assert.ok(result.errors.some((line) => line.includes(walk)), walk)
  t.diagnostic(`BLOCK ${result.blockingWalks.join(', ')}`)
})

test('all-green Nightly — PASS with 0 red walks', () => {
  const result = evaluateNightlyGate(fixture())
  assert.equal(result.ok, true, result.errors.join('\n'))
  assert.deepEqual(result.warnings, [])
  assert.deepEqual(result.blockingWalks, [])
})

test('promotion checks the validated and checked-out RC before any release write', () => {
  const release = workflow('desktop-release')
  assert.deepEqual(release.permissions, { actions: 'read', contents: 'write' })
  const steps = release.jobs.promote.steps
  const gates = steps.filter((step) => step.run?.includes('check-release-nightly-gate.mjs'))
  assert.equal(gates.length, 1)
  const [gate] = gates
  assert.equal(gate.if, undefined)
  assert.equal(gate['continue-on-error'], undefined)
  assert.equal(gate.env.RC_SHA, '${{ steps.manifest.outputs.sha }}')
  assert.equal(gate.env.GH_TOKEN, '${{ secrets.GITHUB_TOKEN }}')
  assert.equal(gate.env.BLOCKER_MANIFEST, undefined)
  assert.equal(release.jobs.promote.env.RELEASE_TAG, '${{ inputs.tag }}')
  assert.doesNotMatch(gate.name, /0\.26/)
  assert.equal(steps.find((step) => step.uses?.startsWith('actions/checkout@')).with['fetch-depth'], 0)
  assert.equal(gate.run, 'node scripts/check-release-nightly-gate.mjs')
  const checkout = steps.findIndex((step) => step.run?.includes('git checkout --detach "$RC_SHA"'))
  const fetchMain = steps.findIndex((step) => step.run?.includes('git fetch origin main --tags'))
  assert.ok(fetchMain >= 0 && fetchMain < checkout)
  assert.equal(steps[fetchMain].if, undefined)
  assert.equal(steps[fetchMain]['continue-on-error'], undefined)
  assert.ok(checkout >= 0 && checkout < steps.indexOf(gate))
  for (const step of steps.filter((s) => /git tag |git push |gh release |prepare-assets/.test(s.run))) {
    assert.ok(steps.indexOf(gate) < steps.indexOf(step), step.name)
  }
})

test('Dec 19 run 50470088904 — BLOCK its five actual red walks plus separate no-data perf smoke', () => {
  const reds = [eight[7], 'tests/ux/composer-b3.walk.mjs', 'tests/ux/composer-params.walk.mjs',
    eight[6], 'tests/ux/new-node-composer-in-view.walk.mjs']
  const input = fixture([...reds, perf], [], reds)
  input.rows[1].status = 124
  const result = evaluateNightlyGate(input)
  assert.equal(result.ok, false)
  assert.deepEqual(result.blockingWalks, reds)
  assert.ok(result.errors.includes(`Perf smoke failed: ${perf}`))
})

test('a waiver expired yesterday — BLOCK and keep the walk in the list', () => {
  const result = evaluateNightlyGate(fixture([waiver.walk], [{ ...waiver, expires_on: '2026-12-19' }]))
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /Expired waiver/)
  assert.deepEqual(result.blockingWalks, [waiver.walk])
  assert.deepEqual(result.warnings, [])
})

test('valid waiver through its inclusive UTC end date — PASS with explicit audit warning', () => {
  for (const expires_on of [evaluationDate, '2026-12-21']) {
    const input = fixture([waiver.walk], [{ ...waiver, expires_on, issue: 'https://example.org/issues/1' }])
    input.run.event = 'workflow_dispatch'
    const result = evaluateNightlyGate(input)
    assert.equal(result.ok, true, result.errors.join('\n'))
    assert.deepEqual(result.warnings, [`::warning title=release-nightly-gate::WAIVED ${waiver.walk} owner=@test-owner expires_on=${expires_on}`])
    assert.deepEqual(result.blockingWalks, [])
  }
})

test('one waiver covers only its exact ID — list every remaining blocker', () => {
  const result = evaluateNightlyGate(fixture(eight, [waiver]))
  assert.equal(result.ok, false)
  assert.deepEqual(result.blockingWalks, eight.slice(1))
  assert.equal(result.warnings.length, 1)
  for (const walk of [waiver.walk.toUpperCase(), '*', waiver.walk.slice(0, -1)]) {
    assert.deepEqual(evaluateNightlyGate(fixture([waiver.walk], [{ ...waiver, walk }])).blockingWalks, [waiver.walk])
  }
})

test('malformed waiver files, missing or blank fields, bad dates and duplicates — BLOCK even on green', () => {
  const invalid = [null, {}, { waivers: {} }, { waivers: [null] }, { waivers: [waiver, { ...waiver, owner: 'other' }] },
    { waivers: [{ ...waiver, walk: '*' }] }, { waivers: [{ ...waiver, issue: 'bad link' }] }]
  for (const field of ['walk', 'owner', 'reason', 'expires_on']) {
    const incomplete = { ...waiver }
    delete incomplete[field]
    invalid.push({ waivers: [incomplete] }, { waivers: [{ ...waiver, [field]: '   ' }] })
  }
  for (const expires_on of ['2026-12-32', '2027-02-29', '2026-1-3', 'tomorrow']) {
    invalid.push({ waivers: [{ ...waiver, expires_on }] })
  }
  for (const waiverFile of invalid) {
    const result = evaluateNightlyGate({ ...fixture(), waiverFile })
    assert.equal(result.ok, false, JSON.stringify(waiverFile))
    assert.match(result.errors.join('\n'), /waiver/i)
  }
})

test('missing, incomplete, cancelled or unrelated Nightly — BLOCK', () => {
  for (const changes of [null, { status: 'in_progress' }, { status: 'queued' }, { conclusion: 'cancelled' },
    { conclusion: 'timed_out' }, { conclusion: null }, { head_sha: 'a'.repeat(40) }, { path: 'other.yml' },
    { head_repository: { full_name: 'other/Nomi' } }, { event: 'pull_request' }, { run_attempt: 0 }]) {
    const input = fixture()
    input.run = changes && { ...input.run, ...changes }
    assert.equal(evaluateNightlyGate(input).ok, false, JSON.stringify(changes))
  }
})

test('incomplete, mixed-attempt, corrupt or contradictory batch evidence — BLOCK', () => {
  const cases = {
    'missing manifest': (f) => f.manifests.pop(),
    'changed inventory': (f) => f.manifests[0].walks.pop(),
    'stale attempt': (f) => { f.run.run_attempt++ },
    'other SHA': (f) => { f.sentinels[0].sha = '0'.repeat(40) },
    'other run': (f) => { f.manifests[0].run = '123' },
    'running batch': (f) => { f.sentinels[1].result = 'running' },
    'missing result': (f) => f.rows.pop(),
    'duplicate result': (f) => f.rows.push(f.rows[0]),
    'skipped walk': (f) => { f.rows[0].status = WALK_SKIPPED_EXIT_CODE },
    'invalid exit code': (f) => { f.rows[0].status = NaN },
    'unexpected walk': (f) => { f.rows[0].walk = 'extra' },
    'mismatched batch': (f) => { f.rows[0].batch = '1' },
    'failed report': (f) => { f.jobs.at(-1).conclusion = 'failure' },
    'missing job': (f) => f.jobs.shift(),
    'other job attempt': (f) => { f.jobs[0].run_attempt++ },
    'unexplained failure': (f) => { f.run.conclusion = 'failure' },
    'invalid date': (f) => { f.evaluationDate = '2026-02-29' },
  }
  for (const [name, change] of Object.entries(cases)) {
    const input = fixture()
    change(input)
    assert.equal(evaluateNightlyGate(input).ok, false, name)
  }
})

test('a waived red cannot mask a failed rehearsal, alone or beside it', () => {
  for (const input of [fixture(), fixture([waiver.walk], [waiver])]) {
    const rehearsal = input.jobs.find((job) => job.name === 'Walk batch paid-rehearsal')
    rehearsal.conclusion = rehearsal.steps[0].conclusion = 'failure'
    input.sentinels[3].result = 'failure'
    input.run.conclusion = 'failure'
    const result = evaluateNightlyGate(input)
    assert.equal(result.ok, false)
    assert.match(result.errors.join('\n'), /Walk batch paid-rehearsal/)
  }
})

test('a failed packaged smoke requires its own waiver', () => {
  const result = evaluateNightlyGate(fixture([packaged]))
  assert.equal(result.ok, false)
  assert.deepEqual(result.blockingWalks, [packaged])
  assert.equal(evaluateNightlyGate(fixture([packaged], [{ ...waiver, walk: packaged }])).ok, true)
})

function runList(runs) {
  return JSON.stringify({ total_count: runs.length, workflow_runs: runs })
}

const previousSha = 'a'.repeat(40)
const baseline = 'b'.repeat(40)
const checkup = {
  baseline,
  layers: [{ name: 'walks', status: 'verified' }, { name: 'media', status: 'blocked', reason: 'Private assets unavailable' }],
  findings: [
    { severity: 'P0', disposition: 'fixed:401' },
    { severity: 'P1', disposition: 'fixed:402' },
    { severity: 'P2', disposition: 'deferred:next release' },
    { severity: 'P3', disposition: 'notABug:documented behavior' },
  ],
}

function checkFixture({ expected, waiverFile, releaseDir, blockerPath, checkupPath,
  blockerFile = releaseDir ? undefined : resolved, pull = mergedPull, isAncestor = () => true,
  releaseTag = 'v0.26.0', checkupFile = releaseDir ? undefined : checkup }, actions) {
  const prefix = `repos/${repository}/pulls/`
  const gh = (args) => args[0] === 'api' && args[1].startsWith(prefix)
    ? JSON.stringify(pull(Number(args[1].slice(prefix.length)))) : actions(args)
  return checkReleaseNightly({
    candidateSha, repository, expected, gh, waiverFile, blockerFile, isAncestor, releaseTag,
    checkupFile, releaseDir, blockerPath, checkupPath, previousRelease: () => previousSha,
  })
}

function waiverRepo(t) {
  const cwd = makeTempDir('nomi-release-waivers-')
  t.after(() => cleanupTestTemp(cwd))
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key]
  const git = (...args) => execFileSync('git', [
    '-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'commit.gpgsign=false', ...args,
  ], { cwd, env, stdio: 'pipe' })
  git('init', '-q', '-b', 'candidate')
  const releaseDir = path.join(cwd, 'docs/release')
  fs.mkdirSync(releaseDir, { recursive: true })
  git('commit', '--allow-empty', '-qm', 'no waiver file')
  git('tag', 'origin/main') // A short name must not supply a missing remote-tracking ref.
  const write = (file) => {
    fs.writeFileSync(path.join(releaseDir, 'nightly-waivers.json'), file)
    git('add', 'docs/release')
    git('commit', '-qm', 'candidate')
  }
  const publish = () => git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  const check = (reds) => replay({
    ...fixture(reds), waiverFile: undefined, releaseDir, blockerFile: resolved, checkupFile: checkup,
  })
  return { write, publish, check }
}

test('fetched main waivers govern the same RC even when the checked-out list differs', (t) => {
  const { write, publish, check } = waiverRepo(t)
  const approved = JSON.stringify({ waivers: [{ ...waiver, expires_on: '2999-01-01' }] })
  const none = JSON.stringify({ waivers: [] })
  write(approved)
  publish()
  write(none)
  const result = check([waiver.walk])
  assert.equal(result.ok, true, result.errors.join('\n'))
  assert.equal(result.warnings.length, 1)
  assert.deepEqual(check([waiver.walk, eight[1]]).blockingWalks, [eight[1]])
  publish()
  write(approved)
  assert.deepEqual(check([waiver.walk]).blockingWalks, [waiver.walk])
})

test('fetched main waivers must exist and parse even for a green RC', (t) => {
  const { write, publish, check } = waiverRepo(t)
  assert.throws(() => check(), /refs\/remotes\/origin\/main/)
  publish()
  write(JSON.stringify({ waivers: [] }))
  assert.throws(() => check(), /nightly-waivers\.json/)
  write('{')
  publish()
  write(JSON.stringify({ waivers: [] }))
  assert.throws(() => check(), SyntaxError)
})

test('GitHub lookup never falls back to a green run when the newest run is unfinished or missing', () => {
  const input = fixture()
  const { run } = input
  const newer = { ...run, id: run.id + 1, run_number: 87, status: 'in_progress' }
  for (const response of [runList([]), runList([run, newer]), runList([newer, run]), runList([{ ...run, head_sha: 'f'.repeat(40) }]),
    'broken JSON', '{"total_count":2,"workflow_runs":[]}']) {
    const calls = []
    const gh = (args) => { calls.push(args); return response }
    assert.throws(() => checkFixture(input, gh))
    assert.deepEqual(calls, [['api', `repos/${repository}/actions/workflows/nightly-walkthroughs.yml/runs?head_sha=${candidateSha}&per_page=100`]])
  }
  const gh = () => { throw new Error('GitHub unavailable') }
  assert.throws(() => checkFixture(input, gh), /GitHub unavailable/)
})

// Actual gh run download --pattern layout. Exercise disk parsing and the same
// Actions routes used by the release job without requiring any live API access.
function replay(input, alter = () => {}) {
  const { run, expected, jobs, manifests, sentinels, rows } = input
  return checkFixture(input, (args) => {
    if (args[0] === 'api') {
      if (args[1].includes('/workflows/')) return runList([run])
      assert.equal(args[1], `repos/${repository}/actions/runs/${run.id}/attempts/1/jobs?per_page=100`)
      return JSON.stringify({ total_count: jobs.length, jobs })
    }
    assert.deepEqual(args.slice(0, -1), ['run', 'download', String(run.id), '--repo', repository, '--pattern', 'nightly-walks-*', '--dir'])
    const root = args.at(-1)
    for (const [index, { batch }] of expected.entries()) {
      const dir = path.join(root, `nightly-walks-${batch}`)
      fs.mkdirSync(dir)
      fs.writeFileSync(path.join(dir, `selected-${batch}.json`), JSON.stringify(manifests[index]))
      fs.writeFileSync(path.join(dir, `batch-${batch}.json`), JSON.stringify(sentinels[index]))
      const lines = rows.filter((row) => row.batch === batch).map((r) => [r.walk, r.status, r.seconds, r.log].join('\t'))
      fs.writeFileSync(path.join(dir, `results-${batch}.tsv`), lines.join('\n') + '\n')
    }
    alter(path.join(root, 'nightly-walks-0'))
  })
}

test('#1924 §1 — green Nightly still BLOCKs #2070 and every other unmerged PR', () => {
  const unmerged = [2070, 2119, 2380]
  const pull = (pr) => unmerged.includes(pr)
    ? { ...mergedPull(pr), merged: false, merged_at: null }
    : mergedPull(pr)
  for (const blockerFile of [resolved, manifest]) {
    assert.throws(() => replay({ ...fixture(), pull, blockerFile }), (error) => {
      for (const pr of unmerged) assert.ok(error.message.includes(`#${pr} unmerged`))
      for (const { id } of blockerFile.blockers) if (id) assert.ok(error.message.includes(`${id} pending`))
      return true
    })
  }
})

test('0.25 without a checkup receipt — BLOCK even on green', (t) => {
  const tmpDir = makeTempDir('nomi-release-gate-no-checkup-')
  t.after(() => cleanupTestTemp(tmpDir))
  assert.throws(() => checkReleaseNightly({
    ...fixture(), releaseTag: 'v0.25.0', releaseDir: tmpDir, blockerFile: resolved, gh: () => assert.fail('unexpected GitHub call'),
  }), /Missing.*0\.25-checkup\.json/)
})

test('v0.25.1 reads 0.25-blockers.json and 0.25-checkup.json from releaseDir and passes when valid', (t) => {
  const tmpDir = makeTempDir('nomi-release-gate-')
  t.after(() => cleanupTestTemp(tmpDir))
  // Exact #2139 shape: { description, blockers }, no "version" key.
  const blocker025 = {
    description: '0.25 release blockers',
    blockers: [{ pr: 501, title: 'Patch fix' }],
  }
  const checkup025 = {
    baseline,
    layers: [{ name: 'walks', status: 'verified' }],
    findings: [{ severity: 'P1', disposition: 'fixed:502' }],
  }
  fs.writeFileSync(path.join(tmpDir, '0.25-blockers.json'), JSON.stringify(blocker025))
  fs.writeFileSync(path.join(tmpDir, '0.25-checkup.json'), JSON.stringify(checkup025))

  const result = replay({
    ...fixture(),
    releaseTag: 'v0.25.1',
    releaseDir: tmpDir,
  })
  assert.equal(result.ok, true, result.errors.join('\n'))
})

test('missing or unreadable major.minor manifest fails closed', (t) => {
  const tmpDir = makeTempDir('nomi-release-gate-missing-')
  t.after(() => cleanupTestTemp(tmpDir))
  const blocker025 = { description: '0.25 release blockers', blockers: [{ pr: 501, title: 'Patch fix' }] }
  const checkup025 = {
    baseline,
    layers: [{ name: 'walks', status: 'verified' }],
    findings: [],
  }

  // Missing blockers manifest
  fs.writeFileSync(path.join(tmpDir, '0.25-checkup.json'), JSON.stringify(checkup025))
  assert.throws(() => replay({
    ...fixture(), releaseTag: 'v0.25.1', releaseDir: tmpDir,
  }), /Missing blocker manifest.*0\.25-blockers\.json/)

  // Missing checkup receipt
  fs.unlinkSync(path.join(tmpDir, '0.25-checkup.json'))
  fs.writeFileSync(path.join(tmpDir, '0.25-blockers.json'), JSON.stringify(blocker025))
  assert.throws(() => replay({
    ...fixture(), releaseTag: 'v0.25.1', releaseDir: tmpDir,
  }), /Missing checkup receipt.*0\.25-checkup\.json/)

  // Unreadable / corrupt JSON manifest
  fs.writeFileSync(path.join(tmpDir, '0.25-checkup.json'), '{not-json')
  assert.throws(() => replay({
    ...fixture(), releaseTag: 'v0.25.1', releaseDir: tmpDir,
  }), /Unreadable checkup receipt.*0\.25-checkup\.json/)

  // CLI exits non-zero when versioned manifest is missing (use an unreleased synthetic tag so live docs/release/ never couples to this test)
  const cleanEnv = { ...process.env, RC_SHA: candidateSha, REPOSITORY: repository, RELEASE_TAG: 'v99.0.1' }
  delete cleanEnv.BLOCKER_MANIFEST
  const cli = spawnSync(process.execPath, [gateScript], { encoding: 'utf8', env: cleanEnv })
  assert.notEqual(cli.status, 0)
  assert.match(cli.stderr, /Missing blocker manifest.*99\.0-blockers\.json/)
})

test('manifest filename or release tag mismatch fails closed', (t) => {
  const tmpDir = makeTempDir('nomi-release-gate-mismatch-')
  t.after(() => cleanupTestTemp(tmpDir))
  const blocker025 = { description: '0.25 release blockers', blockers: [{ pr: 501, title: 'Patch fix' }] }
  const checkup025 = {
    baseline,
    layers: [{ name: 'walks', status: 'verified' }],
    findings: [],
  }

  // Wrong major.minor and patch-level filenames both fail closed for v0.25.1
  fs.writeFileSync(path.join(tmpDir, '0.25-blockers.json'), JSON.stringify(blocker025))
  for (const [wrongBlockerName, wrongCheckupName] of [
    ['0.26-blockers.json', '0.26-checkup.json'],
    ['0.25.1-blockers.json', '0.25.1-checkup.json'],
  ]) {
    const wrongBlockers = path.join(tmpDir, wrongBlockerName)
    const wrongCheckup = path.join(tmpDir, wrongCheckupName)
    fs.writeFileSync(wrongBlockers, JSON.stringify(blocker025))
    fs.writeFileSync(wrongCheckup, JSON.stringify(checkup025))
    assert.throws(() => replay({
      ...fixture(), releaseTag: 'v0.25.1', releaseDir: tmpDir, blockerPath: wrongBlockers,
    }), new RegExp(`blocker manifest filename mismatch: expected 0\\.25-blockers\\.json, got ${wrongBlockerName.replaceAll('.', '\\.')}`))
    assert.throws(() => replay({
      ...fixture(), releaseTag: 'v0.25.1', releaseDir: tmpDir, checkupPath: wrongCheckup,
    }), new RegExp(`checkup receipt filename mismatch: expected 0\\.25-checkup\\.json, got ${wrongCheckupName.replaceAll('.', '\\.')}`))
  }

  // Non-canonical tags fail closed
  for (const badTag of ['v0.025.1', 'v0.25', '0.25.1']) {
    assert.throws(() => replay({ ...fixture(), releaseTag: badTag }), /Expected RELEASE_TAG vX\.Y\.Z/)
  }

  // CLI exits non-zero when BLOCKER_MANIFEST env points to a different release line's manifest
  const cli = spawnSync(process.execPath, [gateScript], {
    encoding: 'utf8',
    env: { ...process.env, RC_SHA: candidateSha, REPOSITORY: repository, RELEASE_TAG: 'v0.25.1', BLOCKER_MANIFEST: manifestPath },
  })
  assert.notEqual(cli.status, 0)
  assert.match(cli.stderr, /blocker manifest mismatch.*0\.25-blockers\.json/)

  // CLI exits non-zero when BLOCKER_MANIFEST env is empty string
  const cliEmpty = spawnSync(process.execPath, [gateScript], {
    encoding: 'utf8',
    env: { ...process.env, RC_SHA: candidateSha, REPOSITORY: repository, RELEASE_TAG: 'v0.25.1', BLOCKER_MANIFEST: '' },
  })
  assert.notEqual(cliEmpty.status, 0)
  assert.match(cliEmpty.stderr, /blocker manifest mismatch.*<empty>/)
})

test('checkup rejects deferred P1, missing dispositions and unexplained blocked layers', () => {
  for (const finding of [{ severity: 'P1', disposition: 'deferred:later' }, { severity: 'P0', disposition: 'notABug:no' },
    { severity: 'P2', disposition: 'deferred:  ' }, { severity: 'P3' }]) {
    assert.throws(() => replay({ ...fixture(), checkupFile: { ...checkup, findings: [finding] } }), /Invalid checkup receipt findings/)
  }
  for (const reason of [undefined, '  ']) {
    const layers = [{ name: 'media', status: 'blocked', reason }]
    assert.throws(() => replay({ ...fixture(), checkupFile: { ...checkup, layers } }), /Invalid checkup receipt layers/)
  }
})

test('checkup rejects malformed or empty evidence and unsafe PR numbers', () => {
  for (const checkupFile of [null, { ...checkup, layers: [] }, { ...checkup, baseline: 'HEAD' },
    { ...checkup, findings: null }, { ...checkup, merged: true }]) {
    assert.throws(() => replay({ ...fixture(), checkupFile }), /Invalid checkup receipt/)
  }
  for (const disposition of ['fixed:0', 'fixed:1.5', 'fixed:9007199254740993', 'fixed:401junk']) {
    const findings = [{ severity: 'P1', disposition }]
    assert.throws(() => replay({ ...fixture(), checkupFile: { ...checkup, findings } }), /Invalid checkup receipt findings/)
  }
})

test('checkup schema accepts optional metadata and rejects duplicate layer names', () => {
  const rich = {
    description: '0.26 full checkup receipt',
    issue: 'https://github.com/aqm857886159/Nomi/issues/2150',
    baseline,
    layers: [{ name: 'walks', status: 'verified' }],
    findings: [
      { id: 'R26-01', title: 'Escape closes two layers', severity: 'P1', disposition: 'fixed:401' },
      { id: 'R26-02', title: 'Minor alignment tweak', severity: 'P2', disposition: 'deferred:0.27' },
    ],
  }
  assert.equal(replay({ ...fixture(), checkupFile: rich }).ok, true)
  const dupLayers = { ...rich, layers: [{ name: 'walks', status: 'verified' }, { name: 'walks', status: 'blocked', reason: 'dup' }] }
  assert.throws(() => replay({ ...fixture(), checkupFile: dupLayers }), /Duplicate checkup layer name/)
})

test('checkup baseline must follow the previous release and be in the RC history', () => {
  assert.throws(() => replay({ ...fixture(), checkupFile: { ...checkup, baseline: previousSha } }), /baseline/)
  for (const excluded of [previousSha, baseline]) {
    assert.throws(() => replay({ ...fixture(), isAncestor: (sha) => sha !== excluded }), /baseline/)
  }
})

test('fixed findings at every severity require a merged PR in the RC', () => {
  for (const severity of ['P0', 'P1', 'P2', 'P3']) {
    const checkupFile = { ...checkup, findings: [{ severity, disposition: 'fixed:403' }] }
    const pull = (pr) => ({ ...mergedPull(pr), merged: pr !== 403 })
    assert.throws(() => replay({ ...fixture(), checkupFile, pull }), /#403 unmerged/)
    const isAncestor = (sha) => sha !== mergedPull(403).merge_commit_sha
    assert.throws(() => replay({ ...fixture(), checkupFile, isAncestor }), /#403 merge not verified/)
    assert.equal(replay({ ...fixture(), checkupFile }).ok, true)
  }
})

test('green Nightly, valid checkup and every blocker merged into the RC — PASS after checking every merge SHA', () => {
  const checked = []
  const isAncestor = (sha, rc) => { checked.push([sha, rc]); return true }
  assert.equal(replay({ ...fixture(), isAncestor }).ok, true)
  assert.deepEqual(checked, [
    [previousSha, baseline], [baseline, candidateSha],
    ...[...resolved.blockers.map(({ pr }) => pr), 401, 402].map((pr) => [mergedPull(pr).merge_commit_sha, candidateSha]),
  ])
})

test('pending work, empty, malformed or duplicate blockers and self-reported merges — BLOCK', () => {
  const item = resolved.blockers[0]
  const pending = { id: 'K5', title: 'Release gate', status: 'pending' }
  assert.throws(() => checkReleaseNightly(fixture()), /Expected RELEASE_TAG vX\.Y\.Z/)
  assert.throws(() => checkReleaseNightly({ ...fixture(), releaseTag: 'v0.26.0', blockerFile: null }), /invalid blocker manifest/i)
  assert.throws(() => replay({ ...fixture(), blockerFile: { blockers: [item, pending] } }), /K5.*pending/i)
  for (const blockers of [null, [], [null], [item, item], [pending, pending], [{ ...item, pr: 0 }],
    [{ ...item, pr: 2.5 }], [{ ...item, pr: '2070' }], [{ ...item, title: ' ' }], [{ ...item, merged: true }],
    [{ ...pending, status: 'merged' }], [{ ...pending, pr: 2070 }]]) {
    assert.throws(() => replay({ ...fixture(), blockerFile: { blockers } }), /invalid blocker manifest/i)
  }
})

test('missing, contradictory, unverifiable or newer-than-RC merges — BLOCK', () => {
  const blockerFile = { blockers: [{ pr: 2070, title: 'Gate IDs' }] }
  for (const changes of [null, { number: 2071 }, { merged: false }, { merged_at: null }, { merge_commit_sha: null },
    { merge_commit_sha: 'HEAD' }, { merge_commit_sha: [candidateSha] }]) {
    const pull = (pr) => changes && { ...mergedPull(pr), ...changes }
    assert.throws(() => replay({ ...fixture(), blockerFile, pull }), /#2070/)
  }
  const pull = () => { throw new Error('HTTP 404') }
  assert.throws(() => replay({ ...fixture(), blockerFile, pull }), /#2070.*404/)
  const isAncestor = (sha) => sha !== mergedPull(2070).merge_commit_sha
  assert.throws(() => replay({ ...fixture(), blockerFile, isAncestor }), /#2070.*RC/)
})

test('real artifact layout — green passes, fetch errors and unreadable or missing evidence block', () => {
  assert.equal(replay(fixture()).ok, true)
  assert.deepEqual(replay(fixture(eight)).blockingWalks.toSorted(), eight.toSorted())
  assert.throws(() => replay(fixture(), () => { throw new Error('download failed') }), /download failed/)
  assert.throws(() => replay(fixture(), (dir) => fs.unlinkSync(path.join(dir, 'batch-0.json'))), /ENOENT/)
  assert.throws(() => replay(fixture(), (dir) => fs.writeFileSync(path.join(dir, 'selected-0.json'), '{')), SyntaxError)
  const corrupt = replay(fixture(), (dir) => fs.writeFileSync(path.join(dir, 'results-0.tsv'), `${eight[0]}\t?\t1\tlog\n`))
  assert.equal(corrupt.ok, false)
})

test('a rerun during artifact download invalidates a previously green attempt', () => {
  const input = fixture()
  assert.throws(() => replay(input, () => { input.run.run_attempt++ }), /Nightly changed/)
})

test('the checked job and step names still match the Nightly producer', () => {
  const nightly = workflow('nightly-walkthroughs')
  const { jobs } = fixture()
  const cases = [['walks', '0'], ['packaged-mac'], ['perf-smoke'], ['walks', 'paid-rehearsal'],
    ['baseline-leftovers'], ['perf-compare'], ['report']]
  assert.deepEqual(new Set(cases.map(([key]) => key)), new Set(Object.keys(nightly.jobs)))
  for (const [index, [key, batch]] of cases.entries()) {
    const job = nightly.jobs[key]
    assert.equal(job.name.replace('${{ matrix.batch }}', batch), jobs[index].name)
    if (key === 'perf-compare') assert.equal(job.if, '${{ inputs.perf }}')
    else assert.ok(job.steps.some((s) => (s.name ?? `Run ${s.run}`) === jobs[index].steps[0].name))
  }
})

test('a full Nightly requires its baseline report and only skips the targeted performance comparison', () => {
  const input = fixture()
  assert.equal(evaluateNightlyGate(input).ok, true)
  const baseline = 'List baseline rows that can be removed'
  const compare = 'Perf compare'
  const without = (name) => input.jobs.filter((j) => j.name !== name)
  const change = (name, fields) => input.jobs.map((j) => j.name === name ? { ...j, ...fields } : j)
  assert.equal(evaluateNightlyGate({ ...input, jobs: without(compare) }).ok, true)
  for (const jobs of [without(baseline), change(baseline, { conclusion: 'failure' }), change(baseline, { conclusion: 'skipped' }),
    change(compare, { conclusion: 'success' }), change(compare, { conclusion: 'failure' }), change(compare, { run_attempt: 2 }),
    change(compare, { name: 'Unknown' }), change('Walk batch 0', { conclusion: 'skipped' }), [...input.jobs, input.jobs[0]]]) {
    assert.equal(evaluateNightlyGate({ ...input, jobs }).ok, false)
  }
})

test('mixed-attempt rerun --failed passes only when each batch artifact matches its job window', () => {
  const input = fixture()
  input.run.run_attempt = 4
  for (const job of input.jobs) job.run_attempt = 4
  // Carried-over batch 0 from attempt 1
  input.manifests[0].attempt = '1'
  input.sentinels[0].attempt = '1'
  input.manifests[0].time = '2026-12-20T06:08:20Z'
  input.sentinels[0].time = '2026-12-20T07:27:40Z'
  input.jobs[0].started_at = '2026-12-20T06:08:14Z'
  input.jobs[0].completed_at = '2026-12-20T07:27:45Z'
  // Carried-over packaged-mac from attempt 2
  input.manifests[1].attempt = '2'
  input.sentinels[1].attempt = '2'
  input.manifests[1].time = '2026-12-20T07:30:18Z'
  input.sentinels[1].time = '2026-12-20T07:33:20Z'
  input.jobs[1].started_at = '2026-12-20T07:30:12Z'
  input.jobs[1].completed_at = '2026-12-20T07:33:24Z'
  // Re-run perf-smoke in attempt 4
  input.manifests[2].attempt = '4'
  input.sentinels[2].attempt = '4'
  input.manifests[2].time = '2026-12-20T09:02:40Z'
  input.sentinels[2].time = '2026-12-20T09:47:20Z'
  input.jobs[2].started_at = '2026-12-20T09:02:34Z'
  input.jobs[2].completed_at = '2026-12-20T09:47:28Z'

  const ok = evaluateNightlyGate(input)
  assert.equal(ok.ok, true, ok.errors.join('\n'))

  const stale = structuredClone(input)
  stale.manifests[2].attempt = '1'
  stale.sentinels[2].attempt = '1'
  stale.manifests[2].time = '2026-12-20T06:10:00Z'
  stale.sentinels[2].time = '2026-12-20T07:02:00Z'
  assert.equal(evaluateNightlyGate(stale).ok, false)

  const mismatched = structuredClone(input)
  mismatched.manifests[0].attempt = '4'
  mismatched.sentinels[0].attempt = '1'
  assert.equal(evaluateNightlyGate(mismatched).ok, false)

  const future = structuredClone(input)
  future.manifests[0].attempt = '5'
  future.sentinels[0].attempt = '5'
  assert.equal(evaluateNightlyGate(future).ok, false)

  const missingTimestamp = structuredClone(input)
  delete missingTimestamp.sentinels[0].time
  assert.equal(evaluateNightlyGate(missingTimestamp).ok, false)

  const missingJobWindow = structuredClone(input)
  delete missingJobWindow.jobs[0].completed_at
  assert.equal(evaluateNightlyGate(missingJobWindow).ok, false)

  const manifestAfterJob = structuredClone(input)
  manifestAfterJob.manifests[0].time = '2026-12-20T07:29:00Z'
  assert.equal(evaluateNightlyGate(manifestAfterJob).ok, false)

  const sentinelBeforeJob = structuredClone(input)
  sentinelBeforeJob.sentinels[0].time = '2026-12-20T06:06:00Z'
  assert.equal(evaluateNightlyGate(sentinelBeforeJob).ok, false)

  const invertedOrder = structuredClone(input)
  invertedOrder.manifests[0].time = '2026-12-20T07:00:01Z'
  invertedOrder.sentinels[0].time = '2026-12-20T07:00:00Z'
  assert.equal(evaluateNightlyGate(invertedOrder).ok, false)

  const offsetTimestamp = structuredClone(input)
  offsetTimestamp.manifests[0].time = '2026-12-20T14:08:20+08:00'
  assert.equal(evaluateNightlyGate(offsetTimestamp).ok, false)
})
