#!/usr/bin/env node
// 回环演练走完整的客户端确认和落图路径，供应商只用本机夹具。
import { expect } from './_assert.mjs'
import { ENV_KEY_VAR } from './_paidEnvKey.mjs'
import { REHEARSAL_FAKE_KEY, openPaidWalk } from './_paidRun.mjs'
import { createRuntimeWalk } from './agent-runtime-walk-support.mjs'
import { IMAGE, MCP_EXTERNAL_SPEND_PAID_OPTIONS, runMcpExternalSpendJourney } from './_mcpExternalSpendSteps.mjs'

const paid = await openPaidWalk('mcp-external-spend-real.rehearsal.walk.mjs', 'mcp-external-spend-rehearsal', [IMAGE], {
  ...MCP_EXTERNAL_SPEND_PAID_OPTIONS,
  env: { ...process.env, CI: '', NOMI_SPEND_OK: '1', [ENV_KEY_VAR]: REHEARSAL_FAKE_KEY },
  createWalk: (name, options) => createRuntimeWalk(name, {
    ...options, generationProvider: 'apimart', seedApimartKey: false, trustFixtureOrigin: true,
    env: { ...options.env, NOMI_WALK_ALLOW_ORIGINS: '' },
  }),
})
const { walk } = paid
// 收尾 collect 默认把每张媒体收据算作一次付费。保留夹具收据，报告只统计真实付费。
const finish = walk.finish
walk.finish = (error, options) => finish(error, {
  ...options,
  collect: async () => ({ ...await options.collect(), paidCalls: 0 }),
})

let failure
try {
  walk.fixture.setMediaBehavior(({ index }) => index >= 1
    ? { reject: { status: 403, json: { error: { message: 'Single-image budget cap (1) exceeded' } } } }
    : undefined)
  await runMcpExternalSpendJourney({
    paid, expectImageLanding: true,
    observeCreates: () => walk.fixture.images.length,
    readCreateEntries: () => walk.fixture.images,
  })
  expect(walk.fixture.images, '夹具只收到一次出图请求').toHaveLength(1)
  walk.report.paidCalls = 0
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await paid.finish(failure)
}
expect(walk.report.paidCalls, '回环演练没有真实付费').toBe(0)
