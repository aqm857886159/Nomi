import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { currentPerfMachine } from '../../../scripts/perf-scenarios-lib.mjs'
import { killProcessTree as terminateProcessTree } from '../../../scripts/lib/processTree.mjs'

export { terminateProcessTree }
const require = createRequire(import.meta.url)
const root = fileURLToPath(new URL('../../../', import.meta.url))
export const versionPattern = /^ffmpeg version n?6\.1\.1(?=[\s+-]|$)/m
const filters = 'xfade concat trim atrim split tpad scale format overlay blend acrossfade aresample apad adelay ssim psnr'.split(' ')
const encoders = ['libx264', 'aac', 'mjpeg', 'png']
export const nowMs = () => Number(process.hrtime.bigint()) / 1e6
export const isSystemNoisy = () => os.loadavg()[1] >= 10

export function probeMachineMetadata() {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim()
  const head = git('rev-parse', 'HEAD')
  return {
    machine: currentPerfMachine(), platform: process.platform, arch: process.arch,
    head, commitSHA: head, shortCommit: head.slice(0, 7), dirty: Boolean(git('status', '--porcelain')),
  }
}

export async function sha256(file, signal) {
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(file, { signal })) hash.update(chunk)
  return hash.digest('hex')
}

// Await close (including pipe drainage) before the owner releases its scratch directory.
// Accept an async iterable for raw frames so a 60 s reference never has to fit in RAM.
export async function runCancellableProcess(command, args, {
  signal, cwd, env, input, onStdout, timeoutMs = 300_000, maxBytes = 64 * 1024 ** 2, allowFailure = false,
} = {}) {
  signal?.throwIfAborted()
  const started = nowMs()
  const child = spawn(command, args, {
    shell: false, windowsHide: true, detached: process.platform !== 'win32',
    stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'], cwd, env,
  })
  let failure, cleanup, firstByteMs, size = 0
  const out = [], err = []
  function stop(error) {
    if (failure) return
    failure = error
    if (child.pid) cleanup = terminateProcessTree(child)
  }
  const abort = () => stop(signal.reason)
  signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(() => stop(new DOMException('process_timeout', 'TimeoutError')), timeoutMs)
  const closed = new Promise(resolve => child.once('close', resolve))
  child.once('error', () => stop(new Error('spawn_failed')))
  for (const [stream, target] of [[child.stdout, out], [child.stderr, err]]) {
    stream.on('error', stop)
    stream.on('data', chunk => {
      if (target === out) firstByteMs ??= nowMs() - started
      if (target === out && onStdout) {
        if (!failure) {
          try { onStdout(chunk) } catch (error) { stop(error) }
        }
        return
      }
      size += chunk.length
      if (size > maxBytes) stop(new Error('process_output_limit'))
      else target.push(chunk)
    })
  }
  try {
    const write = input && pipeline(Buffer.isBuffer(input) ? [input] : input, child.stdin).catch(stop)
    const code = await closed
    await write
    if (failure) {
      await cleanup
      throw failure
    }
    if (code !== 0 && !allowFailure) throw new Error(`process_exit_${code}`)
    return { code, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString(),
      spawnToFirstByteMs: firstByteMs ?? null, spawnToCloseMs: nowMs() - started }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

export async function ffmpegRun(binary, args, signal, options) {
  return runCancellableProcess(binary, ['-nostdin', '-hide_banner', '-v', 'error', '-xerror', '-y', ...args],
    { ...options, signal })
}

export async function probeJson(binary, file, args, signal, input) {
  const { stdout } = await runCancellableProcess(binary, ['-v', 'error', ...args, '-of', 'json', file], { signal, input })
  return JSON.parse(stdout)
}

async function bundledFfmpeg() {
  const pkg = require.resolve('ffmpeg-static/package.json')
  // The installer's ensure() can download, chmod or evict files. Use its read-only
  // verifier and pinned target instead, even for a native build of the wrong version.
  const api = await import('../../../scripts/ensure-ffmpeg-binary.mjs')
  const spec = api.FFMPEG_STATIC_BINARIES[`${process.platform}-${process.arch}`]
  if (!spec) return null
  const file = path.join(path.dirname(pkg), spec.exeName)
  api.verifyFfmpegBinaryDigest(file, process.platform, process.arch)
  return file
}

async function selectBinary(explicit, env, bundled, signal) {
  const source = explicit !== undefined ? 'explicit' : env !== undefined ? 'env' : 'bundled'
  try {
    const candidate = (explicit ?? env ?? await bundled())?.trim()
    if (!candidate) throw new Error('missing_binary')
    const file = path.resolve(candidate)
    return { source, file, digest: await sha256(file, signal) }
  } catch {
    signal?.throwIfAborted()
    return { source, file: null, digest: null }
  }
}

async function inspect(file, args, signal) {
  if (!file) return ''
  try {
    const { stdout, stderr } = await runCancellableProcess(file, args, { signal, timeoutMs: 15_000 })
    return `${stdout}\n${stderr}`
  } catch (error) {
    signal?.throwIfAborted()
    if (error.name === 'TimeoutError') throw error
    return ''
  }
}

// Keep the distributor's public host but never a build directory or URL path.
function versionToken(versionOutput, program) {
  const token = new RegExp('^' + program + ' version (\\S+)', 'm').exec(versionOutput)?.[1]
  if (!token || /[.]gemini/i.test(token)) return null
  return /^[\w.+-]+-https?:\/\/[\w.-]+$/.test(token) ? token : /^[\w.+-]+/.exec(token)?.[0] ?? null
}

export function checkCapabilities({ version = '', filterList = '', encoderList = '', xfadeHelp = '', probeVersion = '' }) {
  const missingFilters = filters.filter(name => !new RegExp(`^\\s*\\S{3}\\s+${name}\\s+`, 'm').test(filterList))
  const missingEncoders = encoders.filter(name => !new RegExp(`^\\s*\\S{6}\\s+${name}\\s+`, 'm').test(encoderList))
  const xfade = /^\s*\S{3}\s+xfade\s+VV->V\b/m.test(filterList) && /Filter xfade\b/.test(xfadeHelp)
  const actualVersion = versionToken(version, 'ffmpeg')
  const ffprobeVersion = versionToken(probeVersion, 'ffprobe')
  return {
    requiredVersion: '6.1.1', actualVersion, ffmpegVersion: actualVersion, ffprobeVersion,
    versionMatch: Boolean(actualVersion && versionPattern.test(version)), xfade, missingFilters, missingEncoders,
  }
}

export function capabilityVerdict(metadata) {
  if (!metadata.versionMatch || !metadata.xfade || !metadata.ffprobeVersion ||
      metadata.missingFilters.length || metadata.missingEncoders.length || !metadata.smoke) {
    return { metadata, status: 'capability_unavailable', exitCode: 2,
      code: 'ffmpeg_capability_unavailable', nextStep: 'Supply --ffmpeg <6.1.1> and --ffprobe <executable> with the required codecs and filters.' }
  }
  return { metadata, status: 'passed', exitCode: 0 }
}

export async function probeCapabilities(options = {}) {
  const { signal } = options
  const video = await selectBinary(options.ffmpeg, process.env.NOMI_FFMPEG_PATH, bundledFfmpeg, signal)
  const probe = await selectBinary(options.ffprobe, process.env.NOMI_FFPROBE_PATH,
    () => require('@ffprobe-installer/ffprobe').path, signal)
  const read = (...args) => inspect(video.file, ['-hide_banner', ...args], signal)
  const checks = checkCapabilities({
    version: await inspect(video.file, ['-version'], signal),
    probeVersion: await inspect(probe.file, ['-version'], signal),
    filterList: await read('-filters'), encoderList: await read('-encoders'), xfadeHelp: await read('-h', 'filter=xfade'),
  })
  const metadata = { ...checks, ffmpegSource: video.source, ffprobeSource: probe.source,
    ffmpegSha256: video.digest, ffprobeSha256: probe.digest, smoke: false }
  if (checks.versionMatch && checks.ffprobeVersion && checks.xfade &&
      !checks.missingFilters.length && !checks.missingEncoders.length) {
    const colors = ['red', 'blue'].flatMap(c => ['-f', 'lavfi', '-i', `color=c=${c}:s=64x64:r=24:d=1`])
    const result = await read('-v', 'error', ...colors, '-filter_complex',
      '[0:v][1:v]xfade=transition=fade:duration=1:offset=0', '-frames:v', '24', '-progress', 'pipe:1', '-f', 'null', '-')
    metadata.smoke = /^frame=24\s*$/m.test(result) && result.includes('progress=end')
  }
  const verdict = capabilityVerdict(metadata)
  if (verdict.exitCode) return verdict
  // Never spread this object into evidence. Only metadata is serializable.
  return { ...verdict, ffmpeg: video.file, ffprobe: probe.file }
}
