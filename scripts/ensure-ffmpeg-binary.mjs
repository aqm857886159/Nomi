import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { unzipSync } from 'fflate'
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import { writeFileAtomicSync } from './lib/atomicFile.mjs'
import { retryTransient } from './lib/transientRetry.mjs'
import { normalizeArch, normalizePlatform } from './packaging/native-binaries.cjs'

export const SHOT_CUT_DETECT_THRESHOLD = 0.1

export function buildDetectFilter(threshold) {
  return `select='gt(scene,${threshold})',metadata=print:file=-`
}

export function parseShotCutOutput(stdout) {
  const cuts = []
  const re = /pts:(\d+)\s+pts_time:([\d.]+)[\s\S]*?lavfi\.scene_score=([\d.]+)/g
  let match = re.exec(stdout)
  while (match) {
    const pts = Number.parseInt(match[1] ?? '', 10)
    const seconds = Number.parseFloat(match[2] ?? '')
    const score = Number.parseFloat(match[3] ?? '')
    if (Number.isFinite(pts) && Number.isFinite(seconds) && Number.isFinite(score)) cuts.push({ seconds, score, pts })
    match = re.exec(stdout)
  }
  return cuts
}

export const FFMPEG_STATIC_VERSION = '6.1.1'
export const FFMPEG_STATIC_RELEASE_TAG = 'b6.1.1'
const baseUrl = `https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_STATIC_RELEASE_TAG}`

// Pin the release assets independently of the npm package and its environment overrides.
export const FFMPEG_STATIC_BINARIES = Object.freeze({
  'darwin-arm64': Object.freeze({
    asset: 'ffmpeg-darwin-arm64-6.1.1',
    url: 'https://ffmpeg.martin-riedl.de/download/macos/arm64/1708546399_6.1.1/ffmpeg.zip',
    archiveFormat: 'zip',
    archiveAsset: 'ffmpeg-darwin-arm64-6.1.1.zip',
    archiveSha256: 'b2511beca5ee12d537b45201ade0a64f61e8c670725955bed81a8f600fa886a1',
    zipEntry: 'ffmpeg',
    expectedVersion: FFMPEG_STATIC_VERSION,
    license: 'GPL-2.0-or-later',
    exeName: 'ffmpeg',
    bytes: 59209024,
    sha256: '275e0e8c62e3a2f7a75ddd11930ee515913a2bf4082fe18f3fb572dbb5e37d4b',
  }),
  'darwin-x64': Object.freeze({
    asset: 'ffmpeg-darwin-x64',
    archiveFormat: 'gz',
    archiveAsset: 'ffmpeg-darwin-x64.gz',
    archiveSha256: '929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106',
    expectedVersion: FFMPEG_STATIC_VERSION,
    license: 'GPL-3.0-or-later',
    exeName: 'ffmpeg',
    bytes: 78862176,
    sha256: 'ebdddc936f61e14049a2d4b549a412b8a40deeff6540e58a9f2a2da9e6b18894',
    licenseAsset: 'darwin-x64.LICENSE',
    licenseSha256: '2e1d16c72fd74e12063776371da757322f8b77589386532f4fd8634bde7de1af',
    readmeAsset: 'darwin-x64.README',
    readmeSha256: 'e88a0325f8e5b75210355e37341824f074d3cd82def2125be54c914b62848a36',
  }),
  'linux-x64': Object.freeze({
    asset: 'ffmpeg-linux-x64',
    archiveFormat: 'gz',
    archiveAsset: 'ffmpeg-linux-x64.gz',
    archiveSha256: 'bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa',
    expectedVersion: '7.0.2',
    license: 'GPL-3.0-or-later',
    exeName: 'ffmpeg',
    bytes: 79826272,
    sha256: 'e7e7fb30477f717e6f55f9180a70386c62677ef8a4d4d1a5d948f4098aa3eb99',
    licenseAsset: 'linux-x64.LICENSE',
    licenseSha256: '8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903',
    readmeAsset: 'linux-x64.README',
    readmeSha256: '72f4b1b06d419d22ace6e7cc75f06826f90737345aa0b1736158929f4aacc537',
  }),
  'linux-arm64': Object.freeze({
    asset: 'ffmpeg-linux-arm64',
    archiveFormat: 'gz',
    archiveAsset: 'ffmpeg-linux-arm64.gz',
    archiveSha256: '754a678672298bc68156adff58aa7385a592c2b30b1d0ae8750c45c915c4bac0',
    expectedVersion: '7.0.2',
    license: 'GPL-3.0-or-later',
    exeName: 'ffmpeg',
    bytes: 51134160,
    sha256: '6bb182d0d75d23028db82e9e4f723ca69b853d055698486e6984ddb2c06fb8ce',
  }),
  'win32-x64': Object.freeze({
    asset: 'ffmpeg-win32-x64',
    archiveFormat: 'gz',
    archiveAsset: 'ffmpeg-win32-x64.gz',
    archiveSha256: '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77',
    expectedVersion: FFMPEG_STATIC_VERSION,
    license: 'GPL-3.0-or-later',
    exeName: 'ffmpeg.exe',
    bytes: 82797568,
    sha256: '04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00',
    licenseAsset: 'win32-x64.LICENSE',
    licenseSha256: '8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903',
    readmeAsset: 'win32-x64.README',
    readmeSha256: 'a636a7183c58006351acbaf35303c0ed85c6e1320fd4e80de453ba6157de6311',
  }),
})

