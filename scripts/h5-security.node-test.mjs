import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import ts from 'typescript'
import { runQuotedTask } from '../tests/ux/_runQuotedTask.mjs'

const file = (name) => fileURLToPath(new URL('../' + name, import.meta.url))
const read = (name) => readFileSync(file(name), 'utf8')

// Execute the real registration / startup code without booting Electron or loading a user profile.
function load(name, imports, runtime = process, onRequire) {
  const { outputText } = ts.transpileModule(read(name), {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const exports = {}
  vm.runInNewContext(outputText, { exports, process: runtime, require: (id) => { onRequire?.(id); return imports[id] } }, { filename: name })
  return exports
}

async function boot(entry, isPackaged, e2e, synthetic = true, platform = 'linux') {
  const calls = []
  const logs = []
  const env = {
    NOMI_E2E: e2e,
    NOMI_E2E_PACKAGED_FIXTURE: '1',
    NOMI_E2E_SYNTHETIC_CREDENTIAL_STORAGE: synthetic ? '1' : '',
    NOMI_WALK_CREDENTIAL_SOURCE: synthetic ? 'synthetic' : 'real',
    NOMI_WALK_CREDENTIAL_ARGS: synthetic ? '["--password-store=basic"]' : '[]',
    NOMI_E2E_FIXTURE_API_KEY: 'private-fixture-marker',
  }
  const runtime = { env, platform, stderr: { write: (message) => logs.push(message) } }
  const electron = {
    app: { isPackaged, isReady: () => true, whenReady: () => Promise.resolve(), commandLine: { removeSwitch() {}, appendSwitch() {} } },
    safeStorage: { setUsePlainTextEncryption: (value) => calls.push(value), isEncryptionAvailable: () => true },
    ipcMain: { handle() {} },
  }
  if (entry === 'walk') {
    const name = 'tests/ux/_credentialStorage.cjs'
    const require = createRequire(file(name))
    const module = { require: (id) => id === 'electron' ? electron : require(id) }
    try {
      vm.runInNewContext(read(name), { process: runtime, module, __filename: file(name) })
    } catch (error) {
      assert.match(error.message, /safeStorage plaintext refused/)
    }
  } else {
    // Slice A: mcpStdioServer.ts is deleted; bootMcpStdioMainProcess routes every legacy entry
    // straight through mcpHttpForwarder (which never touches Electron safeStorage).
    const exits = []
    const imported = []
    const lifecycle = load('electron/productionRun/productionRunDesktopLifecycle.ts', {
      electron,
      '../quitTeardown': { requestQuit: ({ exitCode }) => exits.push(exitCode) },
      '../capabilityCore/mcpInstanceBoot': { resolveDefaultAppCommand: () => undefined },
      '../capabilityCore/mcpHttpForwarder': {},
    }, runtime, (id) => { imported.push(id) })
    lifecycle.runDesktopLaunchGate({
      launchMode: { kind: 'mcp-stdio', reason: 'env' },
      allowE2eMultiInstance: true,
      installMainLifecycle() {},
      installLifecycle: () => ({ ensureArtifactPreviewSecret() {}, flushPendingProductionDeepLink() {} }),
    })
    await new Promise(setImmediate)
    assert.deepEqual(exits, logs.length ? [1] : [])
    assert.ok(imported.includes('../capabilityCore/mcpHttpForwarder'), `expected mcpHttpForwarder import, got: ${JSON.stringify(imported)}`)
    assert.ok(!imported.some((id) => id.includes('mcpStdioServer')), `unexpected mcpStdioServer import: ${JSON.stringify(imported)}`)
  }
  return { calls, diagnostic: logs.join(' ') }
}

for (const [label, packaged, e2e, expected] of [
  ['packaged with E2E', true, '1', []],
  ['unpackaged with E2E', false, '1', [true]],
  ['unpackaged without E2E', false, undefined, []],
  ['unpackaged with E2E off', false, '0', []],
  ['unknown package state', undefined, '1', []],
]) {
  test('walk synthetic Linux storage / ' + label, async () => {
    const { calls, diagnostic } = await boot('walk', packaged, e2e)
    assert.deepEqual(calls, expected)
    if (expected.length) assert.equal(diagnostic, '')
    else assert.match(diagnostic, /safeStorage plaintext refused/)
    assert.doesNotMatch(diagnostic, /private-fixture-marker/)
  })
}
test('walk leaves real credentials and other platforms alone', async () => {
  assert.deepEqual(await boot('walk', false, '1', false), { calls: [], diagnostic: '' })
  assert.deepEqual(await boot('walk', false, '1', true, 'darwin'), { calls: [], diagnostic: '' })
})
test('stdio legacy entry never enables plaintext safeStorage (routes directly to mcpHttpForwarder)', async () => {
  assert.deepEqual(await boot('stdio', false, '1'), { calls: [], diagnostic: '' })
})

test('task IPC keeps submissions and canvas consent but exposes no renderer grant authority', () => {
  const handlers = new Map()
  const { registerTaskIpcHandlers } = load('electron/tasks/taskIpcHandlers.ts', {
    electron: { ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) } },
    '../quitTeardown': { registerQuitDrain() {} },
  })
  registerTaskIpcHandlers()
  const { runtimeBridge } = load('electron/preload/runtimeBridge.ts', {
    electron: { ipcRenderer: { invoke: (channel) => channel } },
    './ipcCall': { taskEventSubscription: () => () => {} },
  })
  for (const method of ['run', 'canvasConsent', 'canvasSubmit']) {
    assert.equal(typeof handlers.get(runtimeBridge.tasks[method]({})), 'function')
  }
  assert.deepEqual([...handlers.keys()].filter((name) => /grant|mint/i.test(name)), [])
  assert.deepEqual(Object.keys(runtimeBridge.tasks).filter((name) => /grant|mint/i.test(name)), [])
  assert.doesNotMatch(read('src/desktop/bridge.ts'), /\bgrantSpend\b/)
  assert.doesNotMatch(read('src/workbench/api/taskApi.ts'), /\bmintSpendGrant\b/)
})

