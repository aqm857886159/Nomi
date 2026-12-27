#!/usr/bin/env node
// 外部 MCP 助手在客户端确认一次，只授权一张 Z-Image Turbo。no-key 演练在创建请求处验账。
import { openPaidWalk } from './_paidRun.mjs'
import { vendorRowClass } from './_paidNetwork.mjs'
import { IMAGE, MCP_EXTERNAL_SPEND_PAID_OPTIONS, runMcpExternalSpendJourney } from './_mcpExternalSpendSteps.mjs'

const paid = await openPaidWalk('mcp-external-spend-real.paid.mjs', 'mcp-external-spend-real', [IMAGE], MCP_EXTERNAL_SPEND_PAID_OPTIONS)
const readCreateEntries = () => paid.readAllowedRequests().filter((entry) =>
  entry.kind === 'allowed-request' && vendorRowClass(entry).station === 'vendor-create')

let failure
try {
  await runMcpExternalSpendJourney({
    paid, expectImageLanding: !paid.rehearsal,
    observeCreates: () => readCreateEntries().length, readCreateEntries,
  })
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await paid.finish(failure)
}
