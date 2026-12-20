// MCP 被动发现的唯一主人（docs/engineering/concept-owners/mcp.passive-discovery.json）：握手选项、四个列表、
// 静态资源读、「哪些帧算被动」的判定。活着的 Nomi（createNomiMcpServer）和 Nomi 关着时的转发口（answerPassiveRequest）
// 都从这里装，答出来的字节同源；握手与版本协商交给 SDK 的 Server（framework-boundaries.json 的 mcp-server 区）。
// 必须 electron-free：转发口跑在裸 Node 上（mcpLauncherClosure.test.ts 守）。
import {
  InMemoryTransport, ResourceNotFoundError, Server, isJSONRPCRequest,
  type JSONRPCMessage, type JSONRPCRequest, type ListToolsResult, type Prompt, type ReadResourceResult, type Resource, type ServerOptions,
} from '@modelcontextprotocol/server'

import { MCP_APP_STATIC_RESOURCES, NOMI_LIVE_DRAFT_UI_URI } from './mcpAppWidget'
import { skillFileMimeType, skillFileTemplate, skillResourceUri, type SkillSummaryFrame } from './mcpSkillResources'
import { MCP_TOOL_RESOLVER } from './mcpToolCatalog'
import type { ResultLocale } from './mcpToolResults'

/** 只协商 2025 家族；2026-07-28 等审批改成 input_required 后再放开（docs/plan/2026-10-05-mcp-official-sdk.md 第 2 段）。 */
export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const
export const SERVER_INFO = { name: 'nomi-capability-core', version: '0.1.0' }

// Some MCP clients render a flat TypeScript signature without if/then.
// Explain how to read it at negotiation, without duplicating any field list.
const buildMcpInstructions = (locale: ResultLocale): string => locale === 'en'
  ? 'Before calling an edit tool, check its input requirements for the selected operation and nested action. ' +
    'A field shown as optional (?) in a flat signature may be required for that operation. ' +
    'Include every required field on the first call, following the tool description and read result.\n' +
    'First inspect usable models via nomi_read(target="models") then nomi_read(target="model", modelId), and creator skills via resources/list and prompts/list. ' +
    'Before heavy image or video work, offer concrete choices from the supported options: model and speed/quality variant, aspect ratio, duration, resolution, reference images or frame slots, and director style/playbook vs a quick single-shot draft. Respect choices already made. ' +
    'Drive local Nomi workflows with nomi_* tools: safely create production drafts, read runs/events/artifacts, and deep-link back into Nomi; paid generation always goes through the run-owned spend gate. Nomi also exposes its creator skill library (shot breakdown, camera movement, consistency, cinematography, dialogue, structure, and more) via resources/prompts — inspect available skills with resources/list and load relevant ones with resources/read or prompts/get before writing prompts, assembling the canvas, or running generation.'
  : '编辑前请先查看所选操作和子操作的输入要求。参数列表中标为可选（?）的字段可能在当前操作中必填。请按工具说明和读取结果，在首次调用时填齐。\n' +
    '先用 nomi_read(target="models") 和 nomi_read(target="model", modelId) 查可用模型与参数，用 resources/list 和 prompts/list 查创作技能。' +
    '批量或高成本生成图片、视频前，按实有能力给出可选方案，包括模型、速度或画质版本、画幅、时长、分辨率、参考图或首尾帧、导演风格或剧本流程与快速单镜草稿。沿用已选项。' +
    '用 nomi_* 工具在本机驱动 Nomi：可安全发起制作草稿、读取 Run/事件/产物并深链回 Nomi；付费生成只走 Run-owned 生成门。另经 resources/prompts 暴露 Nomi 的创作者技能库（拆镜头/运镜/一致性/摄影/对白/结构等方法论）——做视频/剧本前先 resources/list 看有哪些、resources/read 或 prompts/get 载入相关技能，再据其方法论写提示词、组装画布、驱动生成，产出质量更专业。'

const LIST_CHANGED = { listChanged: true }

/** 握手时声明的一切（能力、通知合并、说明、可协商的版本）：活着的 Server 和本地应答用同一份。 */
export function catalogServerOptions(locale: ResultLocale): ServerOptions {
  return {
    capabilities: { tools: LIST_CHANGED, resources: LIST_CHANGED, prompts: LIST_CHANGED },
    debouncedNotificationMethods: ['notifications/tools/list_changed', 'notifications/resources/list_changed', 'notifications/prompts/list_changed'],
    instructions: buildMcpInstructions(locale),
    supportedProtocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
  }
}

/** tools/list 预声明 _meta.ui 的工具（name 级；nomi_read 整体广告，运行时按 target 决定是否真挂 widget frame）。 */
export const WIDGET_TOOL_NAMES: ReadonlySet<string> = new Set(['nomi_run_start', 'nomi_read', 'nomi_operation_gate', 'nomi_operation_execute'])

/** 把 tools/list 投成线上形状（字节由特征测试钉死；check:mcp-payload 量的是其中四个字段）。 */
function projectToolsList(locale: ResultLocale) {
  return MCP_TOOL_RESOLVER.list().map((tool) => {
    const { name, description, inputSchema } = tool
    const title = { title: tool.titleByLocale[locale] }
    const projectedAnnotations = 'annotations' in tool ? tool.annotations : undefined
    const annotations = projectedAnnotations ? { annotations: projectedAnnotations } : {}
    return WIDGET_TOOL_NAMES.has(name)
      ? {
          name, ...title, description, inputSchema, ...annotations,
          _meta: {
            ui: { resourceUri: NOMI_LIVE_DRAFT_UI_URI },
            'openai/outputTemplate': NOMI_LIVE_DRAFT_UI_URI,
            'openai/toolInvocation/invoking': locale === 'en' ? 'Nomi is working…' : 'Nomi 生成中…',
            'openai/toolInvocation/invoked': locale === 'en' ? 'Nomi updated' : 'Nomi 已更新',
          },
        }
      : { name, ...title, description, inputSchema, ...annotations }
  })
}

