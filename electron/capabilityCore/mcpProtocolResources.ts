import { ProtocolError, ProtocolErrorCode, ResourceNotFoundError, type Prompt, type Server } from '@modelcontextprotocol/server'
import { toolField } from '../shared/agentCapabilities/capabilityErrorProjection'
import {
  skillFileTemplate,
  SKILL_URI_PREFIX,
  skillResourceUri,
  parseSkillResourceUri,
  skillFileMimeType,
  type SkillSummaryFrame,
  type SkillContentFrame,
} from './mcpSkillResources'
import { readDiscovery } from './mcpToolErrorResults'
import { buildSkillPrompts } from './mcpPassiveDiscovery'
import { NOMI_LIVE_DRAFT_UI_URI, MCP_APP_MIME_TYPE, NOMI_LIVE_DRAFT_WIDGET_HTML } from './mcpAppWidget'
import { sanitizeArtifactResource } from './mcpToolResults'
import type { McpHost } from './mcpProtocol'

const PRODUCTION_ARTIFACT_URI_PREFIX = 'nomi://project/'

function isResourceNotFound(error: unknown): boolean {
  if (ResourceNotFoundError.isInstance(error)) return true
  const failure = error && typeof error === 'object' ? error as Record<string, unknown> : undefined
  const message = typeof error === 'string' ? error : failure?.message
  return failure?.httpStatus === 404 || failure?.status === 404
    || failure?.code === 'ENOENT' || failure?.code === 'not_found' || failure?.code === 'resource_not_found'
    || (typeof message === 'string' && /\bnot found\b|未找到/i.test(message))
}

/** Parse the only production artifact resource shape we expose. IDs are validated again in dispatch/service. */
function productionArtifactResource(uri: string): Record<string, string> {
  const match = /^nomi:\/\/project\/([^/]+)\/run\/([^/]+)\/artifact\/([^/]+)$/.exec(uri)
  if (!match) throw new Error('Invalid artifact URI')
  const ids = match.slice(1).map(decodeURIComponent)
  if (!ids.every((id) => /^[A-Za-z0-9._-]{1,160}$/.test(id))) throw new Error('Invalid artifact ID')
  return { projectId: ids[0], runId: ids[1], artifactId: ids[2] }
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
  const invalidParams = (zh: string, en: string) =>
    new ProtocolError(ProtocolErrorCode.InvalidParams, host.getLocale?.() === 'en' ? en : zh)
  const resourceError = (zh: string, en: string) =>
    invalidParams(`${zh}，请刷新 resources/list 后重试。`, `${en}. Refresh resources/list and use the published URI.`)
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
    const artifact = uri.startsWith(PRODUCTION_ARTIFACT_URI_PREFIX)
    if (!artifact && !uri.startsWith(SKILL_URI_PREFIX)) throw resourceError('未知资源', 'Unknown resource')
    let identity
    try { identity = artifact ? productionArtifactResource(uri) : parseSkillResourceUri(uri) }
    catch { throw resourceError('资源 URI 无效', 'Invalid resource URI') }
    const missing = () => {
      const en = host.getLocale?.() === 'en'
      return new ResourceNotFoundError(uri, artifact
        ? (en ? 'Artifact resource not found' : '未找到产物资源')
        : (en ? 'Skill resource not found' : '未找到技能资源'))
    }
    let result: unknown
    try {
      result = await invoke(artifact ? 'production.artifact.read' : 'skills.read', identity)
    } catch (error) {
      if (isResourceNotFound(error)) throw missing()
      throw resourceError('资源不可用', 'Resource unavailable')
    }
    if (result == null) throw missing()
    if (artifact) {
      return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(sanitizeArtifactResource(result), null, 2) }] }
    }
    const content = result as SkillContentFrame
    if (typeof content.body !== 'string') throw missing()
    return { contents: [{ uri, mimeType: skillFileMimeType(identity.filePath ?? 'SKILL.md'), text: content.body }] }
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
    const publicName = toolField(name) || '?'
    const missing = () => invalidParams(`未找到技能提示词: ${publicName}，请刷新 prompts/list。`,
      `Skill prompt not found: ${publicName}. Refresh prompts/list and use the published name.`)
    if (!meta) throw missing()
    const args = request.params.arguments ?? {}
    if (Object.entries(args).some(([key, value]) => !['packageVersion', 'contentHash'].includes(key) || typeof value !== 'string' || !value)) {
      throw invalidParams('技能提示词参数无效，请使用 prompts/list 中的 packageVersion 和 contentHash。', 'Invalid skill prompt arguments. Use packageVersion and contentHash from prompts/list.')
    }
    if ((args.packageVersion && args.packageVersion !== meta.packageVersion) || (args.contentHash && args.contentHash !== meta.contentHash)) {
      throw invalidParams('技能提示词已变化，请刷新 prompts/list 后重试。', 'The skill prompt changed. Refresh prompts/list and use the current version.')
    }
    const content = (await invoke('skills.read', {
      directoryName: meta.directoryName,
      packageVersion: meta.packageVersion,
      contentHash: meta.contentHash,
    })) as SkillContentFrame | null
    if (!content?.body) throw missing()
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
