import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { TYPECHECK_PROJECTS } from './typecheckProjects.mjs'

const require = createRequire(import.meta.url)
// 2026-11-17 全配置实量：最大 tsc 4694MiB / 峰值 RSS 4922MiB；6144MiB 留约 31% 堆余量。
const TSC_HEAP_MB = 6144

// 两个包都发布名为 tsc 的命令。检查只认原生版的清单，构建和旧 Compiler API 只认 typescript。
const buildCompiler = require.resolve('typescript/bin/tsc')

export function tscCommand(args, purpose = 'build') {
  if (purpose === 'build') return [process.execPath, [`--max-old-space-size=${TSC_HEAP_MB}`, buildCompiler, ...args]]
  if (purpose !== 'check') throw new Error(`未知编译用途：${purpose}`)
  const manifest = require.resolve('typescript7/package.json')
  const compiler = path.resolve(path.dirname(manifest), require(manifest).bin.tsc)
  // TS7 已移除 Node10。主进程按原 CommonJS 的 types 字段解析，避免选择 exports 中的 ESM 声明。
  const host = args.includes(TYPECHECK_PROJECTS.electron)
    ? ['--moduleResolution', 'bundler', '--resolvePackageJsonExports', 'false', '--resolvePackageJsonImports', 'false']
    : []
  const noEmit = args.includes('--noEmit') || args.includes('--version') ? [] : ['--noEmit']
  return [process.execPath, [compiler, ...args, ...host, ...noEmit]]
}

// 编译不会删掉源码里已经没有的旧产物，测试却按 *.test.mjs 全跑：先清空输出目录，跑到的才只有现在的源码。
// 只清 .tmp 里的，别处（如 dist-electron）不动。
function clearTestOutput(args) {
  const ts = require('typescript')
  const { project } = ts.parseCommandLine(args).options
  if (!project) return
  const host = { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} }
  const outDir = ts.getParsedCommandLineOfConfigFile(path.resolve(project), {}, host)?.options.outDir
  if (outDir && path.dirname(outDir).split(/[\\/]/).includes('.tmp')) fs.rmSync(outDir, { recursive: true, force: true })
}

// 原生测试脚本按旧版编译后的文件执行，不能让 PATH 中重名的 tsc 改写测试产物。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  clearTestOutput(process.argv.slice(2))
  require(buildCompiler)
}
