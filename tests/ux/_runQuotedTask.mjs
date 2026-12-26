// Playwright can reach the built main process directly. This takes the same road as every order that belongs to no project: the order is
// written down first, spend.confirm asks, and only then is it sent once. The driver never approves on the user's behalf.
import { randomUUID } from 'node:crypto'

export async function runQuotedTask({ app }, vendor, request) {
  return app.evaluate(async ({ app: mainApp }, { operationId, vendor, request }) => {
    const load = (file) => process.mainModule.require(mainApp.getAppPath() + '/dist-electron/' + file)
    const { claimAppTask } = load('productionRun/appSpendDecision.js')
    const { runTask } = load('runtime.js')
    const { kind, prompt, extras: { modelKey, ...params } } = request
    return claimAppTask(operationId, { vendor, model: modelKey, kind, prompt, params }).submit(runTask)
  }, { operationId: randomUUID(), vendor, request })
}
