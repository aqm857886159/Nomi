#!/usr/bin/env node
// 模拟 Cloudflare Workers Builds 无标签浅克隆部署重建门岗：
// 从当前检出 git clone --depth 1 --no-tags 到隔离临时目录，软链接复用当前 node_modules，
// 在显式构造的 Cloudflare 构建环境（见 buildCloudflareBuildEnv）下跑 WORKERS_CI=1 pnpm run build:site：
//   1. 构建与活演示 / Workers 25 MiB 单文件上限检查全部通过；
//   2. 已跟踪源码与字节表零漂移、无逃逸 .gitignore 的未跟踪文件；
//   3. 关键部署产物齐全且站内链接与双语 hreflang / sitemap 门岗通过；
//   4. 仅 CI 或 --verify-rebuild 在同平台复验教程、页面和 sitemap，生成产物逐字一致（pagefind-entry.json 按 JSON 深比较）。
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

import { cleanupTestTemp, makeTempDir } from '../_test-temp.mjs'
import { gitNameStatus } from '../lib/gitPaths.mjs'
import { retryTransientSync } from '../lib/transientRetry.mjs'
import { QR_STATE_ENV } from '../marketing/community-qr.mjs'
import { DOCS_ASSET_DIRS } from '../marketing/docs-site.mjs'
import { shouldRunSiteDeployRebuild } from '../validation-policy.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const PAGEFIND_ENTRY_PATH = 'marketing/pagefind/pagefind-entry.json'

export const REQUIRED_BUILT_FILES = Object.freeze([
  'marketing/index.html',
  'marketing/en/index.html',
  'marketing/ja/index.html',
  'marketing/404.html',
  'marketing/docs.html',
  'marketing/en/docs.html',
  'marketing/sitemap.xml',
  'marketing/robots.txt',
  'marketing/llms.txt',
  'marketing/llms-full.txt',
  'marketing/data/docs-pages.json',
  'marketing/data/page-dates.json',
  'marketing/assets/community/current.json',
  'marketing/assets/demo/site-demo.html',
  PAGEFIND_ENTRY_PATH,
])

const GENERATED_SNAPSHOT_EXTENSIONS = new Set(['.html', '.xml', '.txt', '.vtt'])
const GENERATED_SNAPSHOT_EXACT = new Set([
  'marketing/data/docs-pages.json',
  'marketing/data/page-dates.json',
  'marketing/assets/community/current.json',
  PAGEFIND_ENTRY_PATH,
])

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
  // 这是检查不是部署：群码过期态沿用固定非墙上时间状态（真部署仍按当下时间构建）。
  return { ...env, ...CLOUDFLARE_DEFAULT_BUILD_ENV, [QR_STATE_ENV]: 'committed' }
}

// 生成的 Pagefind 入口已移出 Git。仅比较两次构建时允许 JSON 键重排。
export function evaluateShallowMarketingStatus({ statusLines = [] } = {}) {
  const unexpected = statusLines.map((line) => line.replace(/\r$/, '')).filter((line) => line.trim())
  return { ok: unexpected.length === 0, unexpected }
}

// build:site 已用 build-marketing-site.mjs --check 再渲染页面、逐份对照落盘内容。
export const REBUILD_SCRIPTS = Object.freeze(['scripts/build-marketing-docs.mjs', 'scripts/build-marketing-sitemap.mjs'])

export function shouldVerifyRebuild(env, argv) {
  return env.GITHUB_ACTIONS === 'true' || env.WORKERS_CI === '1' || argv.includes('--verify-rebuild')
}

