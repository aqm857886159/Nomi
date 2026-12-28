// release-please 工作流在 skip-github-release: true 模式下不会给已合入的版本 PR 换标，
// 导致下一轮 manifest.createPullRequests() 看到 autorelease: pending 就中止（"There are untagged, merged release PRs outstanding"）。
// 这里不扩 desktop-release.yml 的权限：在 release-please 每次跑之前，检查已合入且仍挂着 pending 标签的版本 PR，
// 仅当 desktop-release.yml 已把对应 vX.Y.Z 不可变标签真正推到远端后，才把标签从 pending 翻成 tagged。
import { fileURLToPath } from 'node:url'
import { execGhReadSync, execGhWriteSync } from '../lib/transientRetry.mjs'

export const PENDING_LABEL = 'autorelease: pending'
export const TAGGED_LABEL = 'autorelease: tagged'
const SEMVER_RE = /^\d+\.\d+\.\d+$/
const TITLE_VERSION_RE = /\b(\d+\.\d+\.\d+)\b/

function isNotFound(error) {
  const detail = `${error?.stderr ?? ''}\n${error?.message ?? ''}`
  return /\b404\b|Not Found/i.test(detail)
}

export function extractVersionFromManifestContent(base64Content) {
  if (typeof base64Content !== 'string' || !base64Content.trim()) return null
  try {
    const parsed = JSON.parse(Buffer.from(base64Content, 'base64').toString('utf8'))
    const version = typeof parsed?.['.'] === 'string' ? parsed['.'].trim() : ''
    return SEMVER_RE.test(version) ? version : null
  } catch {
    return null
  }
}

export function extractVersionFromTitle(title) {
  const match = TITLE_VERSION_RE.exec(String(title ?? ''))
  return match ? match[1] : null
}

function defaultGhRead(route) {
  return JSON.parse(execGhReadSync(['api', route], { timeout: 30_000, maxBuffer: 16 * 1024 * 1024 }))
}

function defaultGhWrite(route, method, body) {
  const args = ['api', '--method', method, route]
  if (body !== undefined) args.push('--input', '-')
  execGhWriteSync(args, {
    input: body === undefined ? undefined : JSON.stringify(body),
    stdio: [body === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    timeout: 30_000,
  })
}

export function syncTaggedReleasePullRequests({
  repo,
  targetBranch = 'main',
  ghRead = defaultGhRead,
  ghWrite = defaultGhWrite,
  log = console.log,
}) {
  if (!repo) throw new Error('GH_REPO / GITHUB_REPOSITORY is required')
  const encodedPending = encodeURIComponent(PENDING_LABEL)
  const closedIssues = ghRead(`repos/${repo}/issues?state=closed&labels=${encodedPending}&per_page=100`)
  const candidates = (Array.isArray(closedIssues) ? closedIssues : []).filter((item) => item && item.pull_request)
  const transitioned = []
  const waiting = []

  for (const issue of candidates) {
    const pull = ghRead(`repos/${repo}/pulls/${issue.number}`)
    if (!pull?.merged || pull?.base?.ref !== targetBranch) continue

    let version = null
    if (pull.merge_commit_sha) {
      try {
        const manifestFile = ghRead(
          `repos/${repo}/contents/.release-please-manifest.json?ref=${encodeURIComponent(pull.merge_commit_sha)}`,
        )
        version = extractVersionFromManifestContent(manifestFile?.content)
      } catch (error) {
        if (!isNotFound(error)) throw error
      }
    }
    version ??= extractVersionFromTitle(pull.title)
    if (!version) {
      waiting.push({ number: pull.number, reason: 'unparseable-version' })
      continue
    }

    const tag = `v${version}`
    let tagExists = false
    try {
      ghRead(`repos/${repo}/git/ref/tags/${encodeURIComponent(tag)}`)
      tagExists = true
    } catch (error) {
      if (!isNotFound(error)) throw error
    }

    if (!tagExists) {
      waiting.push({ number: pull.number, version, tag, reason: 'awaiting-desktop-release-tag' })
      log(`PR #${pull.number} (${tag}) merged but tag not yet created by desktop-release.yml; keeping "${PENDING_LABEL}".`)
      continue
    }

    try {
      ghWrite(`repos/${repo}/issues/${pull.number}/labels/${encodedPending}`, 'DELETE')
    } catch (error) {
      if (!isNotFound(error)) throw error
    }
    ghWrite(`repos/${repo}/issues/${pull.number}/labels`, 'POST', { labels: [TAGGED_LABEL] })
    transitioned.push({ number: pull.number, version, tag })
    log(`PR #${pull.number} (${tag}) already tagged; transitioned "${PENDING_LABEL}" -> "${TAGGED_LABEL}".`)
  }

  return { transitioned, waiting }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const repo = process.env.GH_REPO || process.env.GITHUB_REPOSITORY
  syncTaggedReleasePullRequests({ repo })
}
