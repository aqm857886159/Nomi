import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { zipSync } from 'fflate'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import {
  FFMPEG_STATIC_BINARIES, FFMPEG_STATIC_RELEASE_TAG, FFMPEG_STATIC_VERSION,
  SHOT_CUT_DETECT_THRESHOLD, buildDetectFilter, parseShotCutOutput,
  ensureFfmpegBinary, evaluateFfmpegSceneDetection, stagePackagedFfmpegBinary,
  verifyFfmpegBinaryExecutable, verifyFfmpegBinaryOutput, verifyFfmpegSceneDetection,
} from './ensure-ffmpeg-binary.mjs'

vi.mock(import('node:child_process'), async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, spawnSync: vi.fn(actual.spawnSync) }
})

const release = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1'
const riedlZip = 'https://ffmpeg.martin-riedl.de/download/macos/arm64/1708546399_6.1.1/ffmpeg.zip'
const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex')
const roots = []
afterEach(() => {
  vi.mocked(spawnSync).mockReset()
  vi.unstubAllGlobals()
  for (const root of roots.splice(0)) cleanupTestTemp(root)
})

function fixture(platform = 'darwin', arch = 'x64', executable) {
  const root = makeTempDir('ffmpeg-verify-')
  roots.push(root)
  const pinned = FFMPEG_STATIC_BINARIES[`${platform}-${arch}`]
  const binary = executable ?? Buffer.from(`binary for ${platform}-${arch}`)
  const archive = pinned.archiveFormat === 'zip' ? zipSync({ ffmpeg: binary }) : gzipSync(binary)
  const license = Buffer.from('original license')
  const readme = Buffer.from('original build notes')
  const spec = {
    ...pinned, bytes: binary.length, sha256: sha256(binary), archiveSha256: sha256(archive),
    licenseSha256: sha256(license), readmeSha256: sha256(readme),
  }
  const assets = new Map([[spec.url ?? `${release}/${spec.archiveAsset}`, archive]])
  if (spec.licenseAsset) assets.set(`${release}/${spec.licenseAsset}`, license)
  if (spec.readmeAsset) assets.set(`${release}/${spec.readmeAsset}`, readme)
  const fetcher = vi.fn(async (url) => {
    const asset = assets.get(url)
    if (!asset) throw new Error(`Unexpected URL ${url}`)
    return asset
  })
  const cacheDir = path.join(root, 'cache')
  const destPath = path.join(root, spec.exeName)
  const options = { platform, arch, cacheDir, destPath, fetcher, spec }
  if (!executable) options.skipExecutableComplianceCheck = true
  return { root, binary, license, readme, options }
}

it('pins the source, digests, version and GPL license for each target', () => {
  expect(FFMPEG_STATIC_VERSION).toBe('6.1.1')
  expect(FFMPEG_STATIC_RELEASE_TAG).toBe('b6.1.1')
  expect(Object.keys(FFMPEG_STATIC_BINARIES).sort()).toEqual([
    'darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-x64',
  ])
  for (const [target, spec] of Object.entries(FFMPEG_STATIC_BINARIES)) {
    expect(spec.expectedVersion).toBe(target.startsWith('linux-') ? '7.0.2' : '6.1.1')
    expect(spec.exeName).toBe(target === 'win32-x64' ? 'ffmpeg.exe' : 'ffmpeg')
    if (target === 'darwin-arm64') {
      expect(spec).toMatchObject({
        asset: 'ffmpeg-darwin-arm64-6.1.1', url: riedlZip,
        archiveFormat: 'zip', archiveAsset: 'ffmpeg-darwin-arm64-6.1.1.zip', zipEntry: 'ffmpeg',
        archiveSha256: 'b2511beca5ee12d537b45201ade0a64f61e8c670725955bed81a8f600fa886a1',
        bytes: 59209024, sha256: '275e0e8c62e3a2f7a75ddd11930ee515913a2bf4082fe18f3fb572dbb5e37d4b',
        license: 'GPL-2.0-or-later',
      })
      expect(spec.licenseAsset).toBeUndefined()
      expect(spec.readmeAsset).toBeUndefined()
      continue
    }
    expect(spec.license).toBe('GPL-3.0-or-later')
    expect(spec.asset).toBe(`ffmpeg-${target}`)
    expect(spec.archiveFormat).toBe('gz')
    expect(spec.archiveAsset).toBe(`${spec.asset}.gz`)
    expect(spec.bytes).toBeGreaterThan(0)
    const digests = [spec.archiveSha256, spec.sha256]
    if (target !== 'linux-arm64') {
      expect(spec.licenseAsset).toBe(`${target}.LICENSE`)
      expect(spec.readmeAsset).toBe(`${target}.README`)
      digests.push(spec.licenseSha256, spec.readmeSha256)
    }
    for (const digest of digests) expect(digest).toMatch(/^[a-f0-9]{64}$/)
  }
})

