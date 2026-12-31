import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-handoff-'))
beforeEach(() => {
  vi.stubEnv("NOMI_CAPABILITY_DIR", root)
})

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return { ipcMain: Object.assign(new EventEmitter(), { handle: vi.fn() }) }
})
vi.mock('../ipcSenderGuard', () => ({ assertTrustedSender: vi.fn(), assertTrustedFireAndForget: () => true }))

import { ipcMain } from 'electron'
import { registerIntegrationHandoffIpc, acknowledgeIntegrationHandoff, enqueueIntegrationHandoff, listIntegrationHandoffs, retireIntegrationHandoffs } from './handoffQueue'

describe('integration handoff queue', () => {
  it('persists safe metadata and is idempotent by requestId', () => {
    const input = {
      requestId: 'request-1', target: 'credential' as const, sessionId: 'session-1', revision: 2,
      ownerClientId: 'codex' as const, display: { name: 'Banana', origin: 'https://api.example', authType: 'bearer' },
    }
    const first = enqueueIntegrationHandoff(input)
    const second = enqueueIntegrationHandoff({ ...input, display: { name: 'changed' } })
    expect(second).toEqual(first)
    expect(listIntegrationHandoffs()).toEqual([first])
    expect(JSON.stringify(listIntegrationHandoffs())).not.toContain('authorization')
  })

  it('acknowledges exactly one entry and rejects unsafe fields', () => {
    expect(() => enqueueIntegrationHandoff({
      requestId: 'request-2', target: 'connection', sessionId: 'session-2', revision: 1, ownerClientId: 'codex',
      display: { origin: 'https://api.example/key?secret=bad' },
    })).toThrow(/origin/)
    enqueueIntegrationHandoff({
      requestId: 'request-2', target: 'connection' as const, sessionId: 'session-2', revision: 1, ownerClientId: 'codex',
      display: { origin: 'https://api.example' },
    })
    enqueueIntegrationHandoff({
      requestId: 'request-2', target: 'connection' as const, sessionId: 'session-2', revision: 1, ownerClientId: 'codex',
      display: { origin: 'https://api.example' },
    })
    expect(acknowledgeIntegrationHandoff('request-2')).toBe(true)
    expect(acknowledgeIntegrationHandoff('request-2')).toBe(false)
    expect(() => enqueueIntegrationHandoff({
      requestId: 'request-3', target: 'bad' as never, sessionId: 'session-3', revision: 1, ownerClientId: 'codex',
    })).toThrow(/target/)
  })

  it('retires one session/target pair and leaves every other request queued', () => {
    const base = { revision: 1, ownerClientId: 'codex' as const }
    enqueueIntegrationHandoff({ ...base, requestId: 'retire-cred-a', target: 'credential', sessionId: 'retire-session' })
    enqueueIntegrationHandoff({ ...base, requestId: 'retire-cred-b', target: 'credential', sessionId: 'retire-session' })
    enqueueIntegrationHandoff({ ...base, requestId: 'retire-verify', target: 'verification', sessionId: 'retire-session' })
    enqueueIntegrationHandoff({ ...base, requestId: 'retire-other', target: 'credential', sessionId: 'other-session' })
    expect(retireIntegrationHandoffs('retire-session', 'credential')).toBe(2)
    const remaining = listIntegrationHandoffs().map((entry) => entry.requestId)
    expect(remaining).toContain('retire-verify')
    expect(remaining).toContain('retire-other')
    expect(remaining).not.toContain('retire-cred-a')
    expect(remaining).not.toContain('retire-cred-b')
    // Retiring an already-empty pair is a no-op, not an error: both credential routes may resolve.
    expect(retireIntegrationHandoffs('retire-session', 'credential')).toBe(0)
    expect(() => retireIntegrationHandoffs('not a valid id!', 'credential')).toThrow(/sessionId/)
  })

  it('broadcasts durable enqueue, ack and retirement changes once, skipping no-ops', () => {
    registerIntegrationHandoffIpc()
    const sender = Object.assign(new EventEmitter(), { send: vi.fn() })
    ipcMain.emit('nomi:integration-handoff:subscribe', { sender })
    const input = { sessionId: 'notify-session', revision: 1, ownerClientId: 'nomi', target: 'verification' } as const
    const first = enqueueIntegrationHandoff(input)
    enqueueIntegrationHandoff(first)
    expect(acknowledgeIntegrationHandoff(first.requestId)).toBe(true)
    expect(acknowledgeIntegrationHandoff(first.requestId)).toBe(false)
    const second = enqueueIntegrationHandoff(input)
    const third = enqueueIntegrationHandoff(input)
    expect(retireIntegrationHandoffs(input.sessionId, input.target)).toBe(2)
    expect(retireIntegrationHandoffs(input.sessionId, input.target)).toBe(0)
    sender.emit('destroyed')
    const channel = 'nomi:integration-handoff:changed'
    expect(sender.send.mock.calls).toEqual([
      [channel, first],
      [channel, { action: 'acked', requestId: first.requestId }],
      [channel, second],
      [channel, third],
      [channel, { action: 'retired', sessionId: input.sessionId, target: input.target }],
    ])
  })
})

it('keeps all 100 actionable handoffs until one is superseded or acknowledged', () => {
  vi.stubEnv('NOMI_CAPABILITY_DIR', fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-full-')))
  const add = (n: number, revision = 1) => enqueueIntegrationHandoff({
    sessionId: 'full-' + n, revision, ownerClientId: 'nomi', target: 'credential',
  })
  const pending = Array.from({ length: 100 }, (_, i) => add(i))
  expect(() => add(100)).toThrow(/queue full/i)
  expect(listIntegrationHandoffs()).toEqual(pending)
  expect(add(0)).toEqual(pending[0])
  const updated = add(0, 2)
  expect(listIntegrationHandoffs()).toEqual([...pending.slice(1), updated])
  acknowledgeIntegrationHandoff(updated.requestId)
  expect(add(100).sessionId).toBe('full-100')
})