export function buildSkillResources(skills: readonly SkillSummaryFrame[]): Array<Record<string, string>> {
  return skills.flatMap(skill => {
    const uri = skillResourceUri(skill)
    return uri ? [{ uri, name: skill.name, description: skill.description, mimeType: skillFileMimeType('SKILL.md') }] : []
  })
}

function buildSkillPrompts(skills: readonly SkillSummaryFrame[]): Array<Record<string, unknown>> {
  return skills.map((skill) => ({
    name: skill.directoryName,
    title: skill.name,
    description: skill.description,
    arguments: [
      { name: 'packageVersion', description: 'Package version from prompt metadata.', required: false },
      { name: 'contentHash', description: 'Content hash from prompt metadata.', required: false },
    ],
    _meta: { packageVersion: skill.packageVersion, contentHash: skill.contentHash },
  }))
}

/** 静态资源 URI 集合：被动帧判定只查它，从同一份目录（MCP_APP_STATIC_RESOURCES）派生，不写死 URI。 */
const STATIC_RESOURCE_URIS: ReadonlySet<string> = new Set(MCP_APP_STATIC_RESOURCES.map((resource) => resource.uri))

/** 静态资源的 resources/read 回答；不是静态资源返回 undefined（交给活着的 Nomi 读技能 / 产物）。 */
export function readStaticResource(uri: string, locale: ResultLocale): ReadResourceResult | undefined {
  const resource = MCP_APP_STATIC_RESOURCES.find((candidate) => candidate.uri === uri)
  return resource ? { contents: [{ uri, mimeType: resource.mimeType, text: resource.localized[locale].text }] } : undefined
}

const PASSIVE_METHODS: ReadonlySet<string> = new Set(['initialize', 'ping', 'tools/list', 'resources/list', 'resources/templates/list', 'prompts/list'])

/**
 * 被动帧：宿主连上、刷新列表、探活、预取静态面板时发的请求。它们不需要 Nomi 开着，也不算「真叫 Nomi 干活」：
 * 转发口据此决定要不要冷启 Nomi，Nomi 的 HTTP 据此决定要不要续后台空闲钟（09-28 #916 合同）。
 */
export function isPassiveRequest(message: unknown): boolean {
  if (!isJSONRPCRequest(message)) return false
  if (PASSIVE_METHODS.has(message.method)) return true
  const uri = (message.params as { uri?: unknown } | undefined)?.uri
  return message.method === 'resources/read' && typeof uri === 'string' && STATIC_RESOURCE_URIS.has(uri)
}

type PassiveDiscoveryDeps = Readonly<{
  locale: () => ResultLocale
  /** 技能库摘要。活着的 Nomi 经 invokeIfOpen 读（不拉起）；关着时就是空的。 */
  readSkills: () => Promise<readonly SkillSummaryFrame[]>
}>

/** 在一个 SDK Server 上装四个列表处理器（resources/read 每个方法只能有一个处理器，由调用方装，先问 readStaticResource）。 */
export function installPassiveDiscovery(server: Server, deps: PassiveDiscoveryDeps): void {
  server.setRequestHandler('tools/list', () => ({ tools: projectToolsList(deps.locale()) as ListToolsResult['tools'] }))
  server.setRequestHandler('resources/list', async () => {
    const locale = deps.locale()
    const panels = MCP_APP_STATIC_RESOURCES.map(({ uri, mimeType, localized }) => {
      const { name, description } = localized[locale]
      return { uri, name, description, mimeType }
    })
    const listed = [...panels, ...buildSkillResources(await deps.readSkills())] as unknown as Resource[]
    return { resources: listed }
  })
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
  // name 用 directoryName（斜杠命令友好）；版本 / hash 一并返回，get 时显式传入就严格校验，避免列表与正文漂移。
  server.setRequestHandler('prompts/list', async () => ({ prompts: buildSkillPrompts(await deps.readSkills()) as unknown as Prompt[] }))
}

/**
 * Nomi 关着时在本地答一帧被动请求：每帧新起一个 SDK Server（同一份握手选项、同一组处理器），经内存传输问一次就丢，
 * 不留任何按连接的状态（与 SDK v2 legacyStatelessFallback「每个请求一个新实例」同法）。initialize 由 SDK 自己协商版本。
 */
export async function answerPassiveRequest(request: JSONRPCRequest, locale: ResultLocale): Promise<JSONRPCMessage> {
  const server = new Server(SERVER_INFO, catalogServerOptions(locale))
  installPassiveDiscovery(server, { locale: () => locale, readSkills: async () => [] })
  server.setRequestHandler('resources/read', (read) => {
    const fixed = readStaticResource(read.params.uri, locale)
    if (!fixed) throw new ResourceNotFoundError(read.params.uri)
    return fixed
  })
  const [client, serverSide] = InMemoryTransport.createLinkedPair()
  const reply = new Promise<JSONRPCMessage>((resolve) => {
    client.onmessage = (message) => {
      if (('result' in message || 'error' in message) && message.id === request.id) resolve(message)
    }
  })
  await server.connect(serverSide)
  await client.start()
  try {
    await client.send(request)
    return await reply
  } finally {
    await server.close()
  }
}
