# 方向检查：渲染进程生产包带进只给 node 用的依赖（类根因复盘）

触发：#1931（中文断行单一主人）第 4 轮修补（模板触发条件 4）。独立验收第 5 项红：生产构建按 sourcemap 数，渲染包比 origin/main 多出 linkedom 链约 350KB（JS 合计 +438KB raw / +152KB gzip），真正要的 budoux 本体只有约 86KB。本页由没参与前 3 轮的线独立写，实现提交引用它。

**这一处的全图在哪**：表外（`docs/engineering/seams.json` 没有「渲染包依赖组成」这一处）。全图：`vite.config.ts` 的生产构建（Rollup + vite:resolve）与开发服务器预打包（esbuild，`optimizeDeps`）是两套解析；渲染进程经 `src/` 与 `electron/shared/` 的 import 闭包带进 npm 包；包里装了什么，本轮起由 `scripts/check-renderer-bundle-packages.mjs` 对照 `docs/engineering/renderer-bundle-packages.json` 量。

## 0. 一句话根因

渲染包里装了哪些包，从来没有任何一层量过；开发和生产是两个打包器，对同一份 browser 声明认法不同。我们只在开发那边看见症状，就把「包里写了浏览器版」当成了「生产用上了」。

## 1. 归类表：问题 → 直接原因 → 类

| 提交 / 问题 | 直接原因 | 类 |
|---|---|---|
| `6ab2ff96b0`（第 2 轮）开发服务器里所有页面起不来 | budoux 入口 → `module/dom.js` → linkedom（CJS）原样发给浏览器；把 budoux 加进 `optimizeDeps.include`，由 esbuild 按 browser 映射换成 `dom-browser.js` | 依赖的浏览器版本没被选上（只修了开发那一半） |
| `f18cd8db06`（第 3 轮）预打包闭包检查漏扫 | budoux 经 `electron/shared/phraseBoundaries.mjs` 进渲染进程，旧检查只扫 `src/` | `electron/shared` 进渲染进程的代码没人数 |
| 第 3 轮复核判「生产不受影响」 | 只读了 budoux package.json 的 `browser` 字段，没有真构建 | 判断靠读声明，不靠量产物 |
| 验收第 5 项红（本轮起因） | Vite 生产构建只看离导入方最近的 package.json；`budoux/module/package.json` 只写 `{"type":"module"}`，挡住了包根的 `"./module/dom.js": "./module/dom-browser.js"` | 依赖的浏览器版本没被选上（生产那一半），加上渲染包组成没有量具 |
| 第 4 轮补丁版 CI：Mac Package 在 `build:renderer` 的 rendering chunks 一步 OOM（run 49183210529，堆到 2030MB） | 为门岗给全部生产构建开了 `sourcemap: 'hidden'`；macOS runner 的 Node 堆上限约 2GB，生成 sourcemap 把峰值推过上限 | 为量具改了构建选项，却只在大内存的本机量了时间和磁盘，没在最小的那台 runner 上量内存 |

最小复现（只打一个 `import budoux` 的入口，按 sourcemap 数包）证明根因在「最近的 package.json」，不在我们的配置：

| 组 | 做法 | 结果 |
|---|---|---|
| A | 原样（Vite 7.3.5） | linkedom、cssomnom、entities、css-select、domutils、htmlparser2 等全进；用的是 `dom.js` |
| B2 | 删掉 `module/package.json`（最近的变成包根） | 只剩 budoux，用 `dom-browser.js` |
| B1' | 在 `module/package.json` 写上以 module/ 为基准的同一条映射 | 只剩 budoux，用 `dom-browser.js` |
| C | 同一入口改用 esbuild 0.27.7（开发预打包用的）`platform: browser` | 没有 linkedom，用 `dom-browser.js` |
| Vite 8.4.2 | 草稿目录装最新 Vite 重跑 A | linkedom 照样进（rolldown 也按最近的 package.json） |
| D / D2' | 第 2 条路「只导入不带 DOM 的 Parser」；D2' 另在 `module/package.json` 补上包根的 `sideEffects` | D：linkedom 照样进；D2'：linkedom 与 html_processor 都被摇掉，只剩 68KB。说明同一个嵌套文件也挡住了包根的 `sideEffects` 声明 |

