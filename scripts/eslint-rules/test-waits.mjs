// 测试里的等待：等「它发生」，不等「过了多久」。机器一忙，写死的毫秒数就不够，绿的测试变红。
// 每条各占一个规则名，后面的配置块盖不掉它。正反例在 scripts/gate-slimming.node-test.mjs。
import { builtinRules } from 'eslint/use-at-your-own-risk'

const names = ['wall-clock', 'private-poll', 'async-predicate', 'built-artifact', 'unit-profiler', 'perf-timing']
const plugin = { rules: Object.fromEntries(names.map((name) => [name, builtinRules.get('no-restricted-syntax')])) }
const block = (name, files, message, selectors, ignores = []) => ({
  files,
  ignores,
  plugins: { 'test-waits': plugin },
  rules: { [`test-waits/${name}`]: ['error', ...selectors.map((selector) => ({ selector, message }))] },
})

const EXT = '{js,jsx,cjs,mjs,ts,tsx,cts,mts}'
const importOf = (source) => [
  `:matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression)[source.value=${source}]`,
  `CallExpression[callee.name=/^(require|tsImport|tsxRequire)$/][arguments.0.value=${source}]`,
]

const CLOCK = 'CallExpression[callee.object.name=/^(Date|performance)$/][callee.property.name="now"]'
const TIMER = 'CallExpression[callee.name="setTimeout"][arguments.1.value>0]'
const SLEEP = `ExpressionStatement[expression.type="AwaitExpression"][expression.argument.callee.name="Promise"]:has(${TIMER})`
// 「没有发生」只能等一会儿再看，机器忙不会让它变红：认得出的写法直接放行，认不出的就地写一行理由。
const NOTHING_HAPPENED = [
  'MemberExpression[property.name=/^(not|toBeNull|toBeUndefined|toBeFalsy)$/]',
  'CallExpression[callee.property.name=/^to/][arguments.0.value=0]',
  'CallExpression[callee.property.name=/^to/][arguments.0.value=false]',
  'CallExpression[callee.property.name=/^to/][arguments.0.type="ArrayExpression"][arguments.0.elements.length=0]',
].join(', ')

export const testWaitBlocks = [
  block('wall-clock', [`**/*.{test,spec,node-test}.${EXT}`],
    '别写死等多久再断言，机器一忙就红。等它发生：vi.waitFor / expect.poll / 等那件事自己的 Promise；定时器用 vi.useFakeTimers。要证的是「没有发生」，就在上一行写 eslint-disable-next-line test-waits/wall-clock -- 理由。', [
      `${SLEEP} + ExpressionStatement:has(CallExpression[callee.name=/^(expect|assert)$/], CallExpression[callee.object.name="assert"]):not(:has(${NOTHING_HAPPENED}))`,
      `CallExpression[callee.name="act"] ${TIMER}`,
    ], ['src/workbench/timeline/versions/timelineVersionView.test.tsx']), // #2682 正在改这份，合入后删掉这个放行
  block('private-poll', [`**/*.test.${EXT}`],
    '别自己写等待循环。用 vi.waitFor / expect.poll；生产编排用 productionRunTestHelpers 的 waitForProduction；几个进程要同时起跑，等各自报到再放行，别猜一个时刻。', [
      ':matches(FunctionDeclaration, VariableDeclarator)[id.name="waitFor"]',
      `VariableDeclarator[id.name=/deadline/i]:has(${CLOCK})`,
      `BinaryExpression[operator=/^[<>]/]:has(> ${CLOCK}):has(> Identifier[name=/deadline/i])`,
      `:matches(WhileStatement, DoWhileStatement) > .test ${CLOCK}`,
      'TemplateElement[value.raw=/while\\s*\\([^\\n]*(Date|performance)[.]now\\(\\)\\s*[<>]/]',
    ]),
  // Playwright 不等判据返回的 Promise，把它当成真值，第一次就过：docs/lessons/wait-for-function-with-async-predicate-never-waits.md。
  block('async-predicate', [`tests/**/*.${EXT}`, `{src,electron,evals,scripts}/**/*.{test,spec,node-test,walk,e2e}.${EXT}`, `{evals,scripts}/**/*sweep*`],
    'waitForFunction 不等 async 判据，第一次就当成立。改用 expect.poll(async () => page.evaluate(...)).toBe(true)。', [
      'CallExpression[callee.property.name="waitForFunction"][arguments.0.async=true]',
      'CallExpression[callee.property.value="waitForFunction"][arguments.0.async=true]',
    ]),
  block('built-artifact', [`tests/**/*.${EXT}`],
    '测试从源码加载，不 import dist/ 或 dist-electron/：没构建过的机器上它不存在，构建过的机器上它是旧的。',
    importOf('/^([.][.]?[\\u002f\\\\]|[\\u002f\\\\]|file:)(.*[\\u002f\\\\])?dist(-electron)?[\\u002f\\\\]/')),
  block('unit-profiler', [`{src,electron}/**/*.{test,spec}.${EXT}`],
    '单元测试只判结果和工作量，量时间放 tests/perf。', importOf('/^(node:)?inspector([\\u002f]promises)?$/')),
  block('perf-timing', [`{src,electron}/**/*.{perf,performance}.{test,spec}.${EXT}`],
    '单元测试只判结果和工作量，量时间放 tests/perf。', [
      ...importOf('/^(node:)?perf_hooks$/'),
      ...['name', 'value'].flatMap((key) => [
        `MemberExpression[property.${key}="now"]:matches([object.name=/^(performance|Date)$/], [object.property.name=/^(performance|Date)$/])`,
        `MemberExpression[property.${key}=/^(hrtime|cpuUsage)$/][object.name="process"]`,
      ]),
    ]),
]
