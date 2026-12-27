import { desktopT } from '../desktopStrings'
import { ProtocolError, ProtocolErrorCode, ResourceNotFoundError, type Server } from '@modelcontextprotocol/server'
import { toolField } from '../shared/agentCapabilities/capabilityErrorProjection'
import {
  SKILL_URI_PREFIX,
  skillResourceUri,
  parseSkillResourceUri,
  skillFileMimeType,
  type SkillSummaryFrame,
  type SkillContentFrame,
} from './mcpSkillResources'
import { readDiscovery } from './mcpToolErrorResults'
import { readStaticResource } from './mcpPassiveDiscovery'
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
  leaseFor: (projectId: string) => string | undefined,
): void {
  const locale = () => host.getLocale?.() ?? 'zh-CN'
  const invalidParams = (message: string) => new ProtocolError(ProtocolErrorCode.InvalidParams, message)
  server.setRequestHandler('resources/read', async (request, ctx) => {
    const uri = request.params.uri
    const invoke = (method: string, params: Record<string, unknown>) =>
      host.invoke(method, withRequestSignal(params, ctx.mcpReq.signal))
    const fixed = readStaticResource(uri, host.getLocale?.() ?? 'zh-CN')
    if (fixed) return fixed
    const artifact = uri.startsWith(PRODUCTION_ARTIFACT_URI_PREFIX)
    if (!artifact && !uri.startsWith(SKILL_URI_PREFIX)) throw invalidParams(desktopT('resource.unknown', {}, locale()))
    let identity
    try { identity = artifact ? productionArtifactResource(uri) : parseSkillResourceUri(uri) }
    catch { throw invalidParams(desktopT('resource.invalidUri', {}, locale())) }
    const missing = () => {
      return new ResourceNotFoundError(uri, artifact
        ? desktopT('resource.noArtifact', {}, locale())
        : desktopT('resource.noSkill', {}, locale()))
    }
    let result: unknown
    try {
      // 没开过这个项目就没有钥匙，主进程拒绝后照实告诉助手先开会话。
      result = artifact
        ? await invoke('production.artifact.read', { ...identity, leaseHandle: leaseFor((identity as { projectId: string }).projectId) })
        : await invoke('skills.read', identity)
    } catch (error) {
      if (isResourceNotFound(error)) throw missing()
      const needsSession = (error as { code?: unknown } | null)?.code === 'lease_required'
      throw invalidParams(desktopT(needsSession ? 'resource.openSession' : 'resource.unavailable', {}, locale()))
    }
    if (result == null) throw missing()
    if (artifact) {
      return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(sanitizeArtifactResource(result), null, 2) }] }
    }
    const content = result as SkillContentFrame
    if (typeof content.body !== 'string') throw missing()
    return { contents: [{ uri, mimeType: skillFileMimeType(identity.filePath ?? 'SKILL.md'), text: content.body }] }
  })

  server.setRequestHandler('prompts/get', async (request, ctx) => {
    const name = request.params.name
    const invoke = (method: string, params: Record<string, unknown>) =>
      readDiscovery(() => host.invoke(method, withRequestSignal(params, ctx.mcpReq.signal)))
    const listed = (await invoke('skills.list', {})) as { skills?: SkillSummaryFrame[] } | null
    const meta = (listed?.skills || []).find((skill) => skill.directoryName === name || skill.name === name)
    const publicName = toolField(name) || '?'
    const missing = () => invalidParams(desktopT('resource.noPrompt', { publicName }, locale()))
    if (!meta) throw missing()
    const args = request.params.arguments ?? {}
    if (Object.entries(args).some(([key, value]) => !['packageVersion', 'contentHash'].includes(key) || typeof value !== 'string' || !value)) {
      throw invalidParams(desktopT('resource.invalidPrompt', {}, locale()))
    }
    if ((args.packageVersion && args.packageVersion !== meta.packageVersion) || (args.contentHash && args.contentHash !== meta.contentHash)) {
      throw invalidParams(desktopT('resource.changedPrompt', {}, locale()))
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
