import { createHash } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { dialog, ipcMain } from 'electron'
import { readConfigFile, writeConfigFileAtomic } from '../configFileStore'
import { assertTrustedUiSender } from '../ipcSenderGuard'
import type { IpcRequestRegistry } from '../ipcRequestRegistry'
import { getSettingsRoot } from '../runtimePaths'
import { assertProjectAgentBinding, type ProjectBinding } from '../shared/projectBinding'
import {
  CHARACTER_IMAGES, characterCatalogSchema,
  type CharacterCatalogEntry, type CharacterImage, type CharacterImages,
  type CharacterLibraryRequest, type CharacterLibraryResponse,
} from '../shared/contracts/characterLibrary'
import { AssetImportError } from '../shared/contracts/assetImportResult'
import { mediaImportSizeRejection, MediaImportRejectedError } from '../shared/contracts/mediaImportPolicy'
import { readAssetHeader } from './assetBytes'
import { readMemoryPreview } from './assetPreview'
import { importLocalImageSet } from './localFileImport'
import { contentTypeFromMagicBytes } from './mediaTypes'
import type { ProjectInteractionCapture } from './projectInteractionCapture'
import { providerMediaSaveFailure } from './providerMediaFetch'

const INDEX = 'character-library.json'
const MAX_INDEX_BYTES = 2 * 1024 * 1024
const MAX_PREVIEW_BYTES = 1024 * 1024
const IMAGE_TYPES = new Set(['image/webp', 'image/png', 'image/jpeg'])
type Catalog = {
  root: string
  revision: string
  entries: Map<string, CharacterCatalogEntry>
}

function prefsPath(): string {
  return path.join(getSettingsRoot(), 'character-library-location.json')
}

function rememberedFolder(): string {
  const prefs = readConfigFile<{ folder: string }>(prefsPath(), value =>
    typeof (value as { folder?: unknown } | null)?.folder === 'string')
  return prefs.status === 'ok' ? prefs.value.folder : path.join(getSettingsRoot(), 'character-library')
}

export async function fileInCharacterPack(root: string, relativePath: string): Promise<string> {
  const file = await realpath(path.resolve(root, relativePath))
  const relative = path.relative(root, file)
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error('character file is outside its pack')
  }
  return file
}

async function readCatalog(folder: string): Promise<Catalog> {
  const root = await realpath(folder)
  const filename = await fileInCharacterPack(root, INDEX)
  const info = await stat(filename)
  if (!info.isFile() || info.size > MAX_INDEX_BYTES) throw new Error('invalid character catalog')
  const bytes = await readFile(filename)
  if (bytes.length > MAX_INDEX_BYTES) throw new Error('invalid character catalog')
  const parsed = characterCatalogSchema.parse(JSON.parse(bytes.toString('utf8')))
  return {
    root,
    revision: createHash('sha256').update(bytes).digest('hex'),
    entries: new Map(parsed.characters.map(entry => [entry.id, entry])),
  }
}

function catalogResponse(catalog: Catalog): CharacterLibraryResponse {
  const characters = Array.from(catalog.entries.values(), ({ id, name, description, tags, attribution, images }) => ({
    id, name, description, tags, attribution,
    fingerprint: createHash('sha256').update(CHARACTER_IMAGES.map(role => images[role].sha256).join('')).digest('hex').slice(0, 24),
  }))
  return { status: 'catalog', catalog: { revision: catalog.revision, characters } }
}

async function resolveImage(root: string, relativePath: string, signal: AbortSignal) {
  const file = await fileInCharacterPack(root, relativePath)
  const info = await stat(file)
  const fileName = path.basename(file)
  const contentType = contentTypeFromMagicBytes(await readAssetHeader(file, signal))
  if (!info.isFile() || !info.size || !contentType || !IMAGE_TYPES.has(contentType) ||
      mediaImportSizeRejection('asset-library', info.size)) {
    throw new Error('invalid character image')
  }
  return { file, contentType, fileName, size: info.size }
}

