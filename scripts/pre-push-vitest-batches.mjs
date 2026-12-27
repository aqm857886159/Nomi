// 推送前「相关单测」里 vitest 那一路：一个 vitest 进程，照传进来的先后一批一批跑；过了预算不再开新批，在跑的那批跑完。
//
// 为什么不直接用命令行 `vitest run`：文件一次交进去，只能整趟等完或整趟杀掉。机器忙时到点被杀，前面跑完的几十份全作废
// （2026-12-27 实测：烧了 133 处理器秒，一份结论都没留下）。这里用官方「从代码里跑」的接口（https://vitest.dev/guide/advanced/），
// 转译和插件只起一次，批与批之间共用。
//
// 每份、每批跑完当场各打一行（RESULT_PREFIX 开头），父进程按行收：后面哪份挂死被终止，前面跑完的结论也还在。
// 用法：node scripts/pre-push-vitest-batches.mjs <预算毫秒> <测试文件…>（只由 pre-push-related-tests.mjs 起）
import path from 'node:path'
import { createVitest } from 'vitest/node'
import { RESULT_PREFIX, runInBatches } from './pre-push-related-tests.mjs'

/** 一批几份：比同时在跑的进程数多一点，机器不至于在批与批之间空等；又小到一批超不出预算太多。 */
const BATCH_SIZE = 8

// 命令行入口在起 vitest 之前设的三个变量，从代码里起要自己设。
process.env.TEST = 'true'
process.env.VITEST = 'true'
process.env.NODE_ENV ??= 'test'

const [budgetMs, ...files] = process.argv.slice(2)
const deadline = Date.now() + Number(budgetMs)
const say = (entry) => process.stdout.write(`\n${RESULT_PREFIX}${JSON.stringify(entry)}\n`)
const relative = (file) => path.relative(process.cwd(), file).replaceAll(path.sep, '/')

const vitest = await createVitest('test', {
  watch: false,
  passWithNoTests: true,
  reporters: ['dot', { onTestModuleEnd: (module) => say({ file: relative(module.moduleId), ok: module.ok() }) }],
})
try {
  await vitest.standalone() // 只报一次开场并认出哪些是本车道的测试，不跑
  const specs = new Map(files.map((file) => [file, vitest.getModuleSpecifications(path.resolve(file))]))
  const left = await runInBatches(files.filter((file) => specs.get(file).length > 0), BATCH_SIZE, deadline, async (batch) => {
    const run = batch.flatMap((file) => specs.get(file))
    const { unhandledErrors } = await vitest.runTestSpecifications(run)
    say({ batch: batch.length, ok: unhandledErrors.length === 0 && run.every((spec) => spec.testModule?.ok()) })
  })
  say({ left, elsewhere: files.filter((file) => specs.get(file).length === 0) })
} catch (error) {
  process.exitCode = 1
  console.error(error)
} finally {
  // 有红的退出码由 vitest 自己置成 1（用例失败、文件加载失败、没人接的异常都算），这里不改写。
  await vitest.exit()
}
