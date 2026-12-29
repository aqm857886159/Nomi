import type {
  ContentDeepLinkKind,
  ContentDeepLinkTarget,
  ProductionDeepLinkTarget,
  ProjectDeepLinkTarget,
} from '../shared/contracts/deepLink'
import type { ProductionRunRepository } from './productionRunRepository'

const MAX_DEEP_LINK_LENGTH = 2048
const CONTENT_SLUG_MAX_LENGTH = 64
const CONTENT_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function hasControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

function isContentDeepLinkKind(host: string): host is ContentDeepLinkKind {
  return host === 'skill' || host === 'prompt' || host === 'case'
}

function identifier(value: string, label: string): string {
  const normalized = String(value || '').trim()
  if (!/^[A-Za-z0-9._-]{1,160}$/.test(normalized) || normalized === '.' || normalized === '..') throw new Error(`Invalid ${label} id in production link`)
  return normalized
}

export function buildProductionDeepLink(projectId: string, runId: string, artifactId?: string): string {
  const project = identifier(projectId, 'project')
  const run = identifier(runId, 'run')
  const artifact = artifactId === undefined ? undefined : identifier(artifactId, 'artifact')
  const base = `nomi://project/${encodeURIComponent(project)}/run/${encodeURIComponent(run)}`
  return artifact ? `${base}?artifact=${encodeURIComponent(artifact)}` : base
}

function resolveContentDeepLink(rawUrl: string, kind: ContentDeepLinkKind): ContentDeepLinkTarget {
  const prefix = `nomi://${kind}/`
  const slug = rawUrl.slice(prefix.length)
  if (!rawUrl.startsWith(prefix) || slug.length === 0 || slug.length > CONTENT_SLUG_MAX_LENGTH || !CONTENT_SLUG.test(slug)) {
    throw new Error('Invalid production deep link slug')
  }
  return { kind, slug }
}

function resolveProjectDeepLink(rawUrl: string, url: URL, repository: Pick<ProductionRunRepository, 'read'>): ProjectDeepLinkTarget {
  if (!rawUrl.startsWith('nomi://project/')) throw new Error('Unsupported production deep link')
  // 路径穿越防护（**必须在归一化之后的形状判断之前**）：`new URL()` 会把 `/run/..` 折叠成 `/`，
  // 于是「run 级带 .. 的恶意链接」会被折成看起来合法的工程级路径、被下面的宽松分支放行。
  // 故对**原始串**去掉 query/fragment 后查一次穿越段（含百分号编码的 %2e）——既有安全用例
  // 「rejects …/run/%2e%2e」及带 `?` 尾缀的变体都在这里被拦住。
  const rawPath = rawUrl.slice('nomi://project/'.length).split(/[?#]/, 1)[0]
  if (
    !rawPath ||
    rawPath.startsWith('/') ||
    rawPath.endsWith('/') ||
    rawPath.includes('//') ||
    rawPath.includes('\\') ||
    /(^|\/)(\.|%2e){1,2}(\/|$)/i.test(rawPath)
  ) {
    throw new Error('Invalid production deep link path')
  }
  const parts = url.pathname.split('/').filter(Boolean)
  // 形状一：工程级 nomi://project/{p}——生成结果给用户的默认链接。此前不被接受（抛 Invalid path
  // → 被上层 catch 成一行 warn）→ **用户点了没任何反应**。现在如实解析出工程目标。
  if (parts.length === 1) {
    let projectId: string
    try { projectId = identifier(decodeURIComponent(parts[0]), 'project') } catch { throw new Error('Invalid production deep link path') }
    if (url.search || [...url.searchParams.keys()].length || rawUrl.includes('?')) throw new Error('Invalid production deep link query')
    return { projectId }
  }
  if (parts.length !== 3 || (parts[1] !== 'run' && parts[1] !== 'node')) throw new Error('Invalid production deep link path')
  // 形状二：节点级 nomi://project/{p}/node/{n}——「指着看」直达那一镜（W3③）。
  // 不查 repository：节点住画布快照、不在 production run 仓库里；存在性由渲染层导航时兜（找不到就停在工程）。
  if (parts[1] === 'node') {
    let projectId: string
    let nodeId: string
    try { projectId = identifier(decodeURIComponent(parts[0]), 'project'); nodeId = identifier(decodeURIComponent(parts[2]), 'node') } catch { throw new Error('Invalid production deep link path') }
    if (url.search || [...url.searchParams.keys()].length || rawUrl.includes('?')) throw new Error('Invalid production deep link query')
    return { projectId, nodeId }
  }
  // 形状三：Run 级（既有行为，逐字节不变——含 run/artifact 的存在性校验）。
  let projectId: string
  let runId: string
  try { projectId = identifier(decodeURIComponent(parts[0]), 'project'); runId = identifier(decodeURIComponent(parts[2]), 'run') } catch { throw new Error('Invalid production deep link path') }
  const keys = [...url.searchParams.keys()]
  if (
    keys.some((key) => key !== 'artifact') ||
    keys.filter((key) => key === 'artifact').length > 1 ||
    (rawUrl.includes('?') && !url.searchParams.has('artifact'))
  ) {
    throw new Error('Invalid production deep link query')
  }
  const artifactId = url.searchParams.has('artifact') ? identifier(url.searchParams.get('artifact') || '', 'artifact') : undefined
  const run = repository.read(projectId, runId)
  if (!run) throw new Error(`Production run not found: ${runId}`)
  if (run.projectId !== projectId) throw new Error('Production run project mismatch')
  if (artifactId && !run.artifacts.some((artifact) => artifact.artifactId === artifactId)) throw new Error(`Production artifact not found: ${artifactId}`)
  return { projectId, runId, ...(artifactId ? { artifactId } : {}) }
}

export function resolveProductionDeepLink(rawUrl: string, repository: Pick<ProductionRunRepository, 'read'>): ProductionDeepLinkTarget {
  if (
    typeof rawUrl !== 'string' ||
    rawUrl.length === 0 ||
    rawUrl.length > MAX_DEEP_LINK_LENGTH ||
    rawUrl !== rawUrl.trim() ||
    hasControlChars(rawUrl)
  ) {
    throw new Error('Invalid production deep link')
  }
  let url: URL
  try { url = new URL(rawUrl) } catch { throw new Error('Invalid production deep link') }
  if (url.protocol !== 'nomi:' || url.port || url.username || url.password || url.hash || rawUrl.includes('#')) {
    throw new Error('Unsupported production deep link')
  }
  if (isContentDeepLinkKind(url.hostname)) {
    return resolveContentDeepLink(rawUrl, url.hostname)
  }
  if (url.hostname === 'project') {
    return resolveProjectDeepLink(rawUrl, url, repository)
  }
  throw new Error('Unsupported production deep link')
}
