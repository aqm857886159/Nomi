import { readBoundProject } from './projectSnapshot'
import crypto from 'node:crypto'

import { readProject, saveProject } from '../projects/repository'

import { createDefaultWorkbenchDocument, normalizeWorkbenchDocument, type WorkbenchDocument } from '../shared/workbenchDocument'
import { editScriptDocument } from '../shared/scriptDocument'
import type { ProjectBinding } from '../shared/projectBinding'

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function textOf(value: unknown): string {
  const node = record(value)
  if (node.type === 'text' && typeof node.text === 'string') return node.text
  if (node.type === 'hardBreak') return '\n'
  if (!Array.isArray(node.content)) return ''
  const children = node.content.map(textOf)
  if (node.type === 'bulletList') return children.map(text => '- ' + text).join('\n')
  if (node.type === 'orderedList') {
    const start = Number(record(node.attrs).start ?? 1)
    return children.map((text, index) => (start + index) + '. ' + text).join('\n')
  }
  if (node.type === 'taskItem') return (record(node.attrs).checked ? '- [x] ' : '- [ ] ') + children.join('\n')
  return children.join(node.type === 'paragraph' || node.type === 'heading' ? '' : '\n')
}

function projectDocument(projectId: string, documentId?: string, binding?: ProjectBinding) {
  const project = binding ? readBoundProject(binding) : readProject(projectId)
  if (!project) throw Object.assign(new Error(`Project not found: ${projectId}`), { code: 'project_not_found' })
  const payload = record(project.payload)
  const documents = Array.isArray(payload.workbenchDocuments) ? [...payload.workbenchDocuments] as WorkbenchDocument[]
    : payload.workbenchDocument ? [normalizeWorkbenchDocument(payload.workbenchDocument)] : []
  // Do not turn a dangling active identity into a new document.
  if (!documents.length && !documentId && !payload.activeDocumentId) documents.push(createDefaultWorkbenchDocument())
  const selectedId = documentId || payload.activeDocumentId
  const document = documents.find((item) => item?.id === selectedId) ?? (documentId ? undefined : documents[0])
  if (!document) throw Object.assign(new Error('Creation document not found'), { code: 'document_not_found' })
  return { project, documents, document }
}

export function readProjectDocument(projectId: string, documentId: string | undefined, scope: 'full' | 'selection', binding?: ProjectBinding) {
  const { document } = projectDocument(projectId, documentId, binding)
  // MCP has no editor cursor. A selection request therefore reads the current document
  // rather than inventing a range; renderer Host calls still own real selection anchors.
  void scope
  return { text: textOf(document.contentJson).trim() }
}

export async function writeProjectDocument(
  projectId: string,
  documentId: string | undefined,
  operation: 'insert' | 'replace' | 'append',
  content: string,
  expectedBinding: ProjectBinding,
) {
  const { project, documents, document } = projectDocument(projectId, documentId, expectedBinding)
  const next = editScriptDocument(document, operation, content)
  const { workbenchDocument: _legacy, ...payload } = record(project.payload)
  const saved = await saveProject(projectId, {
    ...project, expectedBinding, expectedRevision: project.revision,
    payload: { ...payload, workbenchDocuments: documents.map(item => item === document ? next : item), activeDocumentId: next.id },
  })
  return {
    applied: true as const,
    revision: Number(saved.revision ?? 0),
    contentHash: crypto.createHash('sha256').update(textOf(next.contentJson).trim(), 'utf8').digest('hex'),
  }
}
