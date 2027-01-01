import { desktopT } from '../desktopStrings'
import { describe, expect, it, vi } from 'vitest'

import { createMcpProtocol, type GenerationGateChallengeProjection, type McpTransport } from './mcpProtocol'
import { spendConfirmationMessage } from './mcpGateConfirmation'

const challenge: GenerationGateChallengeProjection = {
  challengeId: 'challenge-1',
  nonce: 'nonce-1',
  projectName: '短片 A',
  shotSummary: desktopT('spend.shot', {}, 'zh-CN'),
  model: 'model-x',
  referenceCount: 2,
  costScope: 'generation_submit',
  maximumCost: 5,
  currency: 'CNY',
  expiresAt: '2026-08-23T01:00:00.000Z',
  confirmationText: '允许 Nomi 在项目《短片 A》中使用模型 model-x，最多花费 ¥5，生成这一镜吗？',
}

// SDK 处理每一帧都是异步的：让事件循环转几圈再读回帧。
async function tick(): Promise<void> {
  for (let index = 0; index < 5; index += 1) await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

async function initialized(transport: McpTransport) {
  const protocol = createMcpProtocol(transport)
  protocol.handleIncoming({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-11-25', capabilities: { elicitation: {} }, clientInfo: { name: 'Codex', version: '1' } },
  })
  await tick()
  return protocol
}

describe('one generation challenge, two confirmation surfaces', () => {
  it('uses one registered client elicitation accept and never calls the GUI', async () => {
    const frames: unknown[] = []
    const transport: McpTransport = {
      send: (frame) => frames.push(frame),
      invoke: vi.fn(async () => ({})),
      isAppOpen: () => true,
      getAuthenticatedClient: () => 'codex',
      // 主进程那边的替身：拿人的原话判，判成「是」才签收据（真实实现见 runOwnedGenerationGateAuthority）。
      verifyClientGenerationConfirmation: vi.fn(async (_challenge, answer) => {
        const said = answer as { action?: string; confirm?: unknown } | undefined
        return said?.action === 'accept' && said.confirm === true
          ? { confirmed: true, receiptId: 'receipt-client-1', receiptToken: 'token-client-1' }
          : { confirmed: false }
      }),
      confirmGenerationInNomi: vi.fn(async () => ({ confirmed: true, receiptId: 'receipt-gui', receiptToken: 'token-gui' })),
    }
    const protocol = await initialized(transport)
    const resultPromise = protocol.requestGenerationConfirmation(challenge)
    await tick()
    const request = frames.find((frame) => (frame as { method?: string }).method === 'elicitation/create') as { id: string; params: { message: string } }
    expect(request.params.message).toContain('最多花费 ¥5')
    protocol.handleIncoming({ jsonrpc: '2.0', id: request.id, result: { action: 'accept', content: { confirm: true, attestation: 'attestation-1' } } })

    await expect(resultPromise).resolves.toEqual({
      challengeId: 'challenge-1', confirmed: true, surface: 'client', nextAction: 'in_client',
      receiptId: 'receipt-client-1', receiptToken: 'token-client-1',
    })
    expect(transport.verifyClientGenerationConfirmation).toHaveBeenCalledWith(challenge, { action: 'accept', confirm: true })
    expect(transport.confirmGenerationInNomi).not.toHaveBeenCalled()
  })

  it('uses the same challenge in Nomi when the client cannot prove its registered channel', async () => {
    const confirmGenerationInNomi = vi.fn(async (received: GenerationGateChallengeProjection) => {
      expect(received).toBe(challenge)
      return { confirmed: true, receiptId: 'receipt-gui-1', receiptToken: 'token-gui-1' }
    })
    const frames: unknown[] = []
    const protocol = await initialized({
      send: (frame) => frames.push(frame),
      invoke: vi.fn(async () => ({})),
      isAppOpen: () => true,
      confirmGenerationInNomi,
    })

    const approved = {
      challengeId: 'challenge-1', confirmed: true, surface: 'nomi', nextAction: 'in_nomi',
      receiptId: 'receipt-gui-1', receiptToken: 'token-gui-1',
    }
    await expect(protocol.requestGenerationConfirmation(challenge)).resolves.toEqual(approved)
    // 这条连接不再记住「确认过了」：再来一次就再交给主进程判（批了没用 → 再弹一次卡、交回同一张；用掉了 → 不签）。
    await expect(protocol.requestGenerationConfirmation(challenge)).resolves.toEqual(approved)
    expect(frames.some((frame) => (frame as { method?: string }).method === 'elicitation/create')).toBe(false)
    expect(confirmGenerationInNomi).toHaveBeenCalledTimes(2)
  })

  it('uses one GUI fallback card for a semantic challenge and returns its receipt', async () => {
    const confirmGenerationInNomi = vi.fn(async (received: GenerationGateChallengeProjection) => {
      expect(received.handoff).toMatchObject({ clientAttestation: true, challengeToken: 'challenge-token' })
      return { confirmed: true, receiptId: 'receipt-gui-semantic', receiptToken: 'token-gui-semantic' }
    })
    const protocol = createMcpProtocol({
      send: () => undefined,
      invoke: vi.fn(async () => ({})),
      isAppOpen: () => true,
      getAuthenticatedClient: () => 'codex',
      confirmGenerationInNomi,
    })
    await expect(protocol.requestGenerationConfirmation({ ...challenge, handoff: { clientAttestation: true, challengeToken: 'challenge-token' } })).resolves.toMatchObject({
      surface: 'nomi', confirmed: true, receiptId: 'receipt-gui-semantic', receiptToken: 'token-gui-semantic',
    })
    expect(confirmGenerationInNomi).toHaveBeenCalledTimes(1)
  })

  // 2026-11-20：从前没有验证器、挑战又不要求客户端证明时，客户端光秃秃的「是」就地算数（不带收据）。
  // 生产三个装配点都接了验证器，这条路只剩「谁也没批却算批准」——删掉，落到 Nomi 卡由主进程签。
  it('a bare client confirm:true without a main-process verifier is not approval: it falls back to the Nomi card', async () => {
    const confirmGenerationInNomi = vi.fn(async () => ({ confirmed: true, receiptId: 'receipt-1' }))
    const frames: unknown[] = []
    const protocol = await initialized({
      send: (frame) => frames.push(frame),
      invoke: vi.fn(async () => ({})),
      isAppOpen: () => true,
      getAuthenticatedClient: () => 'cursor',
      confirmGenerationInNomi,
    })
    const resultPromise = protocol.requestGenerationConfirmation(challenge)
    await tick()
    const request = frames.find((frame) => (frame as { method?: string }).method === 'elicitation/create') as { id: string }
    protocol.handleIncoming({ jsonrpc: '2.0', id: request.id, result: { action: 'accept', content: { confirm: true } } })
    await expect(resultPromise).resolves.toEqual({
      challengeId: 'challenge-1', confirmed: true, surface: 'nomi', nextAction: 'in_nomi', receiptId: 'receipt-1',
    })
    expect(confirmGenerationInNomi).toHaveBeenCalledTimes(1)
  })

  it('does not downgrade an invalid optional attestation to client approval', async () => {
    const confirmGenerationInNomi = vi.fn(async () => ({ confirmed: true, receiptId: 'receipt-2' }))
    const frames: unknown[] = []
    const protocol = await initialized({
      send: (frame) => frames.push(frame),
      invoke: vi.fn(async () => ({})),
      isAppOpen: () => true,
      getAuthenticatedClient: () => 'claude',
      verifyClientGenerationConfirmation: vi.fn(async () => ({ confirmed: false })),
      confirmGenerationInNomi,
    })
    const resultPromise = protocol.requestGenerationConfirmation(challenge)
    await tick()
    const request = frames.find((frame) => (frame as { method?: string }).method === 'elicitation/create') as { id: string }
    protocol.handleIncoming({ jsonrpc: '2.0', id: request.id, result: { action: 'accept', content: { confirm: true, attestation: 'invalid' } } })
    await expect(resultPromise).resolves.toMatchObject({
      challengeId: 'challenge-1', confirmed: true, surface: 'nomi', nextAction: 'in_nomi', receiptId: 'receipt-2',
    })
    expect(confirmGenerationInNomi).toHaveBeenCalledTimes(1)
  })

  it('does not create a receipt surface when neither client nor GUI can confirm', async () => {
    const protocol = await initialized({
      send: () => undefined,
      invoke: vi.fn(async () => ({})),
      isAppOpen: () => false,
    })

    await expect(protocol.requestGenerationConfirmation(challenge)).resolves.toEqual({
      challengeId: 'challenge-1', confirmed: false, surface: 'none', nextAction: 'in_nomi',
    })
  })

  it('uses a registered client receipt channel for semantic generation challenges without a second GUI click', async () => {
    const frames: unknown[] = []
    const verifyClientGenerationConfirmation = vi.fn(async (_challenge: GenerationGateChallengeProjection, answer: unknown) => {
      // 交给主进程的是人的原话（action + 勾选），客户端自带的 attestation 字段不再往下传、也不作数。
      expect(answer).toEqual({ action: 'accept', confirm: true })
      return { confirmed: true, receiptId: 'receipt-semantic-1', receiptToken: 'token-semantic-1' }
    })
    const confirmGenerationInNomi = vi.fn(async () => ({ confirmed: true, receiptId: 'receipt-gui' }))
    const protocol = await initialized({
      send: (frame) => frames.push(frame),
      invoke: vi.fn(async () => ({})),
      isAppOpen: () => true,
      getAuthenticatedClient: () => 'codex',
      verifyClientGenerationConfirmation,
      confirmGenerationInNomi,
    })
    const resultPromise = protocol.requestGenerationConfirmation({ ...challenge, handoff: { clientAttestation: true, challengeToken: 'challenge-token' } })
    await tick()
    const request = frames.find((frame) => (frame as { method?: string }).method === 'elicitation/create') as { id: string }
    protocol.handleIncoming({ jsonrpc: '2.0', id: request.id, result: { action: 'accept', content: { confirm: true, attestation: 'signed-client-attestation' } } })
    await expect(resultPromise).resolves.toMatchObject({ surface: 'client', receiptId: 'receipt-semantic-1', receiptToken: 'token-semantic-1' })
    expect(confirmGenerationInNomi).not.toHaveBeenCalled()
    expect(verifyClientGenerationConfirmation).toHaveBeenCalledTimes(1)
  })

  // 【2026-09-03 两次来回，把过程留在这儿防再犯】
  //
  // 第一次：「语义挑战 + 客户端只给光秃秃的同意 → 回落 Nomi 卡」被判成「规则前提生产里永远无法满足 = 半成品
  // 开关」而推翻，改成就地算数；当天被真机走查推回——推翻版让用户点完同意后 gate 回 human_approval_required，
  // 比多点一次更糟。结论：那面旗是对的要求，缺的是铸收据那一环。
  //
  // 第二次（本 PR）：verifyClientGenerationConfirmation 在两个生产装配点接通，主进程铸 client_elicitation 收据。
  // 结果：光秃秃的同意（无 attestation 字段）→ verifyClientGenerationConfirmation 仍然被调（只要它存在）→
  // 主进程照样铸出 client_elicitation 收据 → gate 真的进入 decide/start，生成真的开始。
  // 断言恢复为正确行为：surface:'client'，带收据，不再回落 Nomi。
  it('语义生成挑战：接通 verifyClientGenerationConfirmation 后，客户端光秃秃的同意也能铸收据', async () => {
    const frames: unknown[] = []
    const verifyClientGenerationConfirmation = vi.fn(async () => ({ confirmed: true, receiptId: 'receipt-client-elicitation', receiptToken: 'token-client-elicitation' }))
    const confirmGenerationInNomi = vi.fn(async () => ({ confirmed: true, receiptId: 'receipt-gui' }))
    const protocol = await initialized({
      send: (frame) => frames.push(frame),
      invoke: vi.fn(async () => ({})),
      isAppOpen: () => true,
      getAuthenticatedClient: () => 'codex',
      verifyClientGenerationConfirmation,
      confirmGenerationInNomi,
    })
    const resultPromise = protocol.requestGenerationConfirmation({ ...challenge, handoff: { clientAttestation: true, challengeToken: 'challenge-token' } })
    await tick()
    const request = frames.find((frame) => (frame as { method?: string }).method === 'elicitation/create') as { id: string }
    // 光秃秃的同意：没有 attestation 字段
    protocol.handleIncoming({ jsonrpc: '2.0', id: request.id, result: { action: 'accept', content: { confirm: true } } })
    await expect(resultPromise).resolves.toMatchObject({ surface: 'client', receiptId: 'receipt-client-elicitation', receiptToken: 'token-client-elicitation' })
    // verifyClientGenerationConfirmation 被调（无论 attestation 字段是否存在），Nomi 确认卡不出现
    expect(verifyClientGenerationConfirmation).toHaveBeenCalledTimes(1)
    expect(confirmGenerationInNomi).not.toHaveBeenCalled()
  })

  it('treats client decline as no approval and keeps the challenge identity', async () => {
    const frames: unknown[] = []
    const protocol = await initialized({
      send: (frame) => frames.push(frame),
      invoke: vi.fn(async () => ({})),
      isAppOpen: () => true,
      getAuthenticatedClient: () => 'claude',
    })
    const resultPromise = protocol.requestGenerationConfirmation(challenge)
    await tick()
    const request = frames.find((frame) => (frame as { method?: string }).method === 'elicitation/create') as { id: string }
    protocol.handleIncoming({ jsonrpc: '2.0', id: request.id, result: { action: 'decline' } })
    await expect(resultPromise).resolves.toMatchObject({ challengeId: 'challenge-1', confirmed: false, surface: 'client' })
  })
})

// ── 生产装配面下的确认面：现实是什么样，就断言什么样 ──
//
// 为什么要单独一组：上面那些用例都给 transport 传了 verifyClientGenerationConfirmation 的 mock，而
// **两个生产装配点（mcpNodeLauncher / mcpStdioServer）都没有传它**。于是那些绿灯证明不了生产行为——
// 真实用户遇到的是下面这组。它们刻意只用生产真有的能力装配 transport。
//
// 本组断言的是**现状**，不是理想态：没有验证器 = 客户端的同意换不来收据 = 只能回落 Nomi。
// 理想态（客户端点同意就能开始生成）要等「铸收据」那一环接上，不是靠放宽这里的断言换来的。
describe('生产装配面：没有验证器时，客户端的同意换不来收据', () => {
  /** 只含两个生产装配点真正传入的能力——没有 verifyClientGenerationConfirmation。 */
  function productionTransport(overrides: Partial<McpTransport> = {}): McpTransport {
    return {
      send: () => {},
      invoke: vi.fn(async () => ({})),
      isAppOpen: () => true,
      getAuthenticatedClient: () => 'codex',
      confirmGenerationInNomi: vi.fn(async () => ({ confirmed: true, receiptId: 'receipt-gui' })),
      getLocale: () => 'zh-CN',
      ...overrides,
    }
  }

  async function acceptInClient(transport: McpTransport, content: Record<string, unknown>) {
    const frames: unknown[] = []
    const withCapture: McpTransport = { ...transport, send: (frame) => frames.push(frame) }
    const protocol = await initialized(withCapture)
    const promise = protocol.requestGenerationConfirmation({
      ...challenge,
      handoff: { challengeToken: 'challenge-token', clientAttestation: true },
    })
    await tick()
    const request = frames.find((f) => (f as { method?: string }).method === 'elicitation/create') as { id: string }
    protocol.handleIncoming({ jsonrpc: '2.0', id: request.id, result: { action: 'accept', content } })
    return promise
  }

  // 这条是本轮最贵的一课：2026-09-03 曾把它断言成「就地确认、不弹 Nomi 卡」，真机走查（打包版 + 真
  // Codex 客户端 + 零额度 loopback）证明那样做的净效果是——elicitation 帧确实弹到客户端了、用户也
  // accept 了，然后 gate 回 `human_approval_required`，生成压根没开始。比多点一次更糟。
  // 现在断言现状：回落 Nomi。等「铸收据」接上再来改它，并且要连着下游一起验，不能只看这一层返回值。
  it('客户端明确点「是」但拿不到收据 → 回落 Nomi 卡（那条路才铸真收据）', async () => {
    const transport = productionTransport()
    await expect(acceptInClient(transport, { confirm: true })).resolves.toMatchObject({
      confirmed: true, surface: 'nomi', receiptId: 'receipt-gui',
    })
    expect(transport.confirmGenerationInNomi).toHaveBeenCalledTimes(1)
  })

  it('客户端已确认但 Nomi 没开着 → 如实回 surface:none，不假装成功', async () => {
    const transport = productionTransport({ isAppOpen: () => false })
    await expect(acceptInClient(transport, { confirm: true })).resolves.toMatchObject({
      confirmed: false, surface: 'none',
    })
  })

  it('客户端给了凭证但生产装配没有验证器 → 不许降级成就地确认，回落 Nomi', async () => {
    const transport = productionTransport()
    await expect(acceptInClient(transport, { confirm: true, attestation: 'unverifiable' })).resolves.toMatchObject({
      surface: 'nomi',
    })
    expect(transport.confirmGenerationInNomi).toHaveBeenCalledTimes(1)
  })
  // 2026-09-10（R2 + 21:00 拍板）：客户端里那段文字**就是**那张确认卡。只给一个总数等于让用户闭眼签字，
  // 所以摘要必须摊开逐镜价目（镜号 · 模型 · 单价）+ 合计；降到 budget_only 时只说做得到的：跳过的是创意方向和样片，花钱照样每次问。
  it('itemizes每镜价目与合计，信任降档时不许诺「以后花钱不再问」', async () => {
    const frames: unknown[] = []
    const transport: McpTransport = {
      send: (frame) => frames.push(frame),
      invoke: vi.fn(async () => ({})),
      isAppOpen: () => false,
      getAuthenticatedClient: () => 'codex',
    }
    const protocol = await initialized(transport)
    void protocol.requestGenerationConfirmation({
      challengeId: 'challenge-trust',
      model: 'apimart · kling-v2（i2v）',
      costScope: 'trust.budget-only:run-1:CNY:9',
      maximumCost: 9,
      currency: 'CNY',
      expiresAt: '2026-08-23T01:00:00.000Z',
      trustGrant: { currency: 'CNY', maximum: 9 },
      shots: {
        currency: 'CNY',
        shots: [
          { shotId: 'shot-1', index: 1, sceneOneLiner: '开场', providerModelText: 'apimart · kling-v2（i2v）', durationSeconds: null, price: { known: true, amount: 4 }, degradations: [] },
          { shotId: 'shot-2', index: 2, sceneOneLiner: '收尾', providerModelText: 'apimart · kling-v2（i2v）', durationSeconds: null, price: { known: false }, degradations: [] },
        ],
      },
    })
    await tick()
    const request = frames.find((frame) => (frame as { method?: string }).method === 'elicitation/create') as { params: { message: string; requestedSchema: unknown } }
    expect(request.params.message).toContain('#1 开场 · apimart · kling-v2（i2v） · 4 积分')
    // 算不出价格的那镜如实写「价格未知」，绝不凑一个 ¥0 出来。
    expect(request.params.message).toContain('#2 收尾 · apimart · kling-v2（i2v） · 价格未知')
    expect(request.params.message).toContain('合计最多 9 积分')
    expect(request.params.message).toContain('每次花钱仍会先问你')
    expect(request.params.message).toContain('这一下不花钱')
    expect(request.params.message).not.toContain('不再逐镜问')
  })

  // 2026-09-21 未知价开闸：整批定不出价**照样弹**，只是如实说「没有标价、花多少事后才知道」。
  // 这条从前钉的是「别弹、回 surface:none」——那等于外部 MCP 这条路上用户连拒绝的机会都没有，
  // 而内置 204 个模型一条价都没填。永不把「算不出」当 ¥0 摆出去这一条一个字没松（见下面两条）。
  it('asks with an honest unpriced message instead of refusing to ask at all', async () => {
    const frames: unknown[] = []
    const confirmGenerationInNomi = vi.fn(async () => ({ confirmed: true, receiptId: 'receipt-unpriced', receiptToken: 'token-unpriced' }))
    const transport: McpTransport = {
      send: (frame) => frames.push(frame),
      invoke: vi.fn(async () => ({})),
      isAppOpen: () => true,
      getAuthenticatedClient: () => 'codex',
      confirmGenerationInNomi,
    }
    const protocol = await initialized(transport)
    const promise = protocol.requestGenerationConfirmation({
      ...challenge,
      challengeId: 'challenge-unpriced',
      maximumCost: null,
      unknownShotCount: 1,
      confirmationText: undefined,
      shots: {
        currency: 'CNY',
        shots: [{ shotId: 'shot-1', index: 1, sceneOneLiner: '开场', providerModelText: 'apimart · kling-v2', durationSeconds: null, price: { known: false }, degradations: [] }],
      },
    })
    await tick()
    const request = frames.find((frame) => (frame as { method?: string }).method === 'elicitation/create') as { id: string; params: { message: string } }
    // 问出去了（从前这里一帧都不发），而且那段文字里没有任何被编出来的 ¥0。
    expect(request).toBeTruthy()
    expect(request.params.message).toContain('#1 开场 · apimart · kling-v2 · 价格未知')
    expect(request.params.message).toContain('花多少事后才知道')
    expect(request.params.message).not.toMatch(/[¥$]|CNY|(?<!\d)0 积分/)
    protocol.handleIncoming({ jsonrpc: '2.0', id: request.id, result: { action: 'accept', content: { confirm: true } } })
    await expect(promise).resolves.toMatchObject({ confirmed: true })
  })

  it('never prints ¥0 for an unpriced batch', () => {
    const message = spendConfirmationMessage({
      ...challenge,
      maximumCost: null,
      unknownShotCount: 1,
      shots: {
        currency: 'CNY',
        shots: [{ shotId: 'shot-1', index: 1, sceneOneLiner: '开场', providerModelText: 'apimart · kling-v2', durationSeconds: null, price: { known: false }, degradations: [] }],
      },
    })
    expect(message).toContain(desktopT('spend.unknownPrice', {}, 'zh-CN'))
    expect(message).toContain('花多少事后才知道')
    expect(message).not.toMatch(/[¥$]|CNY|(?<!\d)0 积分/)
    expect(message).not.toContain(desktopT('spend.total', { amount: '' }, 'zh-CN'))
  })

  it('states the known subtotal AND the unpriced remainder for a mixed batch', () => {
    const message = spendConfirmationMessage({
      ...challenge,
      maximumCost: 9,
      unknownShotCount: 1,
      shots: {
        currency: 'CNY',
        shots: [
          { shotId: 'shot-1', index: 1, sceneOneLiner: '开场', providerModelText: 'apimart · kling-v2', durationSeconds: null, price: { known: true, amount: 9 }, degradations: [] },
          { shotId: 'shot-2', index: 2, sceneOneLiner: '收尾', providerModelText: 'apimart · kling-v2', durationSeconds: null, price: { known: false }, degradations: [] },
        ],
      },
    })
    expect(message).toContain('已知的部分合计最多 9 积分')
    expect(message).toContain('另有 1 镜目录未标价')
  })
})

it.each(['en', 'zh-CN'] as const)('elicits localized prices, future authorization and expiry in %s', async locale => {
  const frames: unknown[] = []
  const protocol = await initialized({ send: frame => frames.push(frame), invoke: vi.fn(), isAppOpen: () => false,
    getLocale: () => locale, getAuthenticatedClient: () => 'claude' })
  const batch = { ...challenge, projectName: 'Demo', shotSummary: 'Intro', unknownShotCount: 1,
    trustGrant: { currency: 'CNY', maximum: 12 }, shots: { currency: 'CNY', shots: [
      { shotId: 'a', index: 1, sceneOneLiner: 'Intro', providerModelText: 'model-x', durationSeconds: null, price: { known: false as const }, degradations: [] },
    ] } }
  const pending = protocol.requestGenerationConfirmation(batch)
  await tick()
  const request = frames.find(frame => (frame as { method?: string }).method === 'elicitation/create') as {
    id: string; params: { message: string; requestedSchema: { properties: { confirm: { title: string; description: string } } } }
  }
  protocol.handleIncoming({ jsonrpc: '2.0', id: request.id, result: { action: 'decline' } })
  await expect(pending).resolves.toMatchObject({ confirmed: false })
  protocol.dispose()
  const { message, requestedSchema: { properties: { confirm } } } = request.params
  for (const field of [message, confirm.title, confirm.description]) expect(/\p{Script=Han}/u.test(field)).toBe(locale === 'zh-CN')
  expect(message).not.toContain(desktopT('spend.points', { points: 12 }, locale))
  for (const value of [desktopT('spend.points', { points: 5 }, locale), '#1', 'model-x', desktopT('spend.unknownPrice', {}, locale)]) expect(message).toContain(value)
  expect(confirm.description).toContain(challenge.expiresAt)
  expect(confirm.description).toContain('2')
  const unpriced = spendConfirmationMessage({ ...batch, trustGrant: undefined, maximumCost: null }, locale)
  expect(unpriced).not.toContain(desktopT('spend.points', { points: 0 }, locale))
  expect(unpriced).toContain(desktopT('spend.unknownPrice', {}, locale))
})