function pinnedBinary(platform, arch) {
  const target = `${normalizePlatform(platform)}-${normalizeArch(arch)}`
  const spec = FFMPEG_STATIC_BINARIES[target]
  if (!spec) throw new Error(`Unsupported FFmpeg target: ${target}`)
  return { target, spec }
}

export function verifyFfmpegBinaryOutput({ versionOutput, buildconfOutput = '', licenseOutput = '', expectedVersion }) {
  const output = [versionOutput, buildconfOutput, licenseOutput].join('\n')
  const forbidden = output.match(/--enable-nonfree|not legally redistributable|has nonfree parts compiled in/i)
  if (forbidden) throw new Error(`FFmpeg is not legally redistributable: ${forbidden[0]}`)
  if (typeof expectedVersion !== 'string' || !expectedVersion.trim()) throw new Error('Missing FFmpeg expectedVersion')
  // Compare the whole release number, allowing only a hyphenated provider suffix.
  const reportedVersion = /^ffmpeg version ([^\s-]+)(?:-\S+)?(?:\s|$)/i.exec(versionOutput)?.[1]
  if (reportedVersion !== expectedVersion) {
    throw new Error(`Expected FFmpeg version ${expectedVersion}, got ${versionOutput?.split('\n')[0] || 'no version output'}`)
  }
}

class FfmpegProbeTimeout extends Error {}

function checkProbe(result, context, includeStderr = false) {
  if (!result.error && result.status === 0) return
  const reason = result.error?.message ?? result.signal ?? `exit status ${result.status}`
  const detail = includeStderr && result.stderr?.trim().slice(-1000)
  const message = `${context}: ${reason}${detail ? `\n${detail}` : ''}`
  if (result.error?.code === 'ETIMEDOUT' && result.status === null) {
    throw new FfmpegProbeTimeout(message, { cause: result.error })
  }
  throw new Error(message)
}

export function verifyFfmpegBinaryExecutable(binaryPath, { expectedVersion } = {}) {
  function probe(flag) {
    const result = spawnSync(binaryPath, [flag], { encoding: 'utf8', timeout: 15_000 })
    checkProbe(result, `FFmpeg ${flag} failed for ${binaryPath}`)
    return `${result.stdout}\n${result.stderr}`
  }
  verifyFfmpegBinaryOutput({
    versionOutput: probe('-version'), buildconfOutput: probe('-buildconf'), licenseOutput: probe('-L'), expectedVersion,
  })
}

