// 盘上那份剧本的读和写（项目没在窗口里打开时）。正文怎么读、怎么写不在这里定：和窗口共用
// shared/document/documentContent，这里只负责「哪一篇」和「放回整份记录」。写只由网关在写盘队列里调用，见 gateway.ts。
import { documentContentHash, documentPlainText, mintDocumentId, storedDocuments, writeDocumentContent } from '../shared/document/documentContent'
import type { DocumentReadInput, DocumentReadResult } from '../shared/agentCapabilities/documentRead'
import type { DocumentWholeWrite, DocumentWriteResult } from '../shared/agentCapabilities/documentWrite'
import { DOCUMENT_POSITION_UNAVAILABLE_ADVICE } from '../shared/surfacePortBinding'
import { readProject, type ProjectRecord } from '../projects/repository'
import { normalizeSnapshot } from './canvasGraph'
import { readProjectFromOutside } from './projectOutsideAccess'
import { RendererUnavailableError, requestRenderer } from './rendererBridge'
import { RpcError, throwIfRequestAborted } from './rpcError'

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function notFound(): Error {
  return Object.assign(new Error('Creation document not found'), { code: 'document_not_found' })
}

/** 点名的那一篇；没点名、或点的不在，是当前那一篇，再不然第一篇。 */
function locate(payload: Record<string, unknown>, documentId: string | undefined): { documents: unknown[]; at: number } {
  const documents = storedDocuments(payload)
  return { documents, at: Math.max(0, documents.findIndex((item) => record(item).id === (documentId || payload.activeDocumentId))) }
}

function projectOf(projectId: string): ProjectRecord {
  const project = readProject(projectId)
  if (!project) throw Object.assign(new Error(`Project not found: ${projectId}`), { code: 'project_not_found' })
  return project
}

/** 问创作者同不同意写之前，说得出写进哪个项目。 */
export function documentWriteTarget(projectId: string): { projectName: string } {
  return { projectName: projectOf(projectId).name }
}

function selectionUnavailable(): never {
  throw new RpcError(DOCUMENT_POSITION_UNAVAILABLE_ADVICE.message, 409, {
    code: 'document_position_unavailable',
    nextAction: DOCUMENT_POSITION_UNAVAILABLE_ADVICE.nextAction,
    capability: 'document.read',
  })
}

/** 选区只由当前项目的编辑器回答。盘上没有选区。 */
export async function readProjectDocument(
  projectId: string,
  documentId: string | undefined,
  scope: DocumentReadInput['scope'],
  signal?: AbortSignal,
): Promise<DocumentReadResult> {
  throwIfRequestAborted(signal)

  if (scope === 'selection') {
    const reply = await readProjectFromOutside(
      { projectId, ...(signal ? { signal } : {}) },
      async () => {
        try {
          return await requestRenderer(
            'document.read',
            { projectId, documentId, scope },
            15_000,
          )
        } catch (error) {
          if (error instanceof RendererUnavailableError) return null
          throw error
        }
      },
      async () => null,
    )

    throwIfRequestAborted(signal)
    const text = record(reply).text
    if (typeof text !== 'string' || text.length === 0) selectionUnavailable()
    return { text }
  }

  const { documents, at } = locate(record(projectOf(projectId).payload), documentId)
  if (at >= documents.length) throw notFound()
  return { text: documentPlainText(record(documents[at]).contentJson) }
}

/** 在锁内现值上改一篇剧本，返回要写回去的整份记录和回执。只动这一篇的正文和时间，别的原样。 */
export function withDocumentWritten(
  current: ProjectRecord,
  documentId: string | undefined,
  mutation: DocumentWholeWrite,
): { record: ProjectRecord; receipt: DocumentWriteResult } {
  const payload = record(current.payload)
  const { documents, at } = locate(payload, documentId)
  // 读可以退到当前那一篇，写不行：点名的那篇不在，就不往别的篇里写。
  if (documentId && record(documents[at]).id !== documentId) throw notFound()
  const document = record(documents[at])
  // 外部新建、还没打开过的项目一篇都没有：写进来的就是第一篇。
  const id = typeof document.id === 'string' && document.id.trim() ? document.id : mintDocumentId()
  const contentJson = writeDocumentContent(documents[at] === document ? document.contentJson : documents[at], mutation)
  const written = { version: 1, title: '', ...document, id, contentJson, updatedAt: Date.now() }
  const next = [...documents]
  next[at] = written
  return {
    record: {
      ...current,
      payload: {
        ...payload,
        // 打开项目时没有画布的记录会被当成「还没用过」整份换成空项目，刚写进去的剧本就没了。
        generationCanvas: payload.generationCanvas ?? normalizeSnapshot(undefined),
        workbenchDocuments: next,
        activeDocumentId: id,
      },
    },
    // 和窗口回的是同一种回执（documentSessionPort 的 documentSessionState）。
    receipt: { applied: true, revision: written.updatedAt, contentHash: documentContentHash(documentPlainText(contentJson)) },
  }
}
