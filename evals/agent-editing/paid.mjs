// One paid trial = one paid walk: an isolated copy of the app, the creator's own encrypted vendor account, one metered relay.
// The app unlocks the account by itself. This code never asks for a key, never reads one from the environment and never saves one.
import fs from 'node:fs'
import path from 'node:path'
import { assertNoSecretOnDisk, paidCredentialSource } from '../../tests/ux/_paidEnvKey.mjs'
import { startRehearsalStandIn } from '../../tests/ux/_paidNetwork.mjs'
import { readRealCatalog } from '../../tests/ux/_realProfile.mjs'
import { measuredFixtureUsage, sendReply } from '../../tests/ux/agent-runtime-fixture.mjs'
import { createRuntimeWalk } from '../../tests/ux/agent-runtime-walk-support.mjs'
import { chatRelay } from './chat.mjs'
import { observe, openPreview } from './desktop.mjs'
import { expectedBucket, loopback } from './rehearsal.mjs'
import { score } from './score.mjs'

// The registered paid entry supplies this. It owns the spending gates, the account copy and the check that the original is untouched.
export const door = { open: null }

// Every key the relay saw and every folder the run wrote. The entry checks one against the other at the very end.
const keys = new Set(), places = new Set()
export const assertNoKeyLeft = () => places.forEach(dir => assertNoSecretOnDisk(dir, [...keys]))

// A direct account is found by its address, because the app names it after whatever the creator connected.
const hosts = { deepseek: 'api.deepseek.com' }
export function accountOf(model, catalog) {
  const vendor = catalog.vendors.find(v => model.provider in hosts
    ? URL.canParse(v.baseUrlHint ?? '') && new URL(v.baseUrlHint).hostname === hosts[model.provider] : v.key === model.provider)
  return vendor && catalog.apiKeysByVendor?.[vendor.key]?.enc === 'safeStorage' ? vendor.key : null
}

// Check every slot before the first one spends anything.
export function prepare(models, rehearsal) {
  if (!door.open) throw Error('Paid runs start from tests/ux/agent-editing-eval.paid.mjs')
  process.argv.splice(2) // Already parsed. The walk accepts only its own arguments.
  const accounts = new Map(models.map(model => [model, model.provider]))
  // The real-key rehearsal uses the saved account exactly like a paid run.
  if (rehearsal !== 'no-key') {
    if (paidCredentialSource() !== 'real-profile') throw Error('Unset the vendor key variables. The app uses its own saved account')
    const catalog = readRealCatalog()
    for (const model of models) accounts.set(model, accountOf(model, catalog))
    const missing = models.filter(model => !accounts.get(model)).map(model => model.provider)
    if (missing.length) throw Error('Connect these in Nomi first: ' + [...new Set(missing)].join(', ') + '. Nothing was spent')
  }
  return context => trial(context, accounts.get(context.model), rehearsal)
}

async function sawModelList(trial) {
  for (let i = 0; i < 100; i++) {
    if (trial.reads?.some(read => read.endsWith('/models'))) return
    await new Promise(resolve => setTimeout(resolve, 150))
  }
  throw Error('The rehearsal never saw the startup model-list check')
}

function answer(id, body, response) {
  const plain = content => Array.isArray(content) ? content.map(part => part.text ?? '').join('') : content
  const reply = loopback(id, { ...body, messages: body.messages.map(m => ({ ...m, content: plain(m.content) })) })
  sendReply({ response, model: body.model, id: 'a0-' + id, usage: () => measuredFixtureUsage(body, reply) }, reply)
}

async function trial(context, vendorKey, rehearsal) {
  const { tempRoot, project, mode, id, model } = context
  fs.mkdirSync(path.join(tempRoot, 'user-data'))
  places.add(path.dirname(tempRoot))
  let launchEnv, relay, evidence, failure
  const paid = await door.open([{ vendorKey, modelKey: model.modelKey }], {
    createWalk: (name, options) => { launchEnv = options.env; return createRuntimeWalk(name, { env: launchEnv, profileDir: tempRoot }) },
    startStandIn: options => startRehearsalStandIn({ ...options, answerChat: (body, response) => answer(id, body, response) }),
    // The rehearsal must play the whole task out, so it may not stop at the first request.
    recordAllowedBodies: true, judgesBodyInRehearsal: true, rehearsalShots: 2,
    // The relay needs an upstream on this machine in the real-key rehearsal too. It forwards nothing.
    standInWithRealKey: true,
  })
  const { walk } = paid
  places.add(walk.outputDir)
  walk.report.projectRoot = project.lastKnownRootPath
  try {
    const upstream = paid.vendorUpstream()
    relay = await chatRelay({ ...context, upstream })
    // The relay is the only way out, so no request can skip the ledger.
    Object.assign(launchEnv, upstream.launchEnvVia(relay.origin), { NOMI_WALK_ALLOW_ORIGINS: '' })
    let { app, win } = await walk.start({ first: true })
    await paid.lockToAuthorizedModels(win)
    if (rehearsal) {
      // A saved account makes the app check the vendor's model list when it starts. Without a key the account is only
      // connected after the first start, so start once more and see the same reads a paid run sees.
      if (rehearsal === 'no-key') {
        await walk.stopApp()
        ;({ app, win } = await walk.start({ first: false }))
      }
      await sawModelList(context.trial)
    }
    const ui = await openPreview(app, win, project, mode, paid.label(vendorKey, model.modelKey))
    evidence = await observe({ ...context, ...ui, relay, fixture: walk.fixture })
    relay.stop()
    const { bucket } = score(id, evidence)
    if (rehearsal && bucket !== expectedBucket(id)) throw Error('Rehearsal of ' + id + ' ended as ' + (bucket ?? 'passed'))
  } catch (error) { failure = error }
  let verdict
  try { verdict = await paid.finish(failure) }
  finally {
    await relay?.close()
    relay?.keys.forEach(key => keys.add(key))
  }
  if (failure) throw failure
  // Also catches an unexpected read that arrived after the turn was closed.
  relay.check()
  if (!verdict?.passed) throw Error('Paid walk failed: ' + verdict?.reason)
  return evidence
}