export function evaluateFfmpegSceneDetection({
  hardCutOutput, staticOutput, hardCutDiagnosticOutput = '', threshold = SHOT_CUT_DETECT_THRESHOLD,
}) {
  const hardCuts = parseShotCutOutput(hardCutOutput)
  const staticCuts = parseShotCutOutput(staticOutput)
  const maxScore = (cuts) => cuts.reduce((max, cut) => Math.max(max, cut.score), 0)
  const hardCutScores = hardCuts.length ? hardCuts : parseShotCutOutput(hardCutDiagnosticOutput)
  const hardCutMaxScore = maxScore(hardCutScores)
  const staticMaxScore = maxScore(staticCuts)

  if (hardCuts.length < 1) {
    const rawMax = hardCutScores.length ? hardCutMaxScore.toFixed(6) : 'unavailable'
    throw new Error(`FFmpeg scene detection failed hard-cut probe at threshold ${threshold}: `
      + `detected ${hardCuts.length} cuts (raw max scene_score=${rawMax})`)
  }
  if (staticCuts.length > 0) {
    const unit = staticCuts.length === 1 ? 'cut' : 'cuts'
    throw new Error(`FFmpeg scene detection failed static probe at threshold ${threshold}: `
      + `detected ${staticCuts.length} ${unit} (max scene_score=${staticMaxScore.toFixed(6)})`)
  }
  return { threshold, hardCutCount: hardCuts.length, hardCutMaxScore, staticCutCount: staticCuts.length, staticMaxScore }
}

export function verifyFfmpegSceneDetection(binaryPath, { threshold = SHOT_CUT_DETECT_THRESHOLD } = {}) {
  function run(step, args) {
    const result = spawnSync(binaryPath, args, { encoding: 'utf8', timeout: 30_000, windowsHide: true })
    checkProbe(result, `FFmpeg scene detection failed to ${step} with ${binaryPath}`, true)
    return result.stdout
  }

  function detect(clipPath, filter) {
    return run(`detect cuts in ${path.basename(clipPath)}`, [
      '-hide_banner', '-nostats', '-i', clipPath, '-vf', filter, '-an', '-f', 'null', '-',
    ])
  }

  const dir = makeTempDir('nomi-ffmpeg-scene-probe-')
  try {
    const hardCutPath = path.join(dir, 'hard-cut.mp4')
    const staticPath = path.join(dir, 'static.mp4')
    const encode = ['-c:v', 'libx264', '-preset', 'ultrafast', '-an']
    run('synthesize hard-cut.mp4', [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=1',
      '-f', 'lavfi', '-i', 'smptebars=size=1280x720:rate=30:duration=1',
      '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0,format=yuv420p[v]', '-map', '[v]',
      ...encode, hardCutPath,
    ])
    run('synthesize static.mp4', [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'smptebars=size=1280x720:rate=30:duration=2',
      '-vf', 'format=yuv420p', ...encode, staticPath,
    ])

    const filter = buildDetectFilter(threshold)
    const hardCutOutput = detect(hardCutPath, filter)
    const staticOutput = detect(staticPath, filter)
    // A zero-threshold pass explains a miss. Only the product pass can satisfy the probe.
    const hardCutDiagnosticOutput = parseShotCutOutput(hardCutOutput).length === 0
      ? detect(hardCutPath, buildDetectFilter(0))
      : ''
    return evaluateFfmpegSceneDetection({ hardCutOutput, staticOutput, hardCutDiagnosticOutput, threshold })
  } finally {
    cleanupTestTemp(dir)
  }
}

async function download(url) {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy
  const dispatcher = proxy ? new (await import('undici')).ProxyAgent(proxy) : undefined
  try {
    return await retryTransient(async () => {
      const response = await fetch(url, {
        dispatcher, redirect: 'follow', signal: AbortSignal.timeout(120_000),
        headers: { 'accept-encoding': 'identity' },
      })
      if (!response.ok) {
        await response.body?.cancel()
        throw Object.assign(new Error(`HTTP ${response.status}: ${url}`), { status: response.status })
      }
      return Buffer.from(await response.arrayBuffer())
    }, { retryTimeouts: true })
  } finally {
    await dispatcher?.close()
  }
}

function matches(data, { sha256, bytes }) {
  return createHash('sha256').update(data).digest('hex') === sha256 && (bytes === undefined || data.length === bytes)
}

