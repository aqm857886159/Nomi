// 浏览器提示词提取模板按项目存。项目只认发起窗口（浮层 = 父窗口）已提交的项目面，
// 渲染层 payload 里自报的 projectId 不是授权：读写都不看它，父窗口没打开项目就拒写。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  handlers: new Map<string, (event: IpcMainInvokeEvent, payload?: unknown) => Promise<unknown>>(),
  issued: null as null | { binding: { projectId: string }; assertCurrent: () => void },
  roots: new Map<string, string>(),
  projectDirById: vi.fn(),
}))
vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, handler: never) => state.handlers.set(channel, handler) } }))
vi.mock('../../ipcSenderGuard', () => ({ assertTrustedUiSender: () => undefined }))
vi.mock('../overlay/browserViewOverlay', () => ({ getOwnerWindowForSender: () => ({}) }))
vi.mock('../../assets/windowProjectCapture', () => ({ issueWindowProject: () => state.issued }))
vi.mock('../../projects/repository', () => ({ projectDirById: state.projectDirById }))
import { registerBrowserPromptExtractionSettingsIpc } from './browserPromptExtractionSettings'

const event = { sender: {} } as IpcMainInvokeEvent
const settingsFile = (projectId: string) => path.join(state.roots.get(projectId)!, '.nomi', 'browser-prompt-extraction.json')

beforeEach(() => {
  state.handlers.clear()
  state.issued = null
  for (const projectId of ['a', 'b']) state.roots.set(projectId, fs.mkdtempSync(path.join(os.tmpdir(), `nomi-browser-settings-${projectId}-`)))
  state.projectDirById.mockImplementation((projectId: string) => state.roots.get(projectId) ?? null)
  registerBrowserPromptExtractionSettingsIpc()
})
afterEach(() => {
  for (const root of state.roots.values()) fs.rmSync(root, { recursive: true, force: true })
  state.roots.clear()
})

describe('browser prompt extraction settings are scoped by the window session, not the payload', () => {
  it('reads nothing when the window has no project, whatever projectId the renderer names', async () => {
    await expect(state.handlers.get('browser:prompt-extraction-settings:read')!(event, { projectId: 'a' })).resolves.toEqual({ ok: true, settings: null })
    expect(state.projectDirById).not.toHaveBeenCalled()
  })

  it('refuses to write without a window project session', async () => {
    await expect(state.handlers.get('browser:prompt-extraction-settings:write')!(event, { projectId: 'a', settings: { mode: 'x' } }))
      .rejects.toMatchObject({ code: 'project_identity_unavailable' })
    expect(fs.existsSync(settingsFile('a'))).toBe(false)
  })

  it('writes into the issued project even when the payload names another, and stops once the session is revoked', async () => {
    let current = true
    state.issued = { binding: { projectId: 'a' }, assertCurrent: () => { if (!current) throw Object.assign(new Error('project_binding_stale'), { code: 'project_binding_stale' }) } }
    await state.handlers.get('browser:prompt-extraction-settings:write')!(event, { projectId: 'b', settings: { mode: 'style' } })
    expect(JSON.parse(fs.readFileSync(settingsFile('a'), 'utf8'))).toEqual({ mode: 'style' })
    expect(fs.existsSync(settingsFile('b'))).toBe(false)

    current = false
    await expect(state.handlers.get('browser:prompt-extraction-settings:write')!(event, { settings: { mode: 'late' } }))
      .rejects.toMatchObject({ code: 'project_binding_stale' })
    expect(JSON.parse(fs.readFileSync(settingsFile('a'), 'utf8'))).toEqual({ mode: 'style' })
  })

  it('quarantines truncated JSON, reads as empty, and allows saving again', async () => {
    state.issued = { binding: { projectId: 'a' }, assertCurrent: () => undefined }
    const file = settingsFile('a')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const broken = '{"mode":"style'
    fs.writeFileSync(file, broken, 'utf8')

    await expect(state.handlers.get('browser:prompt-extraction-settings:read')!(event)).resolves.toEqual({ ok: true, settings: null })
    const backups = fs.readdirSync(path.dirname(file)).filter((name) => name.includes('.broken-'))
    expect(backups).toHaveLength(1)
    expect(fs.readFileSync(path.join(path.dirname(file), backups[0]), 'utf8')).toBe(broken)

    await expect(state.handlers.get('browser:prompt-extraction-settings:write')!(event, { settings: { mode: 'recovered' } }))
      .resolves.toEqual({ ok: true, settings: { mode: 'recovered' } })
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ mode: 'recovered' })
  })

  it('quarantines non-object JSON (array), reads as empty, and allows saving again', async () => {
    state.issued = { binding: { projectId: 'a' }, assertCurrent: () => undefined }
    const file = settingsFile('a')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const broken = '["not","an","object"]'
    fs.writeFileSync(file, broken, 'utf8')

    await expect(state.handlers.get('browser:prompt-extraction-settings:read')!(event)).resolves.toEqual({ ok: true, settings: null })
    const backups = fs.readdirSync(path.dirname(file)).filter((name) => name.includes('.broken-'))
    expect(backups).toHaveLength(1)
    expect(fs.readFileSync(path.join(path.dirname(file), backups[0]), 'utf8')).toBe(broken)

    await expect(state.handlers.get('browser:prompt-extraction-settings:write')!(event, { settings: { mode: 'recovered' } }))
      .resolves.toEqual({ ok: true, settings: { mode: 'recovered' } })
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ mode: 'recovered' })
  })

  it('refuses to write and leaves original file untouched when the existing file cannot be opened', async () => {
    state.issued = { binding: { projectId: 'a' }, assertCurrent: () => undefined }
    const file = settingsFile('a')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const canChmodBlock = process.platform !== 'win32' && process.getuid?.() !== 0
    const original = '{"mode":"keep"}'
    if (canChmodBlock) {
      fs.writeFileSync(file, original, 'utf8')
      fs.chmodSync(file, 0o000)
    } else {
      fs.mkdirSync(file)
      fs.writeFileSync(path.join(file, 'inside.txt'), original, 'utf8')
    }
    try {
      await expect(state.handlers.get('browser:prompt-extraction-settings:read')!(event)).resolves.toEqual({ ok: true, settings: null })
      expect(fs.readdirSync(path.dirname(file)).filter((name) => name.includes('.broken-'))).toEqual([])
      await expect(state.handlers.get('browser:prompt-extraction-settings:write')!(event, { settings: { mode: 'overwrite' } }))
        .rejects.toThrow(/CONFIG_UNREADABLE_READ_ONLY/)
    } finally {
      if (canChmodBlock) fs.chmodSync(file, 0o600)
    }
    expect(fs.readFileSync(canChmodBlock ? file : path.join(file, 'inside.txt'), 'utf8')).toBe(original)
  })
})