另外，深路径导入 `budoux/module/parser.js` 在 node 里报 `ERR_PACKAGE_PATH_NOT_EXPORTED`（exports 只开放 `.` 与 webcomponents）。所以第 2 条路走不通：深路径被 exports 拦住，从入口导入又摇不掉。

## 2. 为什么这一类会一直出现

- **两套解析，只看一边。** 开发服务器（esbuild）认「往上第一个带 browser 字段的 package.json」，生产构建（Vite 的 vite:resolve，`node_modules/vite/dist/node/chunks/config.js:32944` `tryResolveBrowserMapping` → `:32946` `findNearestPackageData`）认「离导入方最近的 package.json」。双包布局（ESM 子目录里放一个只写 type 的 package.json）在两边的结果不一样，症状只在开发那边以「页面起不来」的形式出现。第 2 轮修好了看得见的那一半，看不见的那一半没人去看。
- **产物组成没有量具。** 单测、类型、闭包检查、App 门岗量的都是源码或开发服务器；生产渲染包里装了哪些包、各多大，没有任何一关在数（`scripts/` 里没有，`docs/engineering/perf-scenarios.md` 也不量）。压缩后包名被改写，直接 grep 产物是 0 个，只有 sourcemap 认得出来。
- **复核读声明不读产物。** 第 3 轮看到 package.json 写了 `browser` 就判「生产不受影响」，等于只查「写没写」。
- **给量具加的构建成本没按最弱的机器量。** 第 4 轮为门岗给所有生产构建开 sourcemap，只量了本机的时间和磁盘；macOS runner 堆上限约 2GB，打包构建因此 OOM。本机用 `NODE_OPTIONS=--max-old-space-size=2048` 复现：开 sourcemap 时 `build:renderer` 报 `JavaScript heap out of memory`（退出码 134），不开时完整 `pnpm run build` 通过（峰值常驻内存 2618MiB）。现在 sourcemap 只由 `NOMI_BUNDLE_SOURCEMAP=1` 打开，只有 CI 核心冒烟 empty 格（ubuntu-24.04）那次构建设它；打包、发版、本机构建一律不写，门岗读不到 map 就响亮地红并点名这个变量（单测钉住）。
- 体验铁律 ⑩ ⑪ ⑫：不适用。这是构建产物组成的问题，不涉及意图参数、模型档案入口或点击预期。

## 3. 不改结构的话，接下来会冒出什么（预测，写死）

| 预测 | 怎么验证 |
|---|---|
| 再有一个「包根写 browser 映射、ESM 放在只写 type 的子目录」的依赖进渲染进程，生产包会再次带进它的 node 版本（补丁只修 budoux 这一个包）。已装依赖里同一形状还有 nanoid@3、uuid@11、yaml，目前都不在渲染包里 | 扫描已装依赖（本轮扫了 1484 个包，命中 5 个，只有 budoux 在渲染包里）；进了渲染包，新门岗会把多出来的包点名 |
| 有人改成「只用 `Parser`」来省体积：同一个嵌套文件挡住了 budoux 的 `sideEffects`，html_processor 摇不掉（复现 D 组） | `node scripts/check-renderer-bundle-packages.mjs --why budoux` 字节数不降 |
| `electron/shared` 被渲染进程引用的文件继续把通用依赖带进渲染包。现状：lru-cache 54,894 字节（第一跳 `electron/shared/boundedCache.ts`），zod-to-json-schema 52,780 字节（第一跳 `electron/shared/agentCapabilities/modelVisibleJsonSchema.ts`）。parse5 275,072 字节实测不经 `electron/shared` 进来：链是 `src/workbench/common/NomiMarkdown.tsx` → streamdown → rehype-raw → hast-util-raw → hast-util-from-parse5 → parse5，是 markdown 渲染真在用的；`electron/shared/releaseNotesDigest.ts` 不在生产包里 | `node scripts/check-renderer-bundle-packages.mjs --why <包名>`；这三个本轮不删，已如实记进清单 |

