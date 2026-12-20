// mcp-key-window 走查扮演 Agent 交说明卡：卡从产品回包的 contractSchema 推出来。
// 这里用产品真会话（IntegrationSessionService）走走查同一组参数：合同一改，本测试当个 PR 就红，
// 不用等夜里那条要抢前台的走查去发现。
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { IntegrationSessionService } from '../../electron/integrationCertification/integrationSession.ts'
import { adapterContractJsonSchema } from '../../electron/providerAdapter/agentCompileRequest.ts'
import { ContractFillError, fillAdapterContract, klingVideoDocAnswers } from './_agentAdapterContract.mjs'

const dirs = []
afterEach(() => { for (const dir of dirs.splice(0)) cleanupTestTemp(dir) })

// 与 tests/ux/mcp-key-window.walk.mjs 的 integration.begin / propose 同一组参数。
const PROVIDER = { kind: 'http-api-provider', name: 'Kling', baseUrl: 'https://api.kling.example/v1', providerKind: 'openai-compatible', authType: 'bearer' }
const PROPOSAL = { candidates: [{ modelKey: 'kling-video-v1', kind: 'video' }], selections: [{ modelKey: 'kling-video-v1' }] }

async function askedForContract() {
  const dir = makeTempDir('nomi-agent-adapter-contract-')
  dirs.push(dir)
  const service = new IntegrationSessionService({
    filePath: path.join(dir, 'sessions.json'),
    now: () => '2026-12-17T00:00:00.000Z',
    save: (target, state) => fs.writeFileSync(target, JSON.stringify(state)),
    compilerAvailable: () => false,
  })
  const begun = service.begin(PROVIDER, 'claude')
  const ready = service.markCredentialReady(begun.id, 'ref', 'claude')
  const asked = await service.propose(begun.id, ready.revision, 'claude', PROPOSAL)
  return { service, asked }
}

const clone = (value) => JSON.parse(JSON.stringify(value))
const modeItem = (schema) => schema.definitions.NomiProviderAdapterContract.properties.models.items.properties.modes.items

describe('走查扮演 Agent：说明卡从回包合同推出来', () => {
  it('照回包 contractSchema 填的卡，产品收下，会话走到 ready_to_certify', async () => {
    const { service, asked } = await askedForContract()
    expect(asked.stage).toBe('needs_input')
    expect(asked.compileRequest?.reasonCode).toBe('adapter_contract_required')

    const draft = fillAdapterContract(asked.compileRequest.contractSchema, klingVideoDocAnswers(asked.compileRequest))
    expect(draft.models.map((model) => [model.modelKey, model.kind])).toEqual([['kling-video-v1', 'video']])
    expect(draft.assetIngestion.strategy).toBe('none')

    const accepted = await service.propose(asked.id, asked.revision, 'claude', { ...PROPOSAL, adapterDraft: JSON.stringify(draft) })
    expect(accepted.stage).toBe('ready_to_certify')
    expect(accepted.credentialStatus).toBe('ready')
    expect(accepted.adapterDraft).toEqual({ present: true, modelKeys: ['kling-video-v1'] })
  })

  it('什么都不答：红在第一个必填叶子，指到路径', () => {
    expect(() => fillAdapterContract(adapterContractJsonSchema(), {})).toThrow(/填不出来：sources\[\]\.url/)
  })

  it('合同新增一个必填字段：红在「填不出来：路径」，不是悄悄交一张旧卡', () => {
    const schema = clone(adapterContractJsonSchema())
    modeItem(schema).properties.billingUnit = { type: 'string', minLength: 1 }
    modeItem(schema).required.push('billingUnit')
    const answers = klingVideoDocAnswers({ models: [{ modelKey: 'kling-video-v1', kind: 'video' }] })
    expect(() => fillAdapterContract(schema, answers)).toThrow(/填不出来：models\[\]\.modes\[\]\.billingUnit/)
  })

  it('合同不再收答案表答的字段：红在「合同里没有：路径」', () => {
    const schema = clone(adapterContractJsonSchema())
    delete modeItem(schema).properties.statusMapping
    const answers = klingVideoDocAnswers({ models: [{ modelKey: 'kling-video-v1', kind: 'video' }] })
    expect(() => fillAdapterContract(schema, answers)).toThrow(/合同里没有：models\[\]\.modes\[\]\.statusMapping/)
  })

  it('答的值不在合同枚举里：红在「不合合同：路径」', () => {
    const answers = { ...klingVideoDocAnswers({ models: [{ modelKey: 'kling-video-v1', kind: 'video' }] }), 'models[].modes[].taskKind': 'text-to-video' }
    expect(() => fillAdapterContract(adapterContractJsonSchema(), answers)).toThrow(ContractFillError)
    expect(() => fillAdapterContract(adapterContractJsonSchema(), answers)).toThrow(/不合合同：models\[\]\.modes\[\]\.taskKind/)
  })

  it('schema 管不到的规则仍归产品：不答回包映射，卡能填出来，但产品校验器拒收', async () => {
    const { service, asked } = await askedForContract()
    const answers = klingVideoDocAnswers(asked.compileRequest)
    delete answers['models[].modes[].create.response_mapping']
    answers['models[].modes[].query.response_mapping'] = { status: 'data.task_status' }
    const draft = fillAdapterContract(asked.compileRequest.contractSchema, answers)
    await expect(service.propose(asked.id, asked.revision, 'claude', { ...PROPOSAL, adapterDraft: JSON.stringify(draft) }))
      .rejects.toThrow(/did not pass the adapter contract validator/)
  })
})