async function preview(catalog: Catalog, entry: CharacterCatalogEntry, image: CharacterImage, signal: AbortSignal): Promise<CharacterLibraryResponse> {
  try {
    const relativePath = image === 'headshot' ? entry.preview ?? entry.images.headshot.path : entry.images[image].path
    const source = await resolveImage(catalog.root, relativePath, signal)
    const scaled = await readMemoryPreview(source.file, source.contentType, signal, 240)
    if (scaled.previewState === 'ready') {
      return { status: 'preview', src: `data:${scaled.contentType};base64,${scaled.bytes.toString('base64')}` }
    }
    if (scaled.previewState === 'source' && source.size <= MAX_PREVIEW_BYTES) {
      const bytes = await readFile(source.file, { signal })
      if (bytes.length <= MAX_PREVIEW_BYTES) {
        return { status: 'preview', src: `data:${source.contentType};base64,${bytes.toString('base64')}` }
      }
    }
  } catch {
    signal.throwIfAborted()
  }
  return { status: 'missing-image' }
}

function isNoSpace(error: unknown): boolean {
  return error instanceof MediaImportRejectedError && error.rejection.reason === 'no-disk-space' ||
    error instanceof AssetImportError && error.reason === 'no-disk-space' ||
    providerMediaSaveFailure(error) === 'no-disk-space'
}

async function importCharacter(catalog: Catalog, entry: CharacterCatalogEntry, binding: ProjectBinding,
  assertCurrent: () => void, signal: AbortSignal): Promise<CharacterLibraryResponse> {
  let sources: Awaited<ReturnType<typeof resolveImage>>[]
  try {
    sources = await Promise.all(CHARACTER_IMAGES.map(role => resolveImage(catalog.root, entry.images[role].path, signal)))
  } catch {
    signal.throwIfAborted()
    return { status: 'missing-image' }
  }
  try {
    const assets = await importLocalImageSet(binding, CHARACTER_IMAGES.map((role, index) => {
      const source = sources[index]!
      return {
        path: source.file, fileName: `${entry.name}-${source.fileName}`, contentType: source.contentType,
        sha256: entry.images[role].sha256,
      }
    }), { assertCurrent, signal })
    assertCurrent()
    const images = Object.fromEntries(CHARACTER_IMAGES.map((role, index) => [role, assets[index]!.data.url]))
    return { status: 'imported', images: images as CharacterImages<string> }
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof AssetImportError && error.reason === 'source-unreadable') return { status: 'missing-image' }
    if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return { status: 'missing-image' }
    return { status: isNoSpace(error) ? 'no-space' : 'failed' }
  }
}

export function registerCharacterLibraryIpc(captureInteraction: ProjectInteractionCapture, requests: IpcRequestRegistry): void {
  let current: Catalog | undefined

  ipcMain.handle('nomi:assets:characters', async (event, request: CharacterLibraryRequest): Promise<CharacterLibraryResponse> => {
    assertTrustedUiSender(event)
    if (request?.action === 'list' || request?.action === 'choose') {
      const choose = request.action === 'choose'
      try {
        const selection = choose ? await dialog.showOpenDialog({ properties: ['openDirectory'] }) : null
        if (selection?.canceled) return { status: 'cancelled' }
        const loaded = await readCatalog(selection?.filePaths[0] ?? rememberedFolder())
        if (choose) writeConfigFileAtomic(prefsPath(), { folder: loaded.root })
        current = loaded
        return catalogResponse(loaded)
      } catch (error) {
        if (!choose) current = undefined
        return { status: !choose && (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'unavailable' : 'invalid' }
      }
    }
    if (request?.action !== 'preview' && request?.action !== 'import') return { status: 'invalid' }
    const catalog = current
    const entry = catalog?.revision === request.revision ? catalog.entries.get(request.id) : undefined
    if (!catalog || !entry) return { status: 'unavailable' }
    if (request.action === 'preview') {
      if (!CHARACTER_IMAGES.includes(request.image)) return { status: 'invalid' }
      return await requests.run(event.sender, '', undefined, signal => preview(catalog, entry, request.image, signal))
        ?? { status: 'cancelled' }
    }
    const binding = request.projectBinding
    assertProjectAgentBinding(binding)
    const assertCurrent = captureInteraction(event, request)
    if (!assertCurrent) return { status: 'failed' }
    return await requests.run(event.sender, '', assertCurrent,
      signal => importCharacter(catalog, entry, binding, assertCurrent, signal)) ?? { status: 'cancelled' }
  })
}
