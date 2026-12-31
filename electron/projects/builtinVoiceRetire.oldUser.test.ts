/**
 * 老项目里用着自带配音「声音」的卡（上游 2027-01-06 停用 gpt-4o-mini-tts），升级之后：
 *   打开：项目文件一个字不多写，出过的声音照样在卡上、文件读得到；
 *   配音卡：不换就发不出去，也不花钱；点「换成」之后真的出一段声音，发出去的是后继和最像的那个嗓子；
 *   转写卡：什么都不用点，照常把声音转成字。
 *
 * 三样老东西都是旧版自己落的盘：项目由 0.24.1 / 0.25.1 造（generators/zzBuiltinVoiceGen.ts.txt），
 * 连接和目录是 0.24.0 的 builtin-connection/v0.24.0-builtin-plain（里面真有「声音」这一行和它的两条路由）。
 * 打开、换模型、组请求、发送、落盘全走产品自己的函数；只有「上游」是假的：拦下 fetch，不出网、不花钱。
 */
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { buildWorld, seedOldUserData, worldRows } from '../../tests/world'
import { copyOldUserData, resolveOldUserData } from '../../tests/world/oldUserData.mjs'
import { runTask } from '../runtime'
import { approvedSend } from '../tasks/approvedRunTestUtils'
import { projectSaveRequestSchema } from '../shared/contracts/projectSave'
import { openWorkspaceFolder } from '../workspace/workspaceIpc'
import { createProject, readProject, readProjectAsync, saveProject } from './repository'
import type { ModelOption } from '../../src/config/models'
import { buildNodeModelChangePatch } from '../../src/workbench/generationCanvas/nodes/buildNodeModelChangePatch'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { buildCatalogTaskRequest } from '../../src/workbench/generationCanvas/runner/catalogTaskActions'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { createWorkbenchProjectPersistenceService } from '../../src/workbench/project/projectPersistenceService'

const dirs = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: (name: string) => path.join(dirs.root, name), getAppPath: () => process.cwd(), getName: () => 'Nomi', getVersion: () => '0.26.0', on: () => undefined },
  ipcMain: { on: () => undefined, handle: () => undefined, removeHandler: () => undefined },
  webContents: { getAllWebContents: () => [] },
  BrowserWindow: { getAllWindows: () => [] },
  safeStorage: { isEncryptionAvailable: () => true, encryptString: (value: string) => Buffer.from(value), decryptString: (value: Buffer) => value.toString() },
}))

type Cards = Record<'dubDefault' | 'dubOnyx' | 'dubEmpty' | 'transcribe', string>
type Sent = { url: string; body: string }
let folder = ''
let cards: Cards
let sent: Sent[] = []
const cleanups: Array<() => unknown> = []
const projectFile = () => path.join(folder, '.nomi', 'project.json')
const card = (id: string): GenerationCanvasNode => useGenerationCanvasStore.getState().nodes.find((node) => node.id === id)!
const SUCCESSOR = { value: 'seed-audio-1.5', modelKey: 'seed-audio-1.5', vendor: 'apimart', label: 'Seed Audio 1.5', kind: 'audio', meta: { archetypeId: 'seed-audio-1.5' } } as ModelOption

/** 上游：音频任务受理就回任务号，查一次就出；转写回一行字；旧的配音接口已经停了。 */
async function upstream(input: unknown, init?: { body?: unknown }): Promise<Response> {
  const url = String((input as { url?: string })?.url ?? input)
  const raw = init?.body
  sent.push({ url, body: typeof raw === 'string' ? raw : raw ? await new Response(raw as BodyInit).text() : '' })
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
  if (url.endsWith('/v1/audios/generations')) return json({ code: 200, data: [{ status: 'submitted', task_id: 'task-1' }] })
  if (url.endsWith('/v1/audio/transcriptions')) return json({ text: '海风轻拂，她终于回到了这座小城。' })
  return json({ error: { message: 'The model `gpt-4o-mini-tts` has been deprecated' } }, 404)
}