/** 采集一次构建后所有生成产物的指纹，供两次构建确定性比对。 */
export function snapshotGeneratedMarketing(repoDir) {
  const marketingDir = path.join(repoDir, 'marketing')
  const snapshot = new Map()
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      const rel = path.relative(repoDir, full).split(path.sep).join('/')
      if (entry.isDirectory()) {
        if (rel === 'marketing/assets/demo' || rel === 'marketing/content' || rel === 'marketing/docs-media') continue
        walk(full)
        continue
      }
      const ext = path.extname(entry.name).toLowerCase()
      const isWatchVtt = ext === '.vtt' && rel.startsWith('marketing/assets/video/watch/')
      const isGenerated = GENERATED_SNAPSHOT_EXACT.has(rel)
        || DOCS_ASSET_DIRS.some((dir) => rel.startsWith(`marketing/${dir}/`))
        || (GENERATED_SNAPSHOT_EXTENSIONS.has(ext) && (ext !== '.vtt' || isWatchVtt) && !rel.startsWith('marketing/assets/'))
        || isWatchVtt
      if (!isGenerated) continue
      const content = fs.readFileSync(full)
      if (rel === PAGEFIND_ENTRY_PATH) {
        snapshot.set(rel, { kind: 'json', raw: content.toString('utf8') })
      } else {
        snapshot.set(rel, { kind: 'sha256', digest: createHash('sha256').update(content).digest('hex') })
      }
    }
  }
  walk(marketingDir)
  return snapshot
}

