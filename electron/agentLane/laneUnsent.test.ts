// 排着队的那句退出后还在、绝不自己发；写不进去和认不出的版本都不弄坏东西。
import fs from 'node:fs'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { createHttpFixture } from '../../tests/agent-runtime/httpFixture.mjs'
import { laneUnsentPath, openLaneUnsentStore } from './laneUnsentStore'
import { openLaneWorkspace } from './laneWorkspace.mts'

it('回复进行中排着的话：关项目、连着重开两次都还在且只有一份，一次也没发给模型', async () => {
  const projectDir = makeTempDir('lane-unsent-')
  let finish!: () => void
  const held = new Promise<void>(resolve => { finish = resolve })
  const http = await createHttpFixture([{ type: 'text', text: '还在回答', beforeFinish: () => held }])
  onTestFinished(async () => { finish(); await http.close(); cleanupTestTemp(projectDir) })
  const open = () => openLaneWorkspace({ projectDir, systemPrompt: '剪辑', tools: [], fetch: globalThis.fetch,
    model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'model', baseURL: http.baseURL, authType: 'none' },
    input: { capture: () => ({ approvalPolicy: { mode: 'request' as const } }), activate: () => undefined,
      rewritePayload: payload => payload, providerContent: async message => message.content },
  })
  const first = await open()
  const running = first.execute({ kind: 'prompt', text: '开始' })
  await vi.waitFor(() => expect(first.projection().active.parts.some(part => part.kind === 'assistant-text' && part.streaming)).toBe(true))
  await first.execute({ kind: 'follow-up', text: '把第三镜调亮一点' })
  const closing = first.close()
  finish()
  await Promise.all([closing, running.catch(() => undefined)])

  for (let round = 0; round < 2; round += 1) {
    const again = await open()
    expect(again.loadUnsent!().returned.map(item => item.text)).toEqual(['把第三镜调亮一点'])
    expect(again.projection().active.queues).toEqual([])
    await again.close()
  }
  expect(http.requests).toHaveLength(1)
})

it('项目目录写不进去就当没有；认不出的版本只读不写', async () => {
  const root = makeTempDir('lane-unsent-')
  onTestFinished(() => cleanupTestTemp(root))
  const words = { composer: { text: '半句' }, drafts: [] }

  if (process.platform !== 'win32') {
    const locked = makeTempDir('lane-unsent-locked-')
    fs.mkdirSync(join(locked, '.nomi'))
    fs.chmodSync(join(locked, '.nomi'), 0o500)
    onTestFinished(() => { fs.chmodSync(join(locked, '.nomi'), 0o700); cleanupTestTemp(locked) })
    const readonly = openLaneUnsentStore(locked)
    readonly.saveClient(words)
    await readonly.flush()
    expect(fs.existsSync(laneUnsentPath(locked))).toBe(false)
  }

  const gone = join(root, 'gone')
  const missing = openLaneUnsentStore(gone)
  missing.saveClient(words)
  await missing.flush()
  expect(fs.existsSync(gone)).toBe(false)

  fs.mkdirSync(join(root, '.nomi'))
  const newer = JSON.stringify({ version: 2, composer: { text: '新版本存的' } })
  fs.writeFileSync(laneUnsentPath(root), newer)
  const older = openLaneUnsentStore(root)
  expect(older.load().composer).toBeNull()
  older.saveClient(words)
  await older.flush()
  expect(fs.readFileSync(laneUnsentPath(root), 'utf8')).toBe(newer)
})