test('paid drivers require one quoted decision for the submitted request, with no reuse', async () => {
  const deps = {
    'node:crypto': crypto,
    './shared/contracts/vendorPriceTotals': load('electron/shared/contracts/vendorPriceTotals.ts', {}),
  }
  const grants = load('electron/spendGrant.ts', deps)
  const request = { kind: 'text_to_audio', prompt: 'test', extras: { modelKey: 'audio', nodeId: 'n', projectId: 'p' } }
  const quotes = load('electron/spendQuote.ts', {
    ...deps,
    './catalog/catalogStore': { readCatalog: () => ({}) },
    './ai/onboarding/vendorPriceRequest': { priceModelOf: () => ({ modelKey: 'audio' }) },
    './ai/onboarding/vendorPricePreview': { quoteFinalRequest(input) {
      assert.deepEqual(structuredClone(input), { vendorKey: 'vendor', request })
      return { unit: 'usd', usd: 1 }
    } },
  })
  const decisions = [false, true]
  const approval = load('electron/spendConfirmGrant.ts', {
    './spendGrant': grants,
    './spendQuote': quotes,
    './capabilityCore/rendererBridge': { requestRendererDecision(op, card) {
      assert.equal(op, 'spend.confirm')
      assert.equal(card.callCount, 1)
      assert.equal(card.nodeId, 'n')
      assert.equal(card.projectId, 'p')
      assert.equal(card.quote.totals.subtotals[0].usd, 1)
      return { confirmed: decisions.shift() }
    } },
  })
  // Playwright serializes these functions into different processes. No closures cross over.
  const app = { evaluate: (fn, input) => vm.runInNewContext('(' + fn + ')(electron, input)', {
    electron: { app: { getAppPath: () => 'build' } }, input: structuredClone(input),
    process: { mainModule: { require(id) {
      assert.equal(id, 'build/dist-electron/spendConfirmGrant.js')
      return approval
    } } },
  }) }
  const submissions = []
  const win = { evaluate: (fn, input) => vm.runInNewContext('(' + fn + ')(input)', {
    input: structuredClone(input), window: { nomiDesktop: { tasks: { run: (task) => submissions.push(task) } } },
  }) }
  await assert.rejects(runQuotedTask({ app, win }, 'vendor', request), /not confirmed/)
  assert.equal(submissions.length, 0)
  assert.equal(grants.__spendGrantCountForTests(), 0)
  await runQuotedTask({ app, win }, 'vendor', request)
  assert.equal(decisions.length, 0)
  assert.equal(submissions.length, 1)
  const { grantId } = submissions[0].request.extras
  assert.deepEqual(submissions[0], { vendor: 'vendor', request: { ...request, extras: { ...request.extras, grantId } } })
  const charge = { vendorKey: 'vendor', modelKey: 'audio', price: { unit: 'usd', usd: 1 } }
  const consume = () => grants.assertAndConsumeQuotedSpend(grantId, 'n', charge, () => assert.fail('quote missing'))
  await consume()
  await assert.rejects(consume(), { name: 'SpendNotAuthorizedError' })
})