describe('ensureFfmpegBinary', () => {
  it('verifies and atomically publishes the arm64 ZIP entry, then reuses only the pinned binary', async () => {
    const { root, binary, options } = fixture('darwin', 'arm64')
    const { cacheDir, destPath, spec, fetcher } = options
    const cachePath = path.join(cacheDir, spec.asset)
    fs.mkdirSync(cacheDir)
    fs.writeFileSync(cachePath, 'stale 6.0')
    fs.writeFileSync(destPath, 'stale 6.0')
    const rename = vi.spyOn(fs, 'renameSync')
    try {
      expect(await ensureFfmpegBinary(options)).toMatchObject({ status: 'downloaded' })
      for (const file of [cachePath, destPath]) {
        expect(rename).toHaveBeenCalledWith(expect.stringMatching(/\.tmp$/), file)
        expect(fs.readFileSync(file)).toEqual(binary)
      }
    } finally {
      rename.mockRestore()
    }
    expect(fs.readdirSync(cacheDir)).toEqual([spec.asset])
    const dir = path.join(root, 'ffmpeg-static')
    fs.mkdirSync(dir)
    for (const suffix of ['LICENSE', 'README']) fs.writeFileSync(path.join(dir, `ffmpeg.${suffix}`), 'stale')
    const [staged] = await stagePackagedFfmpegBinary(root, 'darwin', 3, options)
    expect(staged).toMatchObject({
      status: 'cached', target: 'darwin-arm64', expectedVersion: '6.1.1', license: 'GPL-2.0-or-later', releaseTag: spec.asset,
    })
    expect(fs.readdirSync(dir)).toEqual(['ffmpeg'])
    expect(fs.readFileSync(staged.destPath)).toEqual(binary)
    expect(fetcher.mock.calls).toEqual([[riedlZip]])
  })

  it.each([
    ['archive digest before parsing', /SHA-256 mismatch: ffmpeg-darwin-arm64-6\.1\.1\.zip/],
    ['missing entry', /missing.*ffmpeg/i],
    ['executable digest', /SHA-256 or byte length/],
    ['executable size', /SHA-256 or byte length/],
  ])('rejects an invalid arm64 ZIP (%s) before writing either copy', async (failure, message) => {
    const { binary, options } = fixture('darwin', 'arm64')
    const { spec, fetcher, cacheDir, destPath } = options
    if (failure === 'archive digest before parsing') fetcher.mockResolvedValueOnce(Buffer.from('not a ZIP'))
    if (failure === 'missing entry') {
      const archive = zipSync({ 'nested/ffmpeg': binary })
      spec.archiveSha256 = sha256(archive)
      fetcher.mockResolvedValueOnce(archive)
    }
    if (failure === 'executable digest') spec.sha256 = '0'.repeat(64)
    if (failure === 'executable size') spec.bytes++
    await expect(ensureFfmpegBinary(options)).rejects.toThrow(message)
    expect(fs.existsSync(destPath)).toBe(false)
    expect(fs.existsSync(path.join(cacheDir, spec.asset))).toBe(false)
  })

  it('publishes the verified executable with both notices and reuses only verified cache bytes', async () => {
    const { root, binary, license, readme, options } = fixture()
    const { destPath, cacheDir, spec, fetcher } = options
    expect(await ensureFfmpegBinary(options)).toMatchObject({ status: 'downloaded', destPath })
    expect(fetcher.mock.calls.flat()).toEqual([spec.archiveAsset, spec.licenseAsset, spec.readmeAsset].map((a) => `${release}/${a}`))
    expect(fs.readdirSync(cacheDir).sort()).toEqual([spec.asset, spec.licenseAsset, spec.readmeAsset].sort())
    expect(fs.readFileSync(path.join(cacheDir, spec.asset))).toEqual(binary)
    if (process.platform !== 'win32') {
      expect(fs.statSync(destPath).mode & 0o777).toBe(0o755)
      fs.chmodSync(destPath, 0o600)
    }
    expect(await ensureFfmpegBinary({ ...options, verifyOnly: true })).toMatchObject({ status: 'verified' })
    if (process.platform !== 'win32') expect(fs.statSync(destPath).mode & 0o777).toBe(0o755)

    const second = path.join(root, 'another', 'ffmpeg')
    expect(await ensureFfmpegBinary({ ...options, destPath: second })).toMatchObject({ status: 'cached' })
    for (const file of [destPath, second]) {
      expect(fs.readFileSync(file)).toEqual(binary)
      expect(fs.readFileSync(file + '.LICENSE')).toEqual(license)
      expect(fs.readFileSync(file + '.README')).toEqual(readme)
    }
    fs.writeFileSync(destPath + '.LICENSE', 'tampered')
    fs.rmSync(destPath + '.README')
    await ensureFfmpegBinary(options)
    expect(fs.readFileSync(destPath + '.LICENSE')).toEqual(license)
    expect(fs.readFileSync(destPath + '.README')).toEqual(readme)
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it('uses the proxy and retries a transient response on the pinned gzip URL', async () => {
    const { options, binary } = fixture('linux', 'arm64')
    const request = vi.fn()
      .mockResolvedValueOnce(new Response('try again', { status: 503 }))
      .mockResolvedValueOnce(new Response(gzipSync(binary)))
    vi.stubEnv('HTTPS_PROXY', 'http://127.0.0.1:8080')
    vi.stubGlobal('fetch', request)
    await ensureFfmpegBinary({ ...options, fetcher: undefined })
    expect(request).toHaveBeenCalledTimes(2)
    for (const [url, init] of request.mock.calls) {
      expect(url).toBe(`${release}/ffmpeg-linux-arm64.gz`)
      expect(init.redirect).toBe('follow')
      expect(init.dispatcher.dispatch).toBeTypeOf('function')
    }
    expect(fs.readFileSync(options.destPath)).toEqual(binary)
  })

  it('deletes a bad destination immediately in verify-only mode without consulting a valid cache', async () => {
    const { options, binary } = fixture()
    await ensureFfmpegBinary(options)
    options.fetcher.mockClear()
    fs.writeFileSync(options.destPath, Buffer.alloc(binary.length))
    await expect(ensureFfmpegBinary({ ...options, verifyOnly: true })).rejects.toThrow(/SHA-256/)
    expect(fs.existsSync(options.destPath)).toBe(false)
    await expect(ensureFfmpegBinary({ ...options, verifyOnly: true })).rejects.toThrow(/Missing/)
    expect(options.fetcher).not.toHaveBeenCalled()
  })

  it('replaces a tampered destination and corrupt cache with the verified download', async () => {
    const { options, binary, license } = fixture()
    const { spec, cacheDir, destPath } = options
    fs.mkdirSync(cacheDir)
    for (const file of [destPath, path.join(cacheDir, spec.asset), path.join(cacheDir, spec.licenseAsset)]) {
      fs.writeFileSync(file, 'corrupt')
    }
    await ensureFfmpegBinary(options)
    expect(fs.readFileSync(destPath)).toEqual(binary)
    expect(fs.readFileSync(path.join(cacheDir, spec.asset))).toEqual(binary)
    expect(fs.readFileSync(path.join(cacheDir, spec.licenseAsset))).toEqual(license)
  })

  it.each(['archiveSha256', 'sha256', 'bytes', 'licenseSha256', 'readmeSha256'])('fails closed for a mismatched %s', async (field) => {
    const { root, options } = fixture()
    const { spec, cacheDir, destPath } = options
    spec[field] = field === 'bytes' ? spec.bytes + 1 : '0'.repeat(64)
    fs.writeFileSync(destPath, 'stale')
    await expect(ensureFfmpegBinary(options)).rejects.toThrow(/SHA-256/)
    expect(fs.existsSync(destPath)).toBe(false)
    expect(fs.readdirSync(root, { recursive: true }).filter((name) => name.endsWith('.tmp'))).toEqual([])
    const rejectedAsset = { licenseSha256: spec.licenseAsset, readmeSha256: spec.readmeAsset }[field] ?? spec.asset
    expect(fs.existsSync(path.join(cacheDir, rejectedAsset))).toBe(false)
  })

  it('rejects unsupported targets before consulting the filesystem or fetching', async () => {
    const { options } = fixture()
    fs.writeFileSync(options.destPath, 'untouched')
    await expect(ensureFfmpegBinary({ ...options, arch: 'ia32' })).rejects.toThrow(/Unsupported FFmpeg target/)
    expect(fs.readFileSync(options.destPath, 'utf8')).toBe('untouched')
    expect(options.fetcher).not.toHaveBeenCalled()
  })
})

describe('FFmpeg redistributability and version', () => {
  const expectedVersion = '6.1.1'
  const host = FFMPEG_STATIC_BINARIES[`${process.platform}-${process.arch}`]
  const oldLicense = 'This version of ffmpeg has nonfree parts compiled in.\nTherefore it is not legally redistributable.'
  const oldVersion = 'ffmpeg version 6.0 Copyright (c) 2000-2023 the FFmpeg developers'

  it('rejects the original b6.1.1 darwin-arm64 build even without a version constraint', () => {
    expect(() => verifyFfmpegBinaryOutput({
      versionOutput: `${oldVersion}\nconfiguration: --enable-gpl --enable-version3 --enable-nonfree`,
      buildconfOutput: '    --enable-nonfree', licenseOutput: oldLicense,
    })).toThrow(/nonfree/i)
  })

  describe.each(['versionOutput', 'buildconfOutput', 'licenseOutput'])('%s', (field) => {
    it.each([
      '--ENABLE-NONFREE',
      'This version of ffmpeg has nonfree parts compiled in.',
      'Therefore it is not legally redistributable.',
    ])('rejects a single disqualifying marker (%s)', (marker) => {
      const versionOutput = 'ffmpeg version 6.1.1'
      expect(() => verifyFfmpegBinaryOutput({
        expectedVersion, versionOutput, [field]: `${versionOutput}\n${marker}`,
      })).toThrow(/nonfree|not legally redistributable/i)
    })
  })

  it.each([undefined, '', '  '])('requires an expected version (%s)', (missing) => {
    expect(() => verifyFfmpegBinaryOutput({
      versionOutput: 'ffmpeg version 6.1.1', expectedVersion: missing,
    })).toThrow(/expectedVersion/i)
  })

  it.each([oldVersion, 'ffmpeg version 6.1.10', 'ffmpeg version 6.1.1.2', 'ffmpeg version 6x1x1', ''])('rejects a wrong or missing version (%s)', (versionOutput) => {
    expect(() => verifyFfmpegBinaryOutput({
      versionOutput, expectedVersion, buildconfOutput: 'ffmpeg version 6.1.1',
    })).toThrow(/version.*6\.1\.1/i)
  })

  describe.each([
    ['darwin-arm64', '6.1.1-https://www.martin-riedl.de', 2],
    ['darwin-x64', '6.1.1-tessus', 3],
    ['win32-x64', '6.1.1-essentials_build-www.gyan.dev', 3],
  ])('%s', (target, version, gpl) => {
    const flags = gpl === 2 ? '--enable-gpl' : '--enable-gpl --enable-version3'
    const output = {
      expectedVersion: FFMPEG_STATIC_BINARIES[target].expectedVersion,
      versionOutput: `ffmpeg version ${version} Copyright (c) 2000-2023 the FFmpeg developers\nconfiguration: ${flags}`,
      buildconfOutput: `  configuration:\n    ${flags.replaceAll(' ', '\n    ')}`,
      licenseOutput: `under the terms of the GNU General Public License as published by\nthe Free Software Foundation; either version ${gpl} of the License, or\n(at your option) any later version.`,
    }

    it('pins FFmpeg 6.1.1 and the provider’s GPL license', () => {
      expect(FFMPEG_STATIC_BINARIES[target]).toMatchObject({
        expectedVersion: '6.1.1', license: `GPL-${gpl}.0-or-later`,
      })
    })

    it('accepts the provider’s GPL version, build configuration and license', () => {
      expect(() => verifyFfmpegBinaryOutput(output)).not.toThrow()
    })

    it('rejects --enable-nonfree found only in -buildconf despite a clean version and GPL license', () => {
      expect(() => verifyFfmpegBinaryOutput({
        ...output, buildconfOutput: `${output.buildconfOutput}\n    --enable-nonfree`,
      })).toThrow(/--enable-nonfree/i)
    })

    it.each(['6.0', '6.1.2', '7.0.2'])('rejects version %s even with the provider suffix', (wrongVersion) => {
      expect(() => verifyFfmpegBinaryOutput({
        ...output, versionOutput: output.versionOutput.replace('6.1.1', wrongVersion),
      })).toThrow(/version.*6\.1\.1/i)
    })
  })

  it.skipIf(process.platform === 'win32')('removes the rejected executable and cache on download and re-verification', async () => {
    const script = Buffer.from(`#!/bin/sh
case "$1" in
  -version) echo '${oldVersion}' ;;
  -buildconf) echo '    --enable-nonfree' >&2 ;;
  -L) echo '${oldLicense}' ;;
  *) exit 1 ;;
esac
`)
    const { options } = fixture(process.platform, process.arch, script)
    options.skipSceneDetectionCheck = true
    for (const verifyOnly of [false, true]) {
      if (verifyOnly) await ensureFfmpegBinary({ ...options, skipExecutableComplianceCheck: true })
      await expect(ensureFfmpegBinary({ ...options, verifyOnly })).rejects.toThrow(/nonfree/i)
      expect(fs.existsSync(options.destPath)).toBe(false)
      expect(fs.existsSync(path.join(options.cacheDir, options.spec.asset))).toBe(false)
    }
  })

  it.skipIf(process.platform === 'win32')('enforces the host version on a digest-valid GPL executable, including cache hits', async () => {
    const script = Buffer.from(`#!/bin/sh
case "$1" in
  -version) echo 'ffmpeg version ${host.expectedVersion}-static' ;;
  -buildconf) echo '    --enable-gpl' ;;
  -L) echo 'GNU General Public License' ;;
  *) exit 1 ;;
esac
`)
    const { options } = fixture(process.platform, process.arch, script)
    options.skipSceneDetectionCheck = true
    expect(await ensureFfmpegBinary(options)).toMatchObject({ status: 'downloaded' })
    fs.rmSync(options.destPath)
    options.spec.expectedVersion = '6.0'
    await expect(ensureFfmpegBinary(options)).rejects.toThrow(/version.*6\.0/i)
    expect(fs.existsSync(options.destPath)).toBe(false)
    expect(fs.existsSync(path.join(options.cacheDir, options.spec.asset))).toBe(false)
  })

  it.each(['version', 'scene'])('keeps a digest-valid cache on a local %s timeout, never the unverified target', async (probe) => {
    const { binary, options } = fixture(process.platform, process.arch)
    const { cacheDir, spec, destPath, fetcher } = options
    const cache = path.join(cacheDir, spec.asset)
    const timeout = Object.assign(new Error('local probe expired'), { code: 'ETIMEDOUT' })
    vi.mocked(spawnSync).mockReturnValueOnce({ status: null, error: timeout })
    const check = { ...options, skipExecutableComplianceCheck: probe === 'scene', skipSceneDetectionCheck: false }
    await expect(ensureFfmpegBinary(check)).rejects.toThrow(probe === 'scene' ? /scene detection failed/ : /-version failed/)
    expect(fs.existsSync(destPath)).toBe(false)
    expect(fs.readFileSync(cache)).toEqual(binary)

    fetcher.mockClear()
    await expect(ensureFfmpegBinary({ ...check, verifyOnly: true })).rejects.toThrow(/Missing FFmpeg asset/)
    // The next install must probe again. A diagnostic containing the word ETIMEDOUT is not a timeout.
    vi.mocked(spawnSync).mockReturnValueOnce({ status: 1, stderr: 'ETIMEDOUT' })
    await expect(ensureFfmpegBinary(check)).rejects.toThrow(/exit status 1/)
    expect(fetcher).not.toHaveBeenCalled()
    expect(fs.existsSync(destPath)).toBe(false)
    expect(fs.existsSync(cache)).toBe(false)
  })

  it('still removes a damaged cache when an installed binary times out in verify-only mode', async () => {
    const { options } = fixture(process.platform, process.arch)
    await ensureFfmpegBinary(options)
    const cache = path.join(options.cacheDir, options.spec.asset)
    fs.writeFileSync(cache, 'tampered')
    options.fetcher.mockClear()
    const timeout = Object.assign(new Error('local probe expired'), { code: 'ETIMEDOUT' })
    vi.mocked(spawnSync).mockReturnValueOnce({ status: null, error: timeout })
    await expect(ensureFfmpegBinary({ ...options, verifyOnly: true, skipExecutableComplianceCheck: false }))
      .rejects.toThrow(/-version failed/)
    expect(options.fetcher).not.toHaveBeenCalled()
    expect(fs.existsSync(options.destPath)).toBe(false)
    expect(fs.existsSync(cache)).toBe(false)
  })

  it('fails closed when the executable cannot start', () => {
    const { options } = fixture()
    expect(() => verifyFfmpegBinaryExecutable(options.destPath, { expectedVersion })).toThrow(/-version/)
  })

  const installed = fileURLToPath(new URL(`../node_modules/ffmpeg-static/${process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'}`, import.meta.url))
  it.skipIf(process.env.WORKERS_CI === '1' || (!fs.existsSync(installed) &&
    !fs.existsSync(fileURLToPath(new URL('../node_modules/ffmpeg-static/package.json', import.meta.url)))))('checks the installed host FFmpeg version, build configuration, license and scene detection', () => {
    verifyFfmpegBinaryExecutable(installed, { expectedVersion: host.expectedVersion })
    const probe = verifyFfmpegSceneDetection(installed)
    expect(probe.hardCutCount).toBeGreaterThanOrEqual(1)
    expect(probe.hardCutMaxScore).toBeGreaterThan(0.1)
    expect(probe.staticCutCount).toBe(0)
  }, 50_000)
})

describe('FFmpeg scene-cut detection self-check', () => {
  const hardCutOutput = 'frame:0    pts:15360   pts_time:1\nlavfi.scene_score=0.734212\n'

  it('uses the pinned threshold, filter and metadata parser for the binary probe', () => {
    expect(SHOT_CUT_DETECT_THRESHOLD).toBe(0.1)
    expect(buildDetectFilter(0.1)).toBe("select='gt(scene,0.1)',metadata=print:file=-")
    expect(parseShotCutOutput(hardCutOutput)).toEqual([{ pts: 15360, seconds: 1, score: 0.734212 }])
  })

  it('rejects a missed hard cut and reports the peak raw score without accepting diagnostic cuts', () => {
    const hardCutDiagnosticOutput = 'frame:0    pts:512     pts_time:0.0333333\r\nlavfi.scene_score=0.001234\r\n'
      + 'frame:1    pts:15360   pts_time:1\r\nlavfi.scene_score=0.009403\r\n'
    expect(() => evaluateFfmpegSceneDetection({
      hardCutOutput: '', staticOutput: '', hardCutDiagnosticOutput,
    })).toThrow(/hard-cut probe at threshold 0\.1: detected 0 cuts .*raw max scene_score=0\.009403/)
  })

  it('fails closed even when the diagnostic pass also emits no metadata', () => {
    expect(() => evaluateFfmpegSceneDetection({ hardCutOutput: '', staticOutput: '' }))
      .toThrow(/hard-cut probe at threshold 0\.1: detected 0 cuts .*raw max scene_score=unavailable/)
  })

  it('rejects even one false positive on static frames and reports its score', () => {
    const staticOutput = 'frame:0    pts:512     pts_time:0.0333333\nlavfi.scene_score=0.120451\n'
    expect(() => evaluateFfmpegSceneDetection({ hardCutOutput, staticOutput }))
      .toThrow(/static probe at threshold 0\.1: detected 1 cut.*max scene_score=0\.120451/)
  })

  it('accepts a detected hard cut with no static cuts', () => {
    expect(evaluateFfmpegSceneDetection({ hardCutOutput, staticOutput: '' })).toEqual({
      threshold: 0.1, hardCutCount: 1, hardCutMaxScore: 0.734212, staticCutCount: 0, staticMaxScore: 0,
    })
  })

  it.skipIf(process.platform === 'win32')('probes on install and fails verification after exactly one diagnostic pass on a miss', async () => {
    const host = FFMPEG_STATIC_BINARIES[`${process.platform}-${process.arch}`]
    const script = Buffer.from(`#!/bin/sh
case "$1" in
  -version) echo 'ffmpeg version ${host.expectedVersion}' ;;
  -buildconf|-L) echo 'GPL' ;;
  -hide_banner)
    [ "$2" = "-nostats" ] || exit 0
    printf '%s\\t%s\\n' "$4" "$6" >> "$0.calls"
    case "$4" in
      */hard-cut.mp4)
        if [ "$6" = "${buildDetectFilter(0)}" ]; then
          echo 'frame:0 pts:15360 pts_time:1'
          echo 'lavfi.scene_score=0.009403'
        else
          cat "$0.cuts"
        fi ;;
    esac ;;
  *) exit 1 ;;
esac
`)
    const { options } = fixture(process.platform, process.arch, script)
    const { destPath } = options
    fs.writeFileSync(`${destPath}.cuts`, hardCutOutput)
    expect(await ensureFfmpegBinary(options)).toMatchObject({
      sceneProbe: { threshold: 0.1, hardCutCount: 1, hardCutMaxScore: 0.734212, staticCutCount: 0 },
    })

    fs.writeFileSync(`${destPath}.cuts`, '')
    await expect(ensureFfmpegBinary({ ...options, verifyOnly: true })).rejects.toThrow(/raw max scene_score=0\.009403/)
    const calls = fs.readFileSync(`${destPath}.calls`, 'utf8').trimEnd().split('\n').map((line) => {
      const [clip, filter] = line.split('\t')
      expect(fs.existsSync(path.dirname(clip))).toBe(false)
      return [path.basename(clip), filter]
    })
    const productPass = [['hard-cut.mp4', buildDetectFilter(0.1)], ['static.mp4', buildDetectFilter(0.1)]]
    expect(calls).toEqual([...productPass, ...productPass, ['hard-cut.mp4', buildDetectFilter(0)]])
  })
})

describe('stagePackagedFfmpegBinary', () => {
  it('replaces arm64 with x64 before packaging and deduplicates a symlink to the pnpm copy', async () => {
    const { root, options, binary, license, readme } = fixture()
    const store = path.join(root, '.pnpm', 'ffmpeg-static@5.3.0_patch_hash=123', 'node_modules', 'ffmpeg-static')
    const direct = path.join(root, 'ffmpeg-static')
    fs.mkdirSync(store, { recursive: true })
    fs.symlinkSync(store, direct, 'junction')
    const dest = path.join(store, 'ffmpeg')
    fs.writeFileSync(dest, 'macOS arm64')
    for (const suffix of ['', '.LICENSE', '.README']) fs.writeFileSync(dest + '.exe' + suffix, 'stale')
    const results = await stagePackagedFfmpegBinary(root, 'darwin', 1, options)
    expect(results).toHaveLength(1)
    expect(fs.readFileSync(dest)).toEqual(binary)
    expect(fs.readFileSync(dest + '.LICENSE')).toEqual(license)
    expect(fs.readFileSync(dest + '.README')).toEqual(readme)
    expect(fs.readdirSync(direct).sort()).toEqual(['ffmpeg', 'ffmpeg.LICENSE', 'ffmpeg.README'])
  })

  it('selects the electron-builder target even when it differs from the host', async () => {
    const { root, options } = fixture()
    fs.mkdirSync(path.join(root, 'ffmpeg-static'))
    const fetcher = vi.fn(async () => Buffer.from('bad gzip'))
    await expect(stagePackagedFfmpegBinary(root, 'windows', 1, { cacheDir: options.cacheDir, fetcher })).rejects.toThrow(/SHA-256/)
    expect(fetcher).toHaveBeenCalledWith(`${release}/ffmpeg-win32-x64.gz`)
  })

  it('fails before changing an external host package or an absent package', async () => {
    const { root, options } = fixture()
    const unpacked = path.join(root, 'unpacked')
    fs.mkdirSync(unpacked)
    await expect(stagePackagedFfmpegBinary(unpacked, 'win32', 1, options)).rejects.toThrow(/Missing unpacked/)
    fs.writeFileSync(options.destPath, 'host binary')
    fs.symlinkSync(root, path.join(unpacked, 'ffmpeg-static'), 'junction')
    await expect(stagePackagedFfmpegBinary(unpacked, 'win32', 1, options)).rejects.toThrow(/outside/)
    expect(fs.readFileSync(options.destPath, 'utf8')).toBe('host binary')
    expect(options.fetcher).not.toHaveBeenCalled()
  })

  it('provides the runtime fallback when only the pnpm store is unpacked', async () => {
    const { root, options, binary } = fixture('win32')
    const store = path.join(root, '.pnpm', 'ffmpeg-static@5.3.0', 'node_modules', 'ffmpeg-static')
    fs.mkdirSync(store, { recursive: true })
    const results = await stagePackagedFfmpegBinary(root, 'windows', 1, options)
    expect(results[0]).toMatchObject({
      target: 'win32-x64', expectedVersion: '6.1.1', license: 'GPL-3.0-or-later', releaseTag: 'b6.1.1',
    })
    for (const dir of [store, path.join(root, 'ffmpeg-static')]) {
      expect(fs.readFileSync(path.join(dir, 'ffmpeg.exe'))).toEqual(binary)
      expect(fs.readdirSync(dir).sort()).toEqual(['ffmpeg.exe', 'ffmpeg.exe.LICENSE', 'ffmpeg.exe.README'])
    }
    expect(options.fetcher).toHaveBeenCalledTimes(3)
  })

  it('stages both independent layouts and removes unpinned host notices on Linux arm64', async () => {
    const { root, options, binary } = fixture('linux', 'arm64')
    const dirs = [path.join(root, 'ffmpeg-static'), path.join(root, '.pnpm', 'ffmpeg-static@5.3.0', 'node_modules', 'ffmpeg-static')]
    for (const dir of dirs) {
      fs.mkdirSync(dir, { recursive: true })
      for (const name of ['ffmpeg.exe', 'ffmpeg.LICENSE', 'ffmpeg.README']) fs.writeFileSync(path.join(dir, name), 'host')
    }
    await stagePackagedFfmpegBinary(root, 'linux', 3, options)
    for (const dir of dirs) {
      expect(fs.readdirSync(dir)).toEqual(['ffmpeg'])
      expect(fs.readFileSync(path.join(dir, 'ffmpeg'))).toEqual(binary)
    }
    expect(options.fetcher).toHaveBeenCalledTimes(1)
  })
})

it('skips the Workers postinstall and propagates CLI verification failures without downloading', () => {
  const { options } = fixture()
  const script = fileURLToPath(new URL('./ensure-ffmpeg-binary.mjs', import.meta.url))
  const env = { ...process.env, WORKERS_CI: '1' }
  expect(spawnSync(process.execPath, [script], { env }).status).toBe(0)
  fs.writeFileSync(options.destPath, 'tampered')
  const check = spawnSync(process.execPath, [
    script, '--verify-only', '--dest', options.destPath, '--platform', 'darwin', '--arch', 'x64',
  ], { env: { ...env, WORKERS_CI: '0' }, encoding: 'utf8' })
  expect(check.status).toBe(1)
  expect(check.stderr).toMatch(/SHA-256/)
  expect(fs.existsSync(options.destPath)).toBe(false)
})