// Packaged artifacts are read-only. Only the installer may evict a bad destination or cache entry.
export function verifyFfmpegBinaryDigest(filePath, platform, arch) {
  const { target, spec } = pinnedBinary(platform, arch)
  if (!matches(fs.readFileSync(filePath), spec)) {
    throw new Error(`FFmpeg SHA-256 or byte length mismatch for ${target}: ${filePath}`)
  }
}

// Check the actual buffer we will publish. Never copy from a path after validating a previous read.
function readVerified(file, spec, verifyOnly = false) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (stat) {
    if (stat.isFile()) {
      const data = fs.readFileSync(file)
      if (matches(data, spec)) return data
    }
    fs.rmSync(file, { force: true })
    if (verifyOnly) throw new Error(`FFmpeg SHA-256 or byte length mismatch: ${file}`)
  } else if (verifyOnly) {
    throw new Error(`Missing FFmpeg asset: ${file}`)
  }
  return null
}

async function cachedAsset(spec, cacheDir, fetcher) {
  const cachePath = path.join(cacheDir, spec.asset)
  const cached = readVerified(cachePath, spec)
  if (cached) return { status: 'cached', data: cached }

  let data = await fetcher(spec.url ?? `${baseUrl}/${spec.archiveAsset ?? spec.asset}`)
  if (spec.archiveFormat) {
    if (!matches(data, { sha256: spec.archiveSha256 })) throw new Error(`SHA-256 mismatch: ${spec.archiveAsset}`)
    if (spec.archiveFormat === 'zip') {
      const files = unzipSync(data, { filter: ({ name }) => name === spec.zipEntry })
      data = files[spec.zipEntry]
      if (!data) throw new Error(`Missing ${spec.zipEntry} in ${spec.archiveAsset}`)
    } else if (spec.archiveFormat === 'gz') {
      data = gunzipSync(data, { maxOutputLength: spec.bytes })
    } else {
      throw new Error(`Unsupported FFmpeg archive format: ${spec.archiveFormat}`)
    }
  }
  if (!matches(data, spec)) throw new Error(`SHA-256 or byte length mismatch: ${spec.asset}`)
  writeFileAtomicSync(cachePath, data, { mode: spec.exeName ? 0o755 : 0o644 })
  return { status: 'downloaded', data }
}

export async function ensureFfmpegBinary({
  platform = process.platform, arch = process.arch, destPath, verifyOnly = false,
  cacheDir = process.env.NOMI_FFMPEG_CACHE_DIR || path.join(os.homedir(), '.cache', 'nomi-ffmpeg', FFMPEG_STATIC_RELEASE_TAG),
  fetcher = download, spec, skipExecutableComplianceCheck = false,
  skipSceneDetectionCheck = skipExecutableComplianceCheck,
} = {}) {
  const { target, spec: pinned } = pinnedBinary(platform, arch)
  const binary = spec ?? pinned
  if (!destPath) {
    const manifest = createRequire(import.meta.url).resolve('ffmpeg-static/package.json')
    destPath = path.join(path.dirname(manifest), binary.exeName)
  }
  const verified = readVerified(destPath, binary, verifyOnly)
  const replacement = verified ? null : await cachedAsset(binary, cacheDir, fetcher)

  // Publish a new executable only after its original license and build notes have passed verification.
  for (const [suffix, asset, sha256] of [
    ['LICENSE', binary.licenseAsset, binary.licenseSha256],
    ['README', binary.readmeAsset, binary.readmeSha256],
  ]) {
    if (!asset) continue
    const companion = `${destPath}.${suffix}`
    if (!readVerified(companion, { sha256 }, verifyOnly)) {
      const { data } = await cachedAsset({ asset, sha256 }, cacheDir, fetcher)
      writeFileAtomicSync(companion, data, { mode: 0o644 })
    }
  }
  if (replacement) writeFileAtomicSync(destPath, replacement.data, { mode: 0o755 })
  if (process.platform !== 'win32') fs.chmodSync(destPath, 0o755)
  let sceneProbe
  if (target === `${process.platform}-${process.arch}`) {
    const binaryPath = path.resolve(destPath)
    try {
      if (!skipExecutableComplianceCheck) verifyFfmpegBinaryExecutable(binaryPath, { expectedVersion: binary.expectedVersion })
      if (!skipSceneDetectionCheck) sceneProbe = verifyFfmpegSceneDetection(binaryPath)
    } catch (error) {
      fs.rmSync(destPath, { force: true })
      const cachePath = path.join(cacheDir, binary.asset)
      // A host timeout proves nothing about the cached bytes. Recheck the actual file,
      // even in verify-only mode. Never restore the target or accept a failed probe.
      if (error instanceof FfmpegProbeTimeout) {
        try { readVerified(cachePath, binary) } catch { fs.rmSync(cachePath, { force: true }) }
      } else {
        fs.rmSync(cachePath, { force: true })
      }
      throw error
    }
  }
  return {
    target, expectedVersion: binary.expectedVersion, license: binary.license,
    status: replacement?.status ?? 'verified', destPath, releaseTag: binary.url ? binary.asset : FFMPEG_STATIC_RELEASE_TAG,
    ...(sceneProbe ? { sceneProbe } : {}),
  }
}

