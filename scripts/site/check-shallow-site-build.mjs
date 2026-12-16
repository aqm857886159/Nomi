#!/usr/bin/env node
// 模拟 Cloudflare Workers Builds 无标签浅克隆部署重建门岗：
// 从当前检出 git clone --depth 1 --no-tags 到隔离临时目录，软链接复用当前 node_modules，
// 在显式构造的 Cloudflare 构建环境（见 buildCloudflareBuildEnv）下跑 pnpm run build:site，要求 marketing/ 零差异（唯一例外 pagefind-entry.json 按 JSON 深比较）。
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

import { cleanupTestTemp, makeTempDir } from '../_test-temp.mjs'
import { gitNameStatus } from '../lib/gitPaths.mjs'
import { retryTransientSync } from '../lib/transientRetry.mjs'
import { QR_STATE_ENV } from '../marketing/community-qr.mjs'
import { shouldRunSiteDeployRebuild } from '../validation-policy.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const PAGEFIND_ENTRY_PATH = 'marketing/pagefind/pagefind-entry.json'

// 构建子进程的环境是显式构造的白名单，不继承父进程环境：Cloudflare Workers Builds 的构建环境里
// 没有 GitHub Actions 的变量（ROOT_CAUSE_BASE_REF、GITHUB_*、VOCAB_BASE_REF 等），门岗必须看到同一份。
// 工具链必需变量：只放跑 pnpm / node / git 所需的最少几个。
export const BUILD_TOOLCHAIN_ENV_KEYS = Object.freeze([
  'PATH', 'HOME', 'USER', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'LC_CTYPE',
  'PNPM_HOME', 'COREPACK_HOME',
  'SystemRoot', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PATHEXT', 'ComSpec',
])
// Cloudflare 官方文档列出的默认构建变量（CI、WORKERS_CI、WORKERS_CI_BUILD_UUID、WORKERS_CI_COMMIT_SHA、WORKERS_CI_BRANCH）：
// https://developers.cloudflare.com/changelog/post/2025-06-10-default-env-vars/
// 后三个取固定假值，构建不应依赖其具体内容。
export const CLOUDFLARE_DEFAULT_BUILD_ENV = Object.freeze({
  CI: 'true',
  WORKERS_CI: '1',
  WORKERS_CI_BUILD_UUID: '00000000-0000-0000-0000-000000000000',
  WORKERS_CI_COMMIT_SHA: '0000000000000000000000000000000000000000',
  WORKERS_CI_BRANCH: 'main',
})

export function buildCloudflareBuildEnv(parentEnv = process.env) {
  const env = {}
  for (const key of BUILD_TOOLCHAIN_ENV_KEYS) {
    if (parentEnv[key] !== undefined) env[key] = parentEnv[key]
  }
  // 这是检查不是部署：群码过期态沿用已提交首页，不读墙上时间（真部署仍按当下时间构建）。
  return { ...env, ...CLOUDFLARE_DEFAULT_BUILD_ENV, [QR_STATE_ENV]: 'committed' }
}

export function evaluateShallowMarketingStatus({
  statusLines,
  committedPagefindEntry = null,
  currentPagefindEntry = null,
} = {}) {
  const unexpected = []
  for (const rawLine of statusLines ?? []) {
    const line = String(rawLine).replace(/\r$/, '')
    if (!line.trim()) continue
    const xy = line.slice(0, 2)
    const filePath = line.slice(3).trim()
    if (filePath === PAGEFIND_ENTRY_PATH && !xy.includes('D') && xy !== '??') {
      try {
        const left = JSON.parse(String(committedPagefindEntry))
        const right = JSON.parse(String(currentPagefindEntry))
        if (isDeepStrictEqual(left, right)) continue
      } catch {
        // 解析失败按差异处理
      }
      unexpected.push(`${line} (JSON mismatch)`)
      continue
    }
    unexpected.push(line)
  }
  return { ok: unexpected.length === 0, unexpected }
}

