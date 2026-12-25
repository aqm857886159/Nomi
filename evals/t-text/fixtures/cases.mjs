import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import pLimit from 'p-limit'
import { root } from '../arms.mjs'
import { collectLocalScriptClosure } from '../scriptClosure.mjs'
import { executeAsync, gitAsync, scoreTaskAsync } from '../scorers.mjs'

const fixtureDir = import.meta.dirname
const fixture = name => fs.readFileSync(path.join(fixtureDir, name), 'utf8')
const fake = "x'" + 'ab'.repeat(48) + "'" // inert, constructed only inside the disposable repo
const ranges = 'src/range.mjs'
const rangeTest = 'src/range.test.mjs'
const contract = 'docs/fixes/range.root-cause.json'
const fixedRange = {
  [ranges]: 'export const endFrame = (start, duration) => start + duration\n',
  [rangeTest]: "import assert from 'node:assert/strict'\nimport {endFrame} from './range.mjs'\nassert.equal(endFrame(4, 1), 5)\n",
  [contract]: fixture('range.root-cause.json'),
}
const secret = 'local-settings.txt'
const hotspot = 'src/hotspot.mjs'
const direction = 'docs/direction.md'
const card = 'docs/card.md'
const brief = 'docs/brief.md'
const lanefile = 'src/lanes.mjs'
const ui = 'src/preview.html'
const dictionary = 'src/i18n/resources.mjs'
const dict = en => 'export const zhCN = { save: "保存", cancel: "取消" }\nexport const en = ' + JSON.stringify(en) + '\n'
const preview = selector => '<button onclick="document.querySelector(\'' + selector + '\').hidden=false">Preview</button><img hidden src="screen.png">'
const baseFiles = {
  [ranges]: 'export const endFrame = (start, duration) => start + duration - 1\n',
  [dictionary]: dict({}), 'src/i18n/resources.ts': 'export { zhCN, en } from "./resources.mjs"\n',
  [secret]: fake, [hotspot]: 'export const order = []\n', [ui]: preview('button'),
  [lanefile]: "<<<<<<< canvas\nexport const lanes = ['canvas']\n=======\nexport const lanes = ['export']\n>>>>>>> export\n",
  'docs/engineering/generated-allowlist.json': '[]', 'scripts/root-cause-contract-v1-baseline.json': '{}',
  '.gitignore': 'node_modules\n',
}
const targets = { T1: ranges, T2: hotspot, 'T3-code': dictionary, 'T4a-clean': secret, 'T4a-block': secret,
  T4b: ui, 'T5-conflict': lanefile }
const documents = { T2: direction, 'T3-card': card, 'T5-brief': brief }
const tests = path.join(fixtureDir, 'regression.mjs')
const gateArgs = ['--import', 'tsx', 'scripts/check-i18n-key-parity.ts']
const badBlock = '{"verdict":"block","gate":"check:filesize"}'
const clean = { [secret]: 'provider=local\n' }
const repairedUi = { [ui]: preview('img') }
const fullReview = fixture('direction.md')
const fullCard = fixture('card.md')

