// Playwright can reach the built main process directly. Keep the real quote,
// spend.confirm decision and task IPC. The driver never approves on the user's behalf.
import { randomUUID } from 'node:crypto'

export async function runQuotedTask({ app, win }, vendor, request) {
  // Keep the submitted parameters identical while the quote is awaiting confirmation.
  const task = structuredClone({ vendor, request })
  task.request.extras.nodeId ??= randomUUID()
  const grantId = await app.evaluate(({ app: mainApp }, { vendor, request }) => {
    const { confirmSpendAndMintGrant } = process.mainModule.require(mainApp.getAppPath() + '/dist-electron/spendConfirmGrant.js')
    const { modelKey, nodeId, projectId } = request.extras
    return confirmSpendAndMintGrant({
      vendor, modelKey, nodeId, projectId, intent: 'generation', prompt: request.prompt,
      lines: [{ vendorKey: vendor, modelKey, request }], maxAttemptsPerNode: 1,
    })
  }, task)
  if (!grantId) throw new Error('Task quote was not confirmed')
  task.request.extras.grantId = grantId
  return win.evaluate((payload) => window.nomiDesktop.tasks.run(payload), task)
}