旧案：验收线在 `a1cd83960f` 上的生产构建（带 linkedom 链）对照新清单必红，点名 linkedom 及第一跳 `electron/shared/phraseBoundaries.mjs`。正例：本轮修后的构建必绿。误伤：单包差不到 10KB 判绿（单测钉住）。复查日 2027-01-14：看这一个月清单改了几次、每次 PR 正文有没有写理由、有没有出现「清单外新包」的红被绕过。

## 4. 靶子独立性检查

- 尺子（新门岗）和修法是同一条线写的；但旧案用的是独立验收线的构建产物，判据「包名 + 源码字节」也直接取自打包器自己写的 sourcemap，不是我们推算的。
- 没有「修对了反而掉分」的先例。要说明的是：门岗数的是源码字节（sourcesContent），不是压缩后字节，只当稳定的变化信号；JS 合计的 raw / gzip 另外量。
- 前 3 轮的靶子（开发服务器能起来、闭包检查绿）本身没错，只是量不到生产这一半。本轮补的是靶子，没有往错靶子上补。

## 5. 这一整块归谁（P0）

这一整块：渲染进程生产包按目标环境选依赖里的文件（package.json 的 browser 字段），以及渲染包里实际装了哪些包
归谁：budoux 0.10.5 自己声明的 browser 字段（`node_modules/budoux/package.json:66`），照的是 package.json browser 字段的公认约定（https://github.com/defunctzombie/package-browser-field-spec ：「All paths for browser fields are relative to the package.json file location」）；Vite 只负责照它执行（`resolve.mainFields` 默认含 browser，https://v7.vite.dev/config/shared-options#resolve-mainfields ；包内相对导入的映射在 `node_modules/vite/dist/node/chunks/config.js:32944`）
我们哪里绕开了它：配置上没绕开（`vite.config.ts` 没改 `resolve.mainFields` / `resolve.conditions`）。毛病在包自己的声明：映射写在包根，`module/` 下却另有一份只写 type 的 `node_modules/budoux/module/package.json`，它就是 `module/dom.js` 最近的 package.json（Node 也按最近的 package.json 定包的范围），Vite 按它认映射（`config.js:32946` `findNearestPackageData`），于是包根那条不生效；Vite 8.4.2 实测相同。我们打了补丁 `patches/budoux@0.10.5.patch`，在 `module/package.json` 里补上同一条映射 `"browser": {"./dom.js": "./dom-browser.js"}`，只补这一处；待上游修好后删补丁。我们自己的漏洞是只给开发服务器的预打包补了 budoux（esbuild 认法不同，所以开发是对的），生产构建既没核对，也没人量

出处怎么核的：本会话 Context7 没有加载出来，改用网页读了 browser 字段约定原文、Vite 7 文档（v7.vite.dev，页面标注 v7.3.8）和 vite 仓库 v7.3.8 与 main 分支的 `packages/vite/src/node/plugins/resolve.ts`（认法相同）；上面的行号取自本机安装的 7.3.5 产物。

待换登记：补丁按精确版本 `budoux@0.10.5` 登记在 `package.json` 的 `pnpm.patchedDependencies`（先例 `patches/playwright-core@1.60.0.patch`）。删除时机：budoux 上游把映射写进 `module/package.json`（或去掉这份嵌套文件）并发版后，升级 budoux、同一提交删补丁，以渲染包门岗判绿为准。向上游报问题属于对外发言，由协调问用户。复查日 2027-01-14：看上游有没有修。

