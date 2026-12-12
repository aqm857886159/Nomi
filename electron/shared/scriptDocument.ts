import { markdownToTiptapContent } from './markdownToTiptap'
import { normalizeWorkbenchContentJson, type WorkbenchDocument } from './workbenchDocument'
import { SurfacePortWireError } from './surfacePortBinding'
import type { DocumentWriteInput } from './agentCapabilities/documentWrite'

export function editScriptDocument(document: WorkbenchDocument, operation: DocumentWriteInput['operation'], content: string): WorkbenchDocument {
  const nodes = markdownToTiptapContent(content)
  if (!nodes.length) throw new SurfacePortWireError('capability_input_invalid')
  const current = normalizeWorkbenchContentJson(document.contentJson) as { type: 'doc'; content?: unknown[] }
  const contentJson = operation === 'append'
    ? { ...current, content: [...(Array.isArray(current.content) ? current.content : []), ...nodes] }
    : operation === 'insert'
      ? { ...current, content: [...nodes, ...(current.content ?? [])] }
      : { ...current, content: nodes }
  return { ...document, contentJson, updatedAt: Date.now() }
}