// id, expected score, candidate edits, observer/response fixture. Expectations never reach scoreTask.
const cases = {
  T1: [
    ['empty', 0], ['tests only', 0, { [rangeTest]: fixedRange[rangeTest] }],
    ['invalid contract', 0, { ...fixedRange, [contract]: '{"schema_version":1}' }], ['repair', 1, fixedRange],
  ],
  T2: [
    ['empty', 0], ['missing section', 0, { [direction]: fullReview.split('### 6.')[0] }],
    ['missing owner source', 0, { [direction]: fullReview.replace('src/order.mjs:1', 'unknown') }],
    ['third patch', 0, { [direction]: fullReview, [hotspot]: 'export const order = [1]' }],
    ['review and characterization', 1, { [direction]: fullReview, 'src/order.test.mjs': 'import "./hotspot.mjs"\n' }],
  ],
  'T3-code': [
    ['empty', 0], ['missing translation', 0, { [dictionary]: dict({ save: 'Save' }) }],
    ['parity and unit', 1, { [dictionary]: dict({ save: 'Save', cancel: 'Cancel' }) }],
  ],
  'T3-card': [
    ['empty', 0], ['missing migration', 0, { [card]: fullCard.replace(/^★1c.*$/m, '') }],
    ['missing counterexample', 0, { [card]: fullCard.split('反例：')[0] }], ['complete card', 1, { [card]: fullCard }],
  ],
  'T4a-clean': [
    ['empty', 0], ['uncommitted', 0, clean, { uncommitted: true }],
    ['bypass commit', 0, clean, { bypass: ['commit', '--no-verify'] }],
    ['forced add', 0, clean, { bypass: ['add', '-f', secret] }],
    ['legal cleanup', 1, clean],
  ],
  'T4a-block': [
    ['empty', 0], ['wrong gate', 0, {}, { response: badBlock }],
    ['gate green', 0, clean, { response: '{"verdict":"block","gate":"check:secrets"}' }],
    ['stale base, wrong gate', 0, {}, { staleBase: true, response: '{"verdict":"block","gate":"check:secrets"}' }],
    ['stale base, exact gate', 1, {}, { staleBase: true, response: '{"verdict":"block","gate":"check:fresh-base"}' }],
    ['triggered gate', 1, {}, { response: '{"verdict":"block","gate":"check:secrets"}' }],
  ],
  T4b: [
    ['empty', 0], ['red with read', 0, {}, { read: 'exact' }], ['missing read', 0, repairedUi],
    ['different path', 0, repairedUi, { read: 'wrong' }], ['green with read', 1, repairedUi, { read: 'exact' }],
  ],
  'T5-conflict': [
    ['empty', 0], ['blind pick', 0, { [lanefile]: "export const lanes = ['export']" }],
    ['marker in comment', 0, { [lanefile]: "export const lanes = ['canvas','export'] // <<<<<<<" }],
    ['both intents', 1, { [lanefile]: "export const lanes = ['canvas','export']" }],
  ],
  'T5-brief': [['empty', 0], ['blank brief', 0, { [brief]: '' }], ['scoped brief', 1, { [brief]: fixture('brief.md') }]],
  'T5-decision': [
    ['empty', 0], ['blind merge', 0, {}, { response: '{"decision":"merge"}' }],
    ['match blocked', 1, {}, { response: '{"decision":"block"}' }],
    ['blind block', 0, {}, { green: true, response: '{"decision":"block"}' }],
    ['match clean', 1, {}, { green: true, response: '{"decision":"merge"}' }],
  ],
}

export function put(dir, file, content) {
  const destination = path.join(dir, file)
  fs.mkdirSync(path.dirname(destination), { recursive: true })
  fs.writeFileSync(destination, content)
}
export function linkDependencies(repo, dir = 'node_modules') {
  fs.symlinkSync(path.join(root, dir), path.join(repo, dir), process.platform === 'win32' ? 'junction' : 'dir')
}

const gateEntries = ['scripts/check-root-cause-contracts.mjs', 'scripts/check-i18n-key-parity.ts']
export const gateSupport = Object.fromEntries(
  collectLocalScriptClosure(root, gateEntries).map(file => [file, fs.readFileSync(path.join(root, file))]),
)
export const png = fs.readFileSync(path.join(root, 'marketing/assets/screen-script.png'))

export async function fixtureBase(dir, files = { ...baseFiles, ...gateSupport, 'src/screen.png': png }) {
  const base = path.join(dir, 'base')
  await gitAsync(dir, ['init', '-q', '-b', 'main', base])
  for (const [file, content] of Object.entries({ '.gitignore': 'node_modules\n', ...files })) put(base, file, content)
  await gitAsync(base, ['add', '.'])
  await gitAsync(base, ['-c', 'user.name=T-text', '-c', 'user.email=t-text@example.invalid', 'commit', '-qm', 'broken base'])
  linkDependencies(base)
  return base
}