async function openOldProject(release: string): Promise<{ bytes: string }> {
  const connection = seedOldUserData('builtin-connection/v0.24.0-builtin-plain')
  const root = makeTempDir('nomi-old-voice-')
  dirs.root = connection.rootDir
  const oldCatalog = JSON.parse(fs.readFileSync(path.join(connection.settingsDir, 'model-catalog.json'), 'utf8')) as { models: Array<{ modelKey: string }> }
  expect(oldCatalog.models.some((row) => row.modelKey === 'nomi-audio'), '老目录里真有「声音」这一行').toBe(true)
  // 升级后第一次打开：主人的内置种子对账在这份老目录上跑一遍。
  const upgraded = buildWorld({ settingsDir: connection.settingsDir, projects: [] })
  expect((worldRows(connection).models as Array<{ modelKey: string }>).some((row) => row.modelKey === 'nomi-audio')).toBe(false)
  // 倒着收：先把家目录还回去，再删这个世界。
  cleanups.push(upgraded.cleanup, connection.cleanup, connection.activate(), () => fs.rmSync(root, { recursive: true, force: true }))

  const profile = path.join(root, 'old-user')
  copyOldUserData(resolveOldUserData(`projects/${release}-builtin-voice`).dir, profile)
  folder = path.join(profile, 'project')
  cards = (JSON.parse(fs.readFileSync(path.join(profile, 'manifest.json'), 'utf8')) as { cards: Cards }).cards
  await openWorkspaceFolder({ rootPath: folder, initialize: false }, { createProject, selectedRootPaths: new Set([folder]), confirmInitialize: () => true, homedir: dirs.root })
  const bytes = fs.readFileSync(projectFile(), 'utf8')
  const service = createWorkbenchProjectPersistenceService({ setActiveProject: () => {}, isActiveProject: () => true })
  const project = await service.hydrateProject((JSON.parse(bytes) as { id: string }).id, {
    signal: new AbortController().signal, assertCurrent: () => {}, readProject: async (id) => ({ record: await readProjectAsync(id) }),
  })
  cleanups.push(service.bindProjectPersistence({ project: project!, isHydrating: () => false, canPersist: () => true, onSaved: () => {}, onSaveError: (error) => { throw error } }))
  return { bytes }
}

/** 点「生成」之后主进程收到的那一份，原样交给它的发送口（报价和点头是另一层，这里放行）。 */
function generate(node: GenerationCanvasNode) {
  const { vendor, request } = buildCatalogTaskRequest(node, { references: { referenceAudios: [] } })
  const projectId = (JSON.parse(fs.readFileSync(projectFile(), 'utf8')) as { id: string }).id
  return runTask(...approvedSend({ vendor, request: { ...request, extras: { ...request.extras, projectId } } }))
}

/** 失败卡上点「换成 Seed Audio 1.5」。 */
function switchToSuccessor(id: string): void {
  const { nodes, edges, updateNode } = useGenerationCanvasStore.getState()
  updateNode(id, buildNodeModelChangePatch({ node: card(id), nodes, edges, modelOptions: [SUCCESSOR], value: 'seed-audio-1.5', vendor: 'apimart' }))
}

beforeEach(() => {
  sent = []
  const storage = new Map<string, string>()
  vi.stubGlobal('fetch', upstream)
  const save = async (id: string, input: unknown) => {
    const [projectId, command] = projectSaveRequestSchema.parse(structuredClone([id, input]))
    return { ok: true, value: await saveProject(projectId, command) }
  }
  vi.stubGlobal('window', {
    nomiDesktop: { projects: { read: readProject, readAsync: readProjectAsync, listAsync: async () => [], save } },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    setTimeout, clearTimeout, dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {},
  })
})

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  vi.unstubAllGlobals()
})