function overlayUncommittedWorkingTree(sourceRepo, cloneDir) {
  const dirtyRaw = execFileSync('git', ['-c', 'core.quotePath=false', 'status', '--porcelain=v1', '-z', '--untracked-files=all'], {
    cwd: sourceRepo,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  const tokens = dirtyRaw.split('\0').filter(Boolean)
  if (tokens.length === 0) return false

  let changedAny = false
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    const xy = token.slice(0, 2)
    const relPath = token.slice(3)
    if (xy.startsWith('R') || xy.startsWith('C')) {
      const oldPath = tokens[index + 1]
      index += 1
      if (oldPath && !oldPath.startsWith('node_modules/')) {
        fs.rmSync(path.join(cloneDir, oldPath), { recursive: true, force: true })
        changedAny = true
      }
    }
    if (!relPath || relPath === 'node_modules' || relPath.startsWith('node_modules/') || relPath.startsWith('marketing-docs/node_modules/')) {
      continue
    }
    const srcFile = path.join(sourceRepo, relPath)
    const dstFile = path.join(cloneDir, relPath)
    if (!fs.existsSync(srcFile)) {
      fs.rmSync(dstFile, { recursive: true, force: true })
      changedAny = true
    } else {
      fs.mkdirSync(path.dirname(dstFile), { recursive: true })
      fs.cpSync(srcFile, dstFile, { recursive: true, force: true })
      changedAny = true
    }
  }
  if (!changedAny) return false

  execFileSync('git', ['add', '-A'], { cwd: cloneDir, stdio: 'ignore' })
  const staged = execFileSync('git', ['-c', 'core.quotePath=false', 'status', '--porcelain=v1'], { cwd: cloneDir, encoding: 'utf8' }).trim()
  if (!staged) return false
  execFileSync(
    'git',
    ['-c', 'user.name=shallow-site-check', '-c', 'user.email=shallow-site-check@local', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'overlay working tree'],
    { cwd: cloneDir, stdio: 'ignore' },
  )
  return true
}

export function shouldRunInCurrentCiContext({ repoRoot = REPO_ROOT, env = process.env } = {}) {
  const base = env.ROOT_CAUSE_BASE_REF?.trim()
  const eventName = env.GITHUB_EVENT_NAME || 'pull_request'
  const requestedMode = env.NOMI_VALIDATION_MODE || ''
  if (!base || /^0+$/.test(base)) return true
  try {
    const entries = gitNameStatus(['diff', '--name-status', '--find-renames', base, 'HEAD', '--'], { cwd: repoRoot })
    return shouldRunSiteDeployRebuild(entries, { eventName, requestedMode })
  } catch {
    return true
  }
}

export function verifyShallowSiteBuild({ repoRoot = REPO_ROOT, log = console.log, error = console.error } = {}) {
  const nodeModules = path.join(repoRoot, 'node_modules')
  if (!fs.existsSync(nodeModules)) {
    error(`✖ 找不到 ${nodeModules}，无法软链接复用依赖`)
    return 1
  }
  const tempParent = makeTempDir('shallow-site-deploy-')
  const cloneDir = path.join(tempParent, 'clone')
  try {
    retryTransientSync(() => execFileSync('git', ['clone', '--quiet', '--depth', '1', '--no-tags', pathToFileURL(repoRoot).href, cloneDir], {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    }))
    overlayUncommittedWorkingTree(repoRoot, cloneDir)

    const tags = execFileSync('git', ['tag', '--list'], { cwd: cloneDir, encoding: 'utf8' }).trim()
    if (tags !== '') {
      error(`✖ 浅克隆夹具意外携带了 git 标签：\n${tags}`)
      return 1
    }

    fs.symlinkSync(nodeModules, path.join(cloneDir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')

    const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
    const build = spawnSync(pnpm, ['run', 'build:site'], {
      cwd: cloneDir,
      env: buildCloudflareBuildEnv(),
      stdio: 'inherit',
      shell: process.platform === 'win32',
    })
    if ((build.status ?? 1) !== 0) {
      error(`✖ 无标签浅克隆模拟部署构建失败（退出码 ${build.status ?? 1}）`)
      return build.status ?? 1
    }

    const rawStatus = execFileSync(
      'git',
      ['-c', 'core.quotePath=false', 'status', '--porcelain=v1', '--untracked-files=all', '--', 'marketing/'],
      { cwd: cloneDir, encoding: 'utf8' },
    )
    const statusLines = rawStatus.split('\n').filter((line) => line.trim().length > 0)
    const touchesPagefindEntry = statusLines.some((line) => line.slice(3).trim() === PAGEFIND_ENTRY_PATH)
    const committedPagefindEntry = touchesPagefindEntry
      ? execFileSync('git', ['show', `HEAD:${PAGEFIND_ENTRY_PATH}`], { cwd: cloneDir, encoding: 'utf8' })
      : null
    const currentPagefindEntry = touchesPagefindEntry && fs.existsSync(path.join(cloneDir, PAGEFIND_ENTRY_PATH))
      ? fs.readFileSync(path.join(cloneDir, PAGEFIND_ENTRY_PATH), 'utf8')
      : null

    const verdict = evaluateShallowMarketingStatus({
      statusLines,
      committedPagefindEntry,
      currentPagefindEntry,
    })
    if (!verdict.ok) {
      error(`✖ 无标签浅克隆下 WORKERS_CI=1 pnpm run build:site 产出的 marketing/ 与已提交内容不一致（${verdict.unexpected.length} 处）：`)
      for (const line of verdict.unexpected) error(`  ${line}`)
      return 1
    }
    log('✅ 模拟无标签浅克隆部署重建通过：marketing/ 与仓库已提交内容一致')
    return 0
  } finally {
    cleanupTestTemp(tempParent)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ifNeeded = process.argv.includes('--if-needed')
  if (ifNeeded && !shouldRunInCurrentCiContext()) {
    console.log('⏭ 未命中官网构建触发范围（validation-policy），跳过无标签浅克隆部署重建')
    process.exitCode = 0
  } else {
    process.exitCode = verifyShallowSiteBuild()
  }
}