## 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只给生产再加 budoux 特例：`resolve.alias` 把 `module/dom.js` 指到 `dom-browser.js`；或把 linkedom 别名成空桩 | 一行 | 会。下一个同形状的包照样漏；空桩属于「拿到再丢」，任务书禁止 | 在我们的配置里手抄第二份映射，包升级改了文件名就悄悄失效 | 否 |
| 换一种做法 | ① 升级 Vite 8.4.2：实测照样漏，不解决。② **`pnpm patch` budoux**：照公认约定，在 `module/package.json` 补上以 `module/` 为基准的同一条映射（复现 B1' 证有效），登记待换；CI 核心冒烟（empty 格）复用同一次构建加渲染包组成门岗。③ 在 `vite.config.ts` 写一个通用解析插件，让嵌套 package.json 无 name 无 browser 时改读包根映射（第 4 轮第一版做过，实测也有效）：没选，它改的是全部渲染依赖的模块解析行为，属于通用能力自写，没有领域约束做理由（P0），而毛病出在 budoux 自己的声明上。④ 向 budoux 上游提：对外发言，交协调问用户 | 补丁一行，按精确版本登记，升级 budoux 时要重新处理；只有 CI 核心冒烟 empty 格（ubuntu-24.04）那次构建设 `NOMI_BUNDLE_SOURCEMAP=1`，多写约 60MB hidden sourcemap、多约 2.5 秒；打包、发版和本机构建不写（不设变量的构建 dist 里 0 个 .map，本机默认堆下 `pnpm run build` 峰值常驻内存 3062MiB，开了是 4207MiB） | budoux 这一处不再出现。别的包同一形状、或别的形状的 node 依赖进渲染包时，由门岗当场点名包名、字节数和第一跳；要不要再打补丁，按包逐个定 | 补丁只动 budoux 一个 json 文件：修前修后逐包对比，除 linkedom 链（含 entities 被它多拉进来的 145KB）和 budoux 自己换文件（-69 字节）外，其余包字节数一个没变；node 侧不读 browser 字段，照旧 | **是（②）**；④ 由协调另定 |
| 删掉 | 最小能删的单位：渲染进程不用 budoux，断词主人退回只用 `Intl.Segmenter` | 删一个依赖 | 这一处不再出现 | 用户看得到的回退：「重\|启」「装\|好」这类拆词回来（方案 ★0 已证 ICU 单用会拆碎）；老用户无数据迁移问题 | 否 |

源头无错与事后扫描的区分：补丁让 budoux 自己的声明变对，生产与开发两套打包器读到的是同一条映射，这一处在源头消灭。门岗是事后扫描，它不能在源头消灭，原因是哪个包进渲染包是 import 图的自然结果，任何一行 import 都可能带进新包，类型和 Schema 都表达不了，只能在产物上数。

## 7. 用户要权衡的核心

用一行登记待换的第三方补丁换掉 350KB 用不上的代码，再让「渲染包里装了什么」从此出现在每个 PR 的 diff 里；代价是升级 budoux 时要处理补丁，以及 CI 核心冒烟里那一次构建多 2.5 秒和一份 sourcemap（打包构建不写）。

## 特征测试清单（动结构前先锁住）

- `scripts/check-renderer-bundle-packages.test.mjs`：旧案（修前 linkedom 链，字节数取自真构建）判红并点名第一跳；正例判绿；单包差不到 10KB 判绿、超过判红（两个方向）；清单过期行判红；CI 里不许 `--write`；构建没开 `NOMI_BUNDLE_SOURCEMAP`（dist 里没有 .map）时命令退出码 1 并点名这个变量，部分 .js 缺 map 也红。
- `scripts/viteOptimizeDeps.test.mjs`：budoux 仍在开发预打包（棘轮要求每个渲染依赖要么预打包、要么进只减不增的冻结清单，默认答案是预打包）。
- `scripts/check-site-orphan-lines.node-test.mjs` 与 `node scripts/check-site-orphan-lines.mjs`：node 侧调用方（`scripts/lib/phraseBreakJudge.mjs`、官网检查）照常工作，断词规则本身不动。
- 真构建核对（不进仓）：修前构建 `--dist` 对照清单判红；修后构建判绿；用真 `vite.config.ts` 只打 `phraseBoundaries.mjs`，产物里是 `dom-browser.js`，算出的断点与 node 直接 import 的逐条一致。