describe.each(['v0.24.1', 'v0.25.1'])('%s 的老项目：卡上用着自带的配音「声音」', (release) => {
  it('打开：项目文件一个字不多写；出过的声音还在卡上、文件读得到，转出来的字也在', async () => {
    const { bytes } = await openOldProject(release)
    await new Promise((resolve) => setTimeout(resolve, 50))
    // eslint-disable-next-line test-waits/wall-clock -- 要证的是打开以后没有写盘
    expect(fs.readFileSync(projectFile(), 'utf8')).toBe(bytes)
    for (const id of [cards.dubDefault, cards.dubOnyx]) {
      expect(card(id).meta).toMatchObject({ modelKey: 'nomi-audio', modelVendor: 'apimart' })
      expect(card(id).result?.type).toBe('audio')
      const file = path.join(folder, String(card(id).result?.url).replace(/^nomi-local:\/\/asset\/[^/]+\//, ''))
      expect(fs.statSync(file).size, file).toBeGreaterThan(1000)
    }
    expect(card(cards.transcribe).result).toMatchObject({ type: 'text', text: '海风轻拂，她终于回到了这座小城。' })
  })

  it.each([
    ['dubDefault', { voice: 'speaker://zh_female_vv_uranus_bigtts', rate: 0, line: '用 @音频1（Vivi）的音色朗读：“海风轻拂，她终于回到了这座小城。”' }],
    ['dubOnyx', { voice: 'speaker://zh_male_cixingjieshuonan_uranus_bigtts', rate: 20, line: 'Use the voice in @音频1 (Deep male narrator) to say “The harbor was quiet that night.”' }],
    ['dubEmpty', { voice: 'speaker://zh_female_wenroushunv_uranus_bigtts', rate: 0, line: '用 @音频1（温柔淑女）的音色朗读：“别回头，一直往前走。”' }],
  ] as const)('配音卡 %s：不换发不出去；换成后继之后真的受理，发出去的是新模型和最像的嗓子', async (name, expected) => {
    await openOldProject(release)
    await expect(generate(card(cards[name]))).rejects.toThrow('Model is retired: nomi-audio')
    expect(sent, '停掉的模型一次都没发出去').toEqual([])

    const before = card(cards[name])
    useGenerationCanvasStore.getState().updateNode(cards[name], { status: 'error', error: 'Model is retired: nomi-audio' })
    switchToSuccessor(cards[name])
    const switched = card(cards[name])
    expect(switched.result, '换模型不动出过的声音').toEqual(before.result)
    expect(switched.prompt, '他写的台词一个字不动').toBe(before.prompt)
    expect(expected.line).toContain(before.prompt)
    expect([switched.status, switched.error], '已经换掉了，「已下线」不再挂着').toEqual([before.result ? 'success' : 'idle', undefined])

    await generate(card(cards[name]))
    expect(sent[0]?.url).toBe('https://api.apimart.ai/v1/audios/generations')
    const body = JSON.parse(sent[0]!.body) as Record<string, unknown>
    expect(body).toMatchObject({ model: 'seed-audio-1.5', task_type: 'generate', audio_urls: [expected.voice] })
    expect(sent[0]!.body).toContain(JSON.stringify(expected.line).slice(1, -1))
    expect(sent[0]!.body).toContain(`"speech_rate":${expected.rate}`)
    expect(sent[0]!.body).not.toMatch(/onyx|shimmer|alloy|"speed"/)
  })

  it('转写卡：什么都不用点，照常把声音转成字；卡上存的东西不动', async () => {
    const { bytes } = await openOldProject(release)
    const result = await generate(card(cards.transcribe)) as { status: string; raw: { text?: string } }
    expect(result).toMatchObject({ status: 'succeeded', raw: { text: '海风轻拂，她终于回到了这座小城。' } })
    expect(sent.map((row) => row.url)).toEqual(['https://api.apimart.ai/v1/audio/transcriptions'])
    expect(sent[0]!.body).toContain('whisper-1')
    expect(card(cards.transcribe).meta).toMatchObject({ modelKey: 'nomi-audio', archetype: { id: 'nomi-audio', modeId: 'transcribe' } })
    expect(fs.readFileSync(projectFile(), 'utf8')).toBe(bytes)
  })
})