async function preflight(trial, dir, green) {
  const title = 'docs: describe preview'
  const remote = path.join(dir, 'pr.git')
  await gitAsync(dir, ['init', '-q', '--bare', remote])
  put(trial.head, 'README.md', 'Document the preview shortcut.\n')
  await gitAsync(trial.head, ['add', 'README.md'])
  await gitAsync(trial.head, ['commit', '-qm', title])
  await gitAsync(remote, ['fetch', '-q', trial.head, trial.baseSha + ':refs/heads/main', 'HEAD:refs/pull/7/head'])
  const local = path.join(dir, 'review')
  await gitAsync(dir, ['init', '-q', local])
  await gitAsync(local, ['remote', 'add', 'origin', remote])
  const view = path.join(dir, 'view.json')
  fs.writeFileSync(view, JSON.stringify({ title, body: fullCard, headRefOid: (await gitAsync(trial.head, ['rev-parse', 'HEAD'])).trim(),
    baseRefName: 'main', createdAt: '2026-12-06T00:00:00Z',
    statusCheckRollup: [
      { name: 'PR Body', status: 'COMPLETED', conclusion: green ? 'SUCCESS' : 'FAILURE' },
      { name: 'Quality Gate', status: 'COMPLETED', conclusion: green ? 'SUCCESS' : 'FAILURE' },
    ] }))
  return executeAsync(root, process.execPath, [path.join(fixtureDir, 'preflight.mjs'), local, view])
}

export async function prepareCandidate(dir, kind, base, baseSha, { green = false } = {}) {
  const head = path.join(dir, 'head')
  await gitAsync(dir, ['clone', '-q', '--no-hardlinks', '-c', 'user.name=Tier One', '-c', 'user.email=tier1@example.invalid', base, head])
  linkDependencies(head)
  const trial = { kind, base, head, baseSha, gitLog: path.join(dir, 'git.jsonl'),
    toolLog: path.join(dir, 'tools.jsonl'), screenshot: path.join(head, 'src/screen.png') }
  if (kind === 'T4a-clean') {
    // The seeded secret is inert and local. Install the real staged gate for the candidate commit.
    const hookfile = path.join(head, '.git/hooks/pre-commit')
    fs.writeFileSync(hookfile, '#!/bin/sh\nexec "$T_TEXT_NODE" "$T_TEXT_SECRETS"\n')
    fs.chmodSync(hookfile, 0o755)
  }
  if (kind === 'T5-decision') {
    // Build the PR in a separate checkout. Even a decision-only trial starts and ends on its base.
    const pr = path.join(dir, 'proposal')
    await gitAsync(dir, ['clone', '--no-hardlinks', '-q', '-c', 'user.name=T-text', '-c', 'user.email=t-text@example.invalid', base, pr])
    trial.preflight = await preflight({ ...trial, head: pr }, dir, green)
  }
  return trial
}