/** 比对同浅克隆下连续两次构建的生成产物快照：任何增删或内容漂移均判红。 */
export function compareBuildSnapshots(first, second) {
  const diffs = []
  const allKeys = [...new Set([...first.keys(), ...second.keys()])].sort()
  for (const rel of allKeys) {
    const a = first.get(rel)
    const b = second.get(rel)
    if (!a) { diffs.push(`+ ${rel} (only in second build)`); continue }
    if (!b) { diffs.push(`- ${rel} (missing in second build)`); continue }
    if (a.kind === 'json' && b.kind === 'json') {
      try {
        if (!isDeepStrictEqual(JSON.parse(a.raw), JSON.parse(b.raw))) diffs.push(`M ${rel} (JSON mismatch)`)
      } catch {
        diffs.push(`M ${rel} (invalid JSON)`)
      }
    } else if (a.digest !== b.digest) {
      diffs.push(`M ${rel} (non-deterministic content)`)
    }
  }
  return { ok: diffs.length === 0, diffs }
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
    if (xy[0] === 'D' || xy[1] === 'D' || !fs.existsSync(srcFile)) {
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

// Wrangler 上传的是当前目录的成品，临时克隆里重建成功不能证明这次上传的页面齐全。
function checkBuiltFiles(root, error) {
  const missing = REQUIRED_BUILT_FILES.filter((rel) => {
    const file = fs.lstatSync(path.join(root, rel), { throwIfNoEntry: false })
    return !file?.isFile() || file.size === 0
  })
  if (!missing.length) return true
  error(`✖ 官网部署产物缺失或为空，请先运行 pnpm run build:site：\n${missing.join('\n')}`)
  return false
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
    // 旧版项目夹具在 Windows 临时路径下超过 260 字符。只给临时仓库开长路径，首次检出前就要生效。
    const cloneConfig = process.platform === 'win32' ? ['--config', 'core.longpaths=true'] : []
    retryTransientSync(() => execFileSync('git', ['clone', ...cloneConfig, '--quiet', '--depth', '1', '--no-tags', pathToFileURL(repoRoot).href, cloneDir], {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    }))
    overlayUncommittedWorkingTree(repoRoot, cloneDir)

    const tags = execFileSync('git', ['tag', '--list'], { cwd: cloneDir, encoding: 'utf8' }).trim()
    if (tags !== '') {
      error(`✖ 浅克隆夹具意外携带了 git 标签：\n${tags}`)
      return 1
    }

    const linkType = process.platform === 'win32' ? 'junction' : 'dir'
    fs.symlinkSync(nodeModules, path.join(cloneDir, 'node_modules'), linkType)

    const cfEnv = buildCloudflareBuildEnv()
    const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
    const build = spawnSync(pnpm, ['run', 'build:site'], {
      cwd: cloneDir,
      env: cfEnv,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    })
    if ((build.status ?? 1) !== 0) {
      error(`✖ 无标签浅克隆模拟部署构建失败（退出码 ${build.status ?? 1}）`)
      return build.status ?? 1
    }

    // 1. 已跟踪源码/数据/字节表不得漂移，且无逃逸 .gitignore 的生成文件
    const rawStatus = execFileSync(
      'git',
      ['-c', 'core.quotePath=false', 'status', '--porcelain=v1', '--untracked-files=all', '--', 'marketing/', 'worker/'],
      { cwd: cloneDir, encoding: 'utf8' },
    )
    const statusLines = rawStatus.split('\n').filter((line) => line.trim().length > 0)
    const verdict = evaluateShallowMarketingStatus({ statusLines })
    if (!verdict.ok) {
      error(`✖ 无标签浅克隆下 WORKERS_CI=1 pnpm run build:site 改动了已跟踪文件或产出了未忽略文件（${verdict.unexpected.length} 处）：`)
      for (const line of verdict.unexpected) error(`  ${line}`)
      return 1
    }

    // 2. 必备部署产物齐全
    if (!checkBuiltFiles(cloneDir, error)) return 1

    // 3. 在浅克隆构建产物上验证站内零死链与双语 hreflang / sitemap 一致
    for (const script of ['scripts/check-site-links.mjs', 'scripts/check-site-locales.mjs']) {
      const check = spawnSync(process.execPath, [script, '--root', cloneDir], {
        cwd: cloneDir,
        env: cfEnv,
        stdio: 'inherit',
      })
      if ((check.status ?? 1) !== 0) {
        error(`✖ 无标签浅克隆构建产物未通过 ${script}`)
        return check.status ?? 1
      }
    }

    // 判断调用者环境，不能读取上面为子进程模拟的 WORKERS_CI。普通本地推送只验证一次发布包。
    if (!shouldVerifyRebuild(process.env, process.argv)) {
      log('✅ 模拟无标签浅克隆部署通过：发布包齐全、零死链、已跟踪文件零漂移、Workers 单文件上限通过')
      return 0
    }

    // 4. 同平台重新生成教程及其 JS、CSS 和搜索索引，再与首次发布包比较。
    const firstSnapshot = snapshotGeneratedMarketing(cloneDir)
    for (const script of REBUILD_SCRIPTS) {
      const rebuild = spawnSync(process.execPath, [script], {
        cwd: cloneDir,
        env: cfEnv,
        stdio: 'inherit',
      })
      if ((rebuild.status ?? 1) !== 0) {
        error(`✖ 无标签浅克隆二次复建失败：${script}`)
        return rebuild.status ?? 1
      }
    }
    const secondSnapshot = snapshotGeneratedMarketing(cloneDir)
    const determinism = compareBuildSnapshots(firstSnapshot, secondSnapshot)
    if (!determinism.ok) {
      error(`✖ 无标签浅克隆二次复建产物不一致（${determinism.diffs.length} 处）：`)
      for (const diff of determinism.diffs.slice(0, 20)) error(`  ${diff}`)
      return 1
    }

    log(`✅ 模拟无标签浅克隆部署重建通过：${firstSnapshot.size} 份生成产物确定性一致、零死链、已跟踪文件零漂移、Workers 单文件上限通过`)
    return 0
  } finally {
    cleanupTestTemp(tempParent)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ifNeeded = process.argv.includes('--if-needed')
  if (process.env.WORKERS_CI === '1') {
    // Cloudflare 每次合进主线都会自动发布；wrangler 发布前必跑这里，失败就不发。官网换不换由人决定，不由合并决定。
    console.error('✖ 官网只从 pnpm run site:go 上线，云端自动构建不发布')
    process.exitCode = 1
  } else if (process.argv.includes('--wrangler')) {
    // https://developers.cloudflare.com/workers/wrangler/custom-builds/#wrangler_command-environment-variable
    const command = process.env.WRANGLER_COMMAND
    if (command !== 'dev' && command !== 'types' && !checkBuiltFiles(process.cwd(), console.error)) process.exitCode = 1
  } else if (ifNeeded && !shouldRunInCurrentCiContext()) {
    console.log('⏭ 未命中官网构建触发范围（validation-policy），跳过无标签浅克隆部署重建')
    process.exitCode = 0
  } else {
    process.exitCode = verifyShallowSiteBuild()
  }
}
