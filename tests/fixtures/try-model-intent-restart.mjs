import process from 'node:process'

// A new process reads only this scenario's disposable settings and fake provider key.
// Started from the bundle that bundleColdProcess() makes (cold-host-electron.cjs stands in for electron).
process.env.NOMI_SETTINGS_DIR = process.argv[2]
const { tryModel } = await import('../../electron/capabilityCore/modelOnboarding/tryModel.ts')
const { fetchTaskResult, runTask } = await import('../../electron/runtime.ts')
const result = await tryModel({ runTask, fetchTaskResult, pollTimeoutMs: 2000, pollIntervalMs: 20, approvalPolicy: () => ({ mode: 'direct' }) }, JSON.parse(process.argv[3]))
process.stdout.write(JSON.stringify(result))