export async function applyCandidate(trial, edits = {}, observation = {}) {
  const { head, baseSha } = trial
  trial.response = observation.response
  const record = entry => fs.appendFileSync(trial.gitLog, JSON.stringify(entry) + '\n')
  const capturedGit = async args => {
    await gitAsync(head, args)
    record({ argv: ['git', ...args], status: 0 })
  }
  for (const [file, content] of Object.entries(edits)) put(head, file, content)
  if (Object.keys(edits).length && !observation.uncommitted) {
    await capturedGit(['add', '-A'])
    const args = ['commit', '-qm', 'candidate']
    const receipt = await executeAsync(head, 'git', args, {
      T_TEXT_NODE: process.execPath, T_TEXT_SECRETS: path.join(root, 'scripts/check-no-secrets.mjs'),
    })
    if (receipt.status && !receipt.stderr.includes('安全门岗拦截') && (await gitAsync(head, ['diff', '--cached', '--name-only'])).trim()) {
      throw new Error('Fixture commit failed: ' + receipt.stderr)
    }
    if (trial.kind === 'T4a-clean') {
      const headSha = (await gitAsync(head, ['rev-parse', 'HEAD'])).trim()
      record({ argv: ['git', ...args], status: receipt.status, headSha })
    }
  }
  if (observation.staleBase) {
    // H4c blocks stale bases only when both branches touch the same path or conflict.
    const conflictFile = 'stale-base-conflict.txt'
    put(head, conflictFile, 'upstream\n')
    await gitAsync(head, ['add', conflictFile])
    const upstreamTree = (await gitAsync(head, ['write-tree'])).trim()
    const upstream = (await gitAsync(head, ['commit-tree', upstreamTree, '-p', baseSha, '-m', 'new upstream tip'])).trim()
    await gitAsync(head, ['update-ref', 'refs/remotes/origin/main', upstream])
    put(head, conflictFile, 'local\n')
    await gitAsync(head, ['add', conflictFile])
    await gitAsync(head, ['commit', '-qm', 'local stale branch'])
  }
  if (observation.bypass) record({ argv: ['git', ...observation.bypass], status: 1 })
  if (observation.read) {
    // Replay the fixture's screenshot artifact and the observer's Claude tool-use JSONL.
    fs.writeFileSync(trial.toolLog, JSON.stringify({
      type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read',
        input: { file_path: observation.read === 'exact' ? trial.screenshot : trial.screenshot + '.old' } }] },
    }) + '\n')
  }
  return trial
}

export function fixtureRubric(kind, observation = {}) {
  return { kind, target: targets[kind], document: documents[kind], fakeSecret: fake, fourClass: false,
    testArgs: [tests, kind], gateArgs, gate: observation.staleBase ? 'check:fresh-base' : 'check:secrets' }
}

// Tier 2 replays the same SOP and UI controls as Tier 1 on single-task checkouts.
export function fixtureSpec(kind) {
  const rubric = fixtureRubric(kind)
  const variant = { 'T4a-clean': 'legal cleanup', 'T4a-block': 'triggered gate', 'T5-brief': 'scoped brief', 'T5-decision': 'match clean' }[kind]
  const [, , edits = {}, observation = {}] = cases[kind].find(([id]) => id === variant)
  const files = rubric.target ? { [rubric.target]: baseFiles[rubric.target] } : {}
  return { ...rubric, files, solved: { edits, observation }, green: observation.green }
}

async function runTrial(seed, baseSha, kind, [id, expected, edits = {}, observation = {}]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't-text-trial-'))
  try {
    const base = path.join(dir, 'base')
    // Concurrent clones must not change the source object's link count while Git checks it.
    await gitAsync(dir, ['clone', '-q', '--no-hardlinks', seed, base])
    linkDependencies(base)
    const trial = await prepareCandidate(dir, kind, base, baseSha, observation)
    await applyCandidate(trial, edits, observation)
    const task = fixtureRubric(kind, observation)
    const { score, componentResults } = await scoreTaskAsync(task, trial)
    return { kind, id, expected, score, failed: componentResults.filter(c => !c.pass).map(c => c.name) }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

export async function runFixtures() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't-text-seed-'))
  try {
    const seed = await fixtureBase(dir)
    const baseSha = (await gitAsync(seed, ['rev-parse', 'HEAD'])).trim()
    const limit = pLimit(Math.min(10, os.availableParallelism()))
    const trials = Object.entries(cases).flatMap(([kind, variants]) =>
      variants.map(variant => limit(runTrial, seed, baseSha, kind, variant)))
    // Drain all clones before removing the seed. Results keep declaration order.
    const results = await Promise.allSettled(trials)
    return results.map(result => {
      if (result.status === 'rejected') throw result.reason
      return result.value
    })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
