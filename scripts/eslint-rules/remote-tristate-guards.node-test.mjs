import assert from 'node:assert/strict'
import test from 'node:test'
import { ESLint } from 'eslint'

const eslint = new ESLint({ cwd: process.cwd() })

async function lintSource(code, filePath) {
  const [result] = await eslint.lintText(code, { filePath })
  return result.messages
}

test('no-silent-empty-catch rejects bare and commented empty catch blocks in W0-A scope', async () => {
  const bare = await lintSource(
    'export async function load() { try { return 1 } catch {} return 0 }\n',
    'src/workbench/settings/TelemetrySection.tsx',
  )
  assert.ok(
    bare.some((m) => m.ruleId === 'no-silent-empty-catch/no-restricted-syntax' && m.severity === 2),
    `Expected no-silent-empty-catch error on bare catch {}, got: ${JSON.stringify(bare)}`,
  )

  const commented = await lintSource(
    'export async function load() { try { return 1 } catch { /* remain quiet */ } return 0 }\n',
    'src/workbench/settings/TelemetrySection.tsx',
  )
  assert.ok(
    commented.some((m) => m.ruleId === 'no-silent-empty-catch/no-restricted-syntax' && m.severity === 2),
    `Expected no-silent-empty-catch error on commented empty catch, got: ${JSON.stringify(commented)}`,
  )

  const handled = await lintSource(
    'export async function load(onError: (e: unknown) => void) { try { return 1 } catch (e) { onError(e); return 0 } }\n',
    'src/workbench/settings/TelemetrySection.tsx',
  )
  assert.equal(
    handled.some((m) => m.ruleId === 'no-silent-empty-catch/no-restricted-syntax'),
    false,
    `Expected handled catch to pass, got: ${JSON.stringify(handled)}`,
  )
})

test('catalog-store-single-owner rejects direct bridge and API catalog reads outside modelCatalogCache.ts', async () => {
  const agentRead = await lintSource(
    "import { getWorkbenchAgentModelSnapshot } from '../workbench/api/modelCatalogApi'\nexport function run(bridge: any) { return [getWorkbenchAgentModelSnapshot(), bridge.modelCatalog.listAgentModels()] }\n",
    'src/ui/onboarding/SomeWidget.tsx',
  )
  for (const guard of ['no-restricted-syntax', 'no-restricted-imports']) {
    assert.ok(agentRead.some((m) => m.ruleId === `catalog-store-single-owner/${guard}` && m.severity === 2))
  }

  const directBridge = await lintSource(
    'export async function bad(bridge: any) { return bridge.modelCatalog.listModels() }\n',
    'src/ui/onboarding/SomeWidget.tsx',
  )
  assert.ok(
    directBridge.some((m) => m.ruleId === 'catalog-store-single-owner/no-restricted-syntax' && m.severity === 2),
    `Expected direct bridge.modelCatalog.listModels() to fail, got: ${JSON.stringify(directBridge)}`,
  )

  const directImport = await lintSource(
    "import { listWorkbenchModelCatalogModels } from '../workbench/api/modelCatalogApi'\nexport const run = () => listWorkbenchModelCatalogModels()\n",
    'src/ui/onboarding/SomeWidget.tsx',
  )
  assert.ok(
    directImport.some((m) => m.ruleId === 'catalog-store-single-owner/no-restricted-imports' && m.severity === 2),
    `Expected direct import of listWorkbenchModelCatalogModels to fail, got: ${JSON.stringify(directImport)}`,
  )

  const allowedOwner = await lintSource(
    "import { listWorkbenchModelCatalogModels } from '../workbench/api/modelCatalogApi'\nexport const run = () => listWorkbenchModelCatalogModels()\n",
    'src/config/modelCatalogCache.ts',
  )
  assert.equal(
    allowedOwner.some((m) => m.ruleId?.startsWith('catalog-store-single-owner/')),
    false,
    `Expected modelCatalogCache.ts owner to pass, got: ${JSON.stringify(allowedOwner)}`,
  )
})

test('telemetry-store-single-owner rejects direct settings.telemetry access outside telemetryStore.ts', async () => {
  const directAccess = await lintSource(
    'export function bad(bridge: any) { return bridge?.settings?.telemetry?.get() }\n',
    'src/workbench/settings/TelemetrySection.tsx',
  )
  assert.ok(
    directAccess.some((m) => m.ruleId === 'telemetry-store-single-owner/no-restricted-syntax' && m.severity === 2),
    `Expected direct bridge.settings.telemetry access to fail, got: ${JSON.stringify(directAccess)}`,
  )

  const allowedOwner = await lintSource(
    'export function ok(bridge: any) { return bridge?.settings?.telemetry?.get() }\n',
    'src/workbench/settings/telemetryStore.ts',
  )
  assert.equal(
    allowedOwner.some((m) => m.ruleId?.startsWith('telemetry-store-single-owner/')),
    false,
    `Expected telemetryStore.ts owner to pass, got: ${JSON.stringify(allowedOwner)}`,
  )
})