export async function stagePackagedFfmpegBinary(unpackedNodeModulesPath, electronPlatformName, arch, options = {}) {
  const platform = normalizePlatform(electronPlatformName)
  const { spec: binary } = pinnedBinary(platform, arch)
  const direct = path.join(unpackedNodeModulesPath, 'ffmpeg-static')
  const store = path.join(unpackedNodeModulesPath, '.pnpm')
  const candidates = [direct]
  if (fs.existsSync(store)) {
    for (const entry of fs.readdirSync(store)) {
      if (entry.startsWith('ffmpeg-static@')) candidates.push(path.join(store, entry, 'node_modules', 'ffmpeg-static'))
    }
  }
  const dirs = new Set(candidates.filter((dir) => fs.existsSync(dir)).map((dir) => fs.realpathSync(dir)))
  if (!dirs.size) throw new Error(`Missing unpacked ffmpeg-static package in ${unpackedNodeModulesPath}`)
  // Never replace a developer's host executable through an external package symlink.
  const root = fs.realpathSync(unpackedNodeModulesPath)
  for (const dir of dirs) {
    if (!dir.startsWith(root + path.sep)) throw new Error(`ffmpeg-static resolves outside the unpacked package: ${dir}`)
  }
  // A store-only layout still needs the runtime's canonical unpacked fallback.
  if (!fs.existsSync(direct)) dirs.add(direct)
  const results = []
  for (const dir of dirs) {
    const stale = binary.exeName === 'ffmpeg' ? 'ffmpeg.exe' : 'ffmpeg'
    for (const suffix of ['', '.LICENSE', '.README']) fs.rmSync(path.join(dir, stale + suffix), { force: true })
    const destPath = path.join(dir, binary.exeName)
    if (!binary.licenseAsset) fs.rmSync(`${destPath}.LICENSE`, { force: true })
    if (!binary.readmeAsset) fs.rmSync(`${destPath}.README`, { force: true })
    results.push(await ensureFfmpegBinary({ ...options, platform, arch, destPath }))
  }
  return results
}

// Keep the module synchronously loadable from the CommonJS package audit.
async function main() {
  const { values } = parseArgs({ options: {
    dest: { type: 'string' }, platform: { type: 'string' }, arch: { type: 'string' }, 'verify-only': { type: 'boolean' },
  } })
  if (process.env.WORKERS_CI === '1' && process.argv.length === 2) return
  const result = await ensureFfmpegBinary({
    destPath: values.dest, platform: values.platform, arch: values.arch, verifyOnly: values['verify-only'],
  })
  const { sceneProbe } = result
  const summary = sceneProbe
    ? ` [scene_probe threshold=${sceneProbe.threshold} hard_cuts=${sceneProbe.hardCutCount} max=${sceneProbe.hardCutMaxScore.toFixed(6)} static_cuts=${sceneProbe.staticCutCount}]`
    : ''
  console.log(`ffmpeg-static ${result.expectedVersion} (${result.target}, ${result.license}, ${result.releaseTag}) ${result.status}: ${result.destPath}${summary}`)
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
