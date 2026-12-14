const fs = require('node:fs')
const path = require('node:path')
const { PLATFORM_PACKAGES, targetPackageName } = require('./platform-binaries.cjs')
/* eslint-disable @typescript-eslint/no-require-imports -- Share the installer's checks synchronously in this CommonJS audit. */
const {
  FFMPEG_STATIC_BINARIES, verifyFfmpegBinaryDigest, verifyFfmpegBinaryExecutable: inspectFfmpegBinaryCompliance,
} = require('../ensure-ffmpeg-binary.mjs')
const { normalizePlatform } = require('./native-binaries.cjs')
/* eslint-enable @typescript-eslint/no-require-imports */

const MACHO_CPU_TYPES = Object.freeze({
  arm64: 0x0100000c,
  x64: 0x01000007,
})

const PE_MACHINE_TYPES = Object.freeze({
  arm64: 0xaa64,
  x64: 0x8664,
})

function inspectMachO(filePath, arch) {
  const header = Buffer.alloc(8)
  const fd = fs.openSync(filePath, 'r')
  try {
    if (fs.readSync(fd, header, 0, header.length, 0) !== header.length) {
      throw new Error('file is shorter than a Mach-O header')
    }
  } finally {
    fs.closeSync(fd)
  }
  if (header.readUInt32LE(0) !== 0xfeedfacf) throw new Error('expected a little-endian 64-bit Mach-O executable')
  const expectedCpu = MACHO_CPU_TYPES[arch]
  if (expectedCpu === undefined || header.readUInt32LE(4) !== expectedCpu) {
    throw new Error(`Mach-O architecture does not match ${arch}`)
  }
  if ((fs.statSync(filePath).mode & 0o111) === 0) throw new Error('Mach-O binary is not executable')
  return 'mach-o'
}

function inspectPe(filePath, arch) {
  const fd = fs.openSync(filePath, 'r')
  try {
    const dos = Buffer.alloc(64)
    if (fs.readSync(fd, dos, 0, dos.length, 0) !== dos.length || dos.toString('ascii', 0, 2) !== 'MZ') {
      throw new Error('expected a PE executable with an MZ header')
    }
    const peOffset = dos.readUInt32LE(0x3c)
    const pe = Buffer.alloc(6)
    if (fs.readSync(fd, pe, 0, pe.length, peOffset) !== pe.length || pe.toString('binary', 0, 4) !== 'PE\0\0') {
      throw new Error('expected a valid PE signature')
    }
    const expectedMachine = PE_MACHINE_TYPES[arch]
    if (expectedMachine === undefined || pe.readUInt16LE(4) !== expectedMachine) {
      throw new Error(`PE architecture does not match ${arch}`)
    }
  } finally {
    fs.closeSync(fd)
  }
  return 'pe'
}

function inspectExecutable(filePath, platform, arch) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    throw new Error(`required executable is missing: ${filePath}`)
  }
  if (platform === 'darwin') return inspectMachO(filePath, arch)
  if (platform === 'win32' || platform === 'windows') return inspectPe(filePath, arch)
  throw new Error(`Unsupported packaged media executable format: ${platform}/${arch}`)
}

function findUnpackedRoot(input) {
  const candidates = [
    input,
    path.join(input, 'app.asar.unpacked', 'node_modules'),
    path.join(input, 'Contents', 'Resources', 'app.asar.unpacked', 'node_modules'),
    path.join(input, 'Resources', 'app.asar.unpacked', 'node_modules'),
    path.join(input, 'resources', 'app.asar.unpacked', 'node_modules'),
  ]
  const result = candidates.find(
    (candidate) =>
      fs.existsSync(path.join(candidate, PLATFORM_PACKAGES.ffmpeg)) ||
      fs.existsSync(path.join(candidate, '@ffprobe-installer')),
  )
  if (!result) throw new Error(`Could not find app.asar.unpacked/node_modules below ${input}`)
  return result
}

function auditPackagedMedia(input, platform, arch) {
  const target = targetPackageName(platform, arch)
  const targetArch = target.split('-').at(-1)
  const nodeModules = findUnpackedRoot(path.resolve(input))
  const store = path.join(nodeModules, '.pnpm')
  if (fs.existsSync(path.join(nodeModules, '@ffmpeg-installer')) ||
      (fs.existsSync(store) && fs.readdirSync(store).some((name) => name.startsWith('@ffmpeg-installer+')))) {
    throw new Error('Legacy @ffmpeg-installer must not be packaged with ffmpeg-static')
  }

  const probeRoot = path.join(nodeModules, '@ffprobe-installer')
  const names = PLATFORM_PACKAGES.ffprobe.filter((name) => fs.existsSync(path.join(probeRoot, name)))
  if (names.length !== 1 || names[0] !== target) {
    throw new Error(`@ffprobe-installer must contain exactly ${target}; found ${names.join(', ') || 'none'}`)
  }
  const families = {
    ffmpeg: [{ packageName: PLATFORM_PACKAGES.ffmpeg, packagePath: path.join(nodeModules, PLATFORM_PACKAGES.ffmpeg) }],
    ffprobe: [{ packageName: target, packagePath: path.join(probeRoot, target) }],
  }
  for (const [family, [entry]] of Object.entries(families)) {
    const executableName = platform === 'win32' || platform === 'windows' ? `${family}.exe` : family
    const executablePath = path.join(entry.packagePath, executableName)
    entry.executable = {
      path: executablePath,
      format: inspectExecutable(executablePath, platform, targetArch),
      bytes: fs.statSync(executablePath).size,
    }
    if (family !== 'ffmpeg') continue
    const expectedVersion = FFMPEG_STATIC_BINARIES[target]?.expectedVersion
    if (expectedVersion !== '6.1.1') throw new Error(`Expected an FFmpeg 6.1.1 pin for ${target}`)
    // Check the packaged bytes on every host. Only native binaries can also report their build flags.
    if (entry.executable.bytes > 1024 * 1024) {
      verifyFfmpegBinaryDigest(executablePath, platform, targetArch)
      if (normalizePlatform(platform) === process.platform && targetArch === process.arch) {
        inspectFfmpegBinaryCompliance(executablePath, { expectedVersion })
      }
    }
  }
  return { input: path.resolve(input), platform, arch, target, families }
}

// 入口在 scripts/audit-package.mjs（包体审计的一部分，desktop-rc 每个平台打包后都跑）；这里只留判据。
module.exports = { auditPackagedMedia, findUnpackedRoot, inspectExecutable, inspectFfmpegBinaryCompliance }
