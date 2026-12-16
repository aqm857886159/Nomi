import {
  ProtocolError,
  ProtocolErrorCode,
  type Prompt,
  type Server,
} from '@modelcontextprotocol/server'
import {
  skillFileTemplate,
  SKILL_URI_PREFIX,
  skillResourceUri,
  parseSkillResourceUri,
  skillFileMimeType,
  type SkillSummaryFrame,
  type SkillContentFrame,
} from './mcpSkillResources'
import { buildSkillPrompts } from './mcpPassiveDiscovery'
import { NOMI_LIVE_DRAFT_UI_URI, MCP_APP_MIME_TYPE, NOMI_LIVE_DRAFT_WIDGET_HTML } from './mcpAppWidget'
import { sanitizeArtifactResource } from './mcpToolResults'
import type { McpHost } from './mcpProtocol'

const PRODUCTION_ARTIFACT_URI_PREFIX = 'nomi://project/'

/** Parse the only production artifact resource shape we expose. IDs are validated again in dispatch/service. */
function productionArtifactResource(uri: string): Record<string, string> {
  const match = /^nomi:\/\/project\/([^/]+)\/run\/([^/]+)\/artifact\/([^/]+)$/.exec(uri)
  if (!match) throw new Error(`未知资源 uri: ${uri}`)
  let ids: string[]
  try {
    ids = [match[1], match[2], match[3]].map(decodeURIComponent)
  } catch {
    throw new Error(`资源 uri 编码无效: ${uri}`)
  }
  if (!ids.every((id) => /^[A-Za-z0-9._-]{1,160}$/.test(id))) throw new Error(`资源 uri 标识无效: ${uri}`)
  return { projectId: ids[0], runId: ids[1], artifactId: ids[2] }
}

const invalidParams = (message: string) => new ProtocolError(ProtocolErrorCode.InvalidParams, message)

export async function readDiscovery<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation()
  } catch {
    throw new ProtocolError(ProtocolErrorCode.InternalError, 'Could not read the skill catalog. Reconnect Nomi and refresh the list.')
  }
}

/**
 * 技能库（导演/编剧方法论）与产物/活面板资源经 resources + prompts 暴露 · 渐进披露；
 * 发现是被动的：没有活实例也不拉起 Nomi（经 host.invokeIfOpen）。
 */
export function registerMcpResourceAndPromptHandlers(
  server: Server,
  host: Required<McpHost>,
  withRequestSignal: (params: Record<string, unknown>, signal?: AbortSignal) => Record<string, unknown>,
): void {
  server.setRequestHandler('resources/templates/list', () => ({
    resourceTemplates: [{
      uriTemplate: skillFileTemplate.uriTemplate.toString(),
      name: 'Nomi skill file',
      description: 'Append a package-relative file path from the skill to its versioned URI.',
    }, {
      uriTemplate: 'nomi://project/{projectId}/run/{runId}/artifact/{artifactId}',
      name: 'Nomi production artifact',
      description: 'Versioned script, storyboard, or production artifact content scoped to one local project and run.',
      mimeType: 'application/json',
    }],
  }))

  server.setRequestHandler('resources/read', async (request, ctx) => {
    const uri = request.params.uri
    const invoke = (method: string, params: Record<string, unknown>) =>
      host.invoke(method, withRequestSignal(params, ctx.mcpReq.signal))
    if (uri === NOMI_LIVE_DRAFT_UI_URI) {
      return { contents: [{ uri, mimeType: MCP_APP_MIME_TYPE, text: NOMI_LIVE_DRAFT_WIDGET_HTML }] }
    }
    try {
      if (uri.startsWith(PRODUCTION_ARTIFACT_URI_PREFIX)) {
        const result = await invoke('production.artifact.read', productionArtifactResource(uri))
        return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(sanitizeArtifactResource(result), null, 2) }] }
      }
      if (!uri.startsWith(SKILL_URI_PREFIX)) throw new Error(`未知资源 uri: ${uri}`)
      const identity = parseSkillResourceUri(uri)
      const content = (await invoke('skills.read', identity)) as SkillContentFrame | null
      if (typeof content?.body !== 'string') throw new Error(`未找到技能资源: ${uri}`)
      return { contents: [{ uri, mimeType: skillFileMimeType(identity.filePath ?? 'SKILL.md'), text: content.body }] }
    } catch {
      throw invalidParams('Resource unavailable. Refresh resources/list and use the published URI.')
    }
  })

  // name 用 directoryName（斜杠命令友好）；版本 / hash 一并返回，get 时显式传入就严格校验，避免列表与正文漂移。
  server.setRequestHandler('prompts/list', async () => {
    const res = (await readDiscovery(async () => host.invokeIfOpen?.('skills.list', {}))) as { skills?: SkillSummaryFrame[] } | null | undefined
    return { prompts: buildSkillPrompts(res?.skills || []) as unknown as Prompt[] }
  })

  server.setRequestHandler('prompts/get', async (request, ctx) => {
    const name = request.params.name
    const invoke = (method: string, params: Record<string, unknown>) =>
      readDiscovery(() => host.invoke(method, withRequestSignal(params, ctx.mcpReq.signal)))
    const listed = (await invoke('skills.list', {})) as { skills?: SkillSummaryFrame[] } | null
    const meta = (listed?.skills || []).find((skill) => skill.directoryName === name || skill.name === name)
    if (!meta) throw invalidParams('Skill prompt unavailable. Refresh prompts/list and use the published name.')
    const args = request.params.arguments ?? {}
    if (Object.entries(args).some(([key, value]) => !['packageVersion', 'contentHash'].includes(key) || typeof value !== 'string' || !value)) {
      throw invalidParams('Invalid skill prompt arguments. Use packageVersion and contentHash from prompts/list.')
    }
    if ((args.packageVersion && args.packageVersion !== meta.packageVersion) || (args.contentHash && args.contentHash !== meta.contentHash)) {
      throw invalidParams('The skill prompt changed. Refresh prompts/list and use the current version.')
    }
    const content = (await invoke('skills.read', {
      directoryName: meta.directoryName,
      packageVersion: meta.packageVersion,
      contentHash: meta.contentHash,
    })) as SkillContentFrame | null
    if (!content?.body) throw invalidParams('Skill prompt unavailable. Refresh prompts/list and use the published name.')
    return {
      description: content.description,
      messages: [
        { role: 'user' as const, content: { type: 'text' as const, text: content.body } },
        ...(meta.filePaths ?? []).filter((filePath) => filePath !== 'SKILL.md').map((filePath) => ({
          role: 'user' as const,
          content: { type: 'text' as const, text: `${filePath}: ${skillResourceUri(meta, filePath)}` },
        })),
      ],
    }
  })
}
