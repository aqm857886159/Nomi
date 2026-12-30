#!/usr/bin/env node
// 测试文件类型门岗。
//
// 应用和主进程配置都排除了测试。vitest 转译时不核对类型，pnpm typecheck 因此单列这个检查。
// 直接用 tsx 运行的 scripts/**/*.ts 也归这个工程覆盖。2026-09-17 生产端给
// LocalSpeechProgress 加了 starting 阶段，local-speech-live-check.ts 的二元三目原样把它当
// transcribing 读，脚本一条素材都跑不完——tsc 早就能报 TS2339，只是没人让它看这个目录。
// 结果是 694 个测试文件的类型无人检查——写在测试里的类型级护栏（Required<T> 夹具 /
// Record<keyof T,…> 穷尽表 / satisfies / @ts-expect-error）全是装饰品，类型漂移不报红。
// 2026-08-25 实跑一次挖出真漂移：canvasEventReplay 的 Op 联合漏了 lock 变体（生成器和
// 处理分支都有它，只有类型没有）、DesktopBridge 桩用 `as never` 盖掉了 6 个必填口子。
//
// 为什么另起一份 tsconfig.test.json 而不是删那两处 exclude：electron 的测试会 import
// src/ 下的东西（违反它 rootDir: "."）且用 ESM 顶层 await（与 module: CommonJS 冲突），
// 直接删 exclude 会炸出 112 个纯配置形状错（TS6059/TS1378/TS1343），全是噪音。
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'

import { TYPECHECK_PROJECTS } from './lib/typecheckProjects.mjs'
import { tscCommand } from './lib/tsc-run.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PROJECT = TYPECHECK_PROJECTS.test
const NATIVE_PROJECT = TYPECHECK_PROJECTS.nativeTest

/**
 * 异步跑一份 tsc。两份工程（agent-runtime 原生测试 / 全部测试文件）互不依赖，并发跑——
 * 2026-10-01 用户按门岗账本拍板「test-types 与 typecheck 合成一次 tsc」：两份 tsconfig 的 module / lib / types
 * 不兼容（electron 是 CommonJS + 顶层 await 冲突，见上），塞不进同一个 TS program，能合的是**墙钟**——
 * 这里并发，外层 scripts/typecheck.mjs 再把整个 check:test-types 与 app / electron / pi 三份生产类型检查并发。
 */
/** 推送前入口（scripts/typecheck.mjs --incremental）通过环境变量给的 tsbuildinfo 目录：同一份判据，只是复用上次的增量缓存。 */
function incrementalArgs(project) {
  const dir = process.env.NOMI_TSC_BUILDINFO_DIR
  if (!dir) return []
  return ['--incremental', '--tsBuildInfoFile', path.join(dir, `${project.replace(/[^A-Za-z0-9]+/g, '-')}.tsbuildinfo`)]
}

function runTypecheck(project) {
  return new Promise((resolve) => {
    const child = spawn(...tscCommand(['-p', project, '--pretty', 'false', ...incrementalArgs(project)], 'check'), { cwd: repoRoot })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk })
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk })
    child.on('error', (error) => resolve({ error, status: null, stdout, stderr, signal: null }))
    child.on('close', (status, signal) => resolve({ status, signal, stdout, stderr }))
  }).then((result) => {
    if (result.error || result.signal || result.status === null) {
      console.error(`✖ 无法运行 tsc (${project})：${result.error?.message ?? result.signal ?? 'no exit status'}`)
      process.exit(1)
    }
    return result
  })
}

const projects = [NATIVE_PROJECT, PROJECT]
const results = await Promise.all(projects.map(runTypecheck))
for (const [i, result] of results.entries()) {
  if (result.status !== 0) {
    console.error(`✖ 测试类型检查失败（${projects[i]}）\n${result.stdout}${result.stderr}`)
    process.exitCode = 1
  } else {
    console.log(`✅ ${projects[i]} 测试类型通过：0 个错误`)
  }
}
