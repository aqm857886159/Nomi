我是调研线 R-arch-gates-1220，调研做完了。报告文件没写成：运行环境不让子线写报告文件，所以全文附在本条回复里。工具原始输出都在 `<本机路径>`。仓库没有任何改动（`git status` 为 0），没花钱，没起窗口，也没有留下后台任务。

**结论五行**
1. 任务书说 dependency-cruiser 没人跑，这不对：CI 的 Contracts 步骤里，`check:boundaries` 一直在用它按基线拦跨层引用和新出现的循环引用。今天查出 29 条，全在基线内，新增 0 条；30 天的修补 PR 里也没有一个是耦合问题。
2. 30 天合入 250 个修补 PR，架构类里最多的是「同一件事长出第二份」，78 个，占 31%（判据放宽或收紧在 24% 到 35% 之间）；「该用现成却手写」8 个，「多余复杂度」5 个；依赖旧、手写胶水、耦合都是 0。另外 63% 不是架构问题，是走查和测试本身、界面、门岗流程等。
3. 「第二份」现成工具拦不住：拿 10 个这类 PR 修之前的文件跑复制检测 jscpd，按仓库现用的灵敏度一个都没报出来（0/10），调到 40 个 token 也只报出 2/10。原因是两份写法不同、判断相同，不是复制粘贴。这类只能放到动手前的独立审里，先问「这块归谁」。
4. 值得做门岗的有两样：
   - knip 打开 `ignoreExportsUsedInFile` 后报 683 条，其中 100 条是图标别名造成的误报，约 15%。11-24 清过一轮，26 天又长回大约 440 条（这是推断）。
   - 复杂度超过 50 的函数，30 天从 61 个涨到 83 个。修补热点文件里这类函数的命中率是全体的 5.8 倍；抽样中约 4 成只是平铺的取值，不算真复杂。

   依赖方面有 104 个落后、31 个落后大版本，Electron 43 预计 2027-01-05 停止支持。这件事适合交给机器人开升级 PR，不适合做门岗。
5. 自写的检查几乎都删不掉，它们问的是现成工具不回答的问题。能删的只有两样：只出报告的 `dead-code:report`，和隔几周跑一次的人工普查清理。另外，登记表和基线文件本身就是修补热点：`self-written.json`、`eslint-suppressions.json` 30 天里各被 14 个修补 PR 改过。

**推荐门岗清单（一句话）**：knip 升到 6.55 以上、修好别名配置后用自带的 suppressions 冻住存量，进 Contracts 当门岗；ESLint 复杂度超过 50 用现有的 `eslint-suppressions.json` 冻住存量当门岗，超过 30 只进报告；dependency-cruiser 保持现状；jscpd 只出周报；依赖新旧交给 Dependabot 开 PR、Electron 单独一组、不做门岗；「第二份」放到动手前的独立审。

**需要你拍板的三件事**：
1. Electron 43 还有 16 天停止支持，升到 45 是发版级别的改动。
2. 推荐用 Dependabot：只需在仓库里加一个文件。Renovate 要在用户账号上装 GitHub App，属于要用户本人账号的事。
3. 复杂度门岗每月大约会多出 10 次「拆函数或申请签字」，是否接受。

---

## 报告全文

### 0. 环境与口径
- **在哪跑的**：coord-main 的 `f7dff50f6`。它比 origin/main `939355738` 多 2 个只改文档的提交，`src` 和 `electron` 两个目录完全一样。跑的时候机器负载在 12 到 25 之间，下面的耗时都是这个负载下的。
- **修补 PR 怎么算**：标题以 fix 或「修」开头，或分支名以 `fix/` 开头，并且在 11-20 以后合入，共 250 个。另外从带「系统改进」节的非修补 PR 里挑了 45 个架构修补，单独记为「extra」。
- **热点里的「fix 提交」**：535 个不是合并提交的修补提交，其中 519 个对上了所属 PR。

### 1. 修补 PR 按根因归类
**判据**：读每个 PR 写「本该在哪一步拦住」的那一段。凡是把问题归到「同一件事在两处以上各自做、另抄了一份、或者开了旁路写口」的，记为 C，走查和测试里多出来的副本也算。凡是 SDK、库或框架已有能力却没用的，记为 D。

| 类 | 修补 PR（共 250） | 占比 | 代表 PR | 加上 extra（共 295） |
|---|---:|---:|---|---:|
| A 依赖版本旧 | 0 | 0% | extra 里有：#1907（@xyflow 从 12 升到 13）、#1901、#1751（pi 升级） | 3 |
| B 手写胶水 | 0 | 0% | extra 里有：#2049 | 1 |
| C 第二份 | 78 | 31.2% | #1972 一个价格有两个主人；#2026 四处各抄了一份空地算式；#1584 两个宿主各拍了一份模型表 | 100 |
| D 该用现成却手写 | 8 | 3.2% | #1936 自己写暂停，没用 R3F 的 `frameloop=demand`；#1791 手写的推理档位表比 pi 的少；#2034 没打开 MCP SDK 的 `listChanged` | 19 |
| E 多余复杂度 | 5 | 2.0% | #2071 查价 fallback；#1638 猜测性重试；#1560 | 10 |
| F 耦合 | 0 | 0% | extra 里有：#1641、#1729、#1890 | 3 |
| G 其他 | 158 | 63.2% | 走查和测试本身 56、界面 33、门岗与流程本身 28、状态时序 16、协议与模型事实 10、错误分类 6、性能 5、混合 4 | 158 |
| U 判不了 | 1 | 0.4% | #1853 | 1 |

- **C 为什么是一个范围**：初版只按标题和正文明说的情况标，是 61 个（24%）；把根因段里明写的 17 个改标后是 78 个（31%）；如果把只在修法里顺带提到「收成一份」的也算上，约 87 个（35%）。78 个里有 13 个是走查或测试自己多抄的一份。
- **一致率**：随机抽 20 个重新盲判，19 个和原标一致。唯一不一致的 #2027 已从「判不了」改成 D。要说明这是同一个判断者前后对比，不是两个人互审。
- **A 和 B 在修补 PR 里为 0**：这两类问题都是在计划好的重构批次里处理的（#1645 到 #1657 的「7 大替换」、几次 pi 升级、#1907），所以修补 PR 里看不到。
- 明细在 `classify-v2.tsv`。

### 2. 热点：30 天里被修补提交改过 3 次以上的文件
共 585 个文件，其中 392 个被 3 个以上不同的 PR 改过，产品代码 206 个。前 20 名见 `hotspot-table.md`，前几名是：

| 文件 | 修补提交数 | 涉及 PR 数 | 备注 |
|---|---:|---:|---|
| `src/i18n/locales/generationCommon.ts` | 23 | 19 | |
| `marketing/data/page-dates.json` | 20 | 13 | |
| `docs/engineering/self-written.json` | 15 | 14 | |
| `eslint-suppressions.json` | 15 | 14 | |
| `scripts/pre-push-scan-guards.mjs` | 14 | 12 | |
| `GenerationCanvasReactFlow.tsx` | 13 | 8 | 牵涉 9 个概念 |
| `generationRunController.ts` | 12 | 11 | 复杂度 90 |
| `scripts/file-size-baseline.json` | 11 | 9 | 已被 #1909 删除 |
| `AgentPanelV4Panel.tsx` | 11 | 6 | 复杂度 61 |
| `appIntegrationCanvasShot.ts` | 10 | 9 | 复杂度 55 |

- **前 20 名里 12 个不是产品代码**：10 个是登记表、基线、门岗脚本或测试，2 个是官网文件。登记和基线这类共享文件在并行开发时经常互相冲突，反复被修。#1909 把体积基线改成按 merge-base 现算之后，这个热点就消失了。
- **哪个工具能指出「以后还会反复修」的文件**（只看产品代码，对比热点文件和全部文件里被工具命中的比例）：

| 工具与阈值 | 热点文件命中 | 全部文件命中 | 倍数 |
|---|---:|---:|---:|
| 复杂度 >15 | 58.7% | 22.9% | 2.6 |
| 复杂度 >30 | 29.1% | 7.8% | 3.7 |
| 复杂度 >50 | 14.1% | 2.4% | 5.8 |
| jscpd | 6.3% | 4.2% | 区分不出 |
| knip | 28.2% | 23.8% | 区分不出 |

只有复杂度能提前指出将来要反复修的文件。

### 3. 五样工具在 main 上实跑，每样抽 10 条亲自看

| 工具 | 耗时 | 命中 | 抽 10 条的结果 |
|---|---:|---|---|
| knip 6.45.1，默认配置 | 7 秒 | 没人用的导出 1186 条、没人用的类型 670 条，加上少量其他类 | 3 条确实没人引用（`RuntimeActivityEvent`、`IconCylinder`、渲染层的 `clearModelCatalogVendorApiKey`）；5 条只在本文件用、导出是多余的；2 条从汇总文件转出后没人用；说错的 0 条 |
| knip，打开 `ignoreExportsUsedInFile` | 4 秒 | 683 条 | 5 条真死或冗余（`PROVIDER_KINDS`、`SingleShotObservationLifecycle`、`CANVAS_BOTTOM_DOCK_ATTR`、两个 `*StoreLifetime`）；2 条汇总文件转出；1 条只有测试在用；2 条误报（`IconFolder`、`IconListCheck`） |
| dependency-cruiser 18.2.0 | 13 秒 | 29 条，和基线一致 | 全部是已冻结的存量，大多是只引用类型 |
| jscpd@4，min-tokens 70 | 67 秒（不含首次下载） | 888 处克隆，其中 744 处两边都是测试代码，产品代码 141 处 | 6 处值得合并，2 处是轻量样板代码，2 处误报（一个是生成文件，一个是骨骼 json） |
| ESLint complexity | 60 秒 | 超过 15 的产品代码函数 1128 个，超过 30 的 298 个，超过 50 的 82 个 | 超过 15 的约 7 成误报；超过 30 和超过 50 的各是 6 个真该拆、4 个只是平铺取值 |
| pnpm outdated | 4 秒 | 104 个落后，其中 31 个落后大版本；没有已弃用的包 | 8 个是低风险的真落后；`@radix-ui/react-switch` 应该删而不是升；`undici` 6.19.8 被精确钉住，需要核实原因 |

**knip 补充**
- **误报主要来自图标别名**：`vite.config.ts:226` 把 `@tabler/icons-react` 指到了 `src/vendor/tablerIcons.ts`，knip 不认这个别名。683 条里有 180 条落在这个文件上，其中 100 条其实在产品代码里通过别名在用（误报约 15%），另外 80 条确实没人用。我在临时配置里试过 knip 的 `paths` 映射，结果还是 683 条，没修好。要修只能开 vite 插件，或者单独处理这个文件。所以「修完配置后误报更低」是推断。
- **小类别**：
  - 没人用的文件 2 个：`providerAdapterContract.ts` 是真的；`mcpNodeLauncher.ts` 是没登记的入口，误报。
  - 没人用的开发依赖 6 个：`@radix-ui/react-switch` 是真的，另外 5 个是配置没写全导致的误报。
  - 没列出的依赖 5 个：都是真的，属于幽灵依赖。
  - 解析不了的导入 24 个文件：`lab-analyze.ts`、`lab-onboard.ts` 两个是真的死脚本，另外 22 个是走查里的 Vite URL 写法等，误报。
  - 没列出的二进制 29 个：都是系统程序，全部误报。
- **会长回来**：11-24 人工清理后大约剩 1414 条（推断：用 #1640 当时的实测数减去 #1646、#1647 两次删掉的数，而且前后用的 knip 版本不同）。今天用同一份 `knip.json` 测出 1856 条，等于 26 天涨了大约 442 条（+31%）。

**dependency-cruiser 补充**：`check:boundaries` 调它的 cruise 接口，按逐条身份和 `boundaries-baseline.json` 对比，新增或消失都会报红，所以能自动收紧。它自带的 `--ignore-known` 不会对消失的条目报红。#1744 已经用它和 ESLint 接管并删掉了 9 道自写门岗。

**jscpd 补充**
- **能不能拦住「第二份」**：拿 #2026、#2020、#1971、#2037、#1584、#1795、#2066、#1687、#1668、#2004 这 10 个 PR，在合并前的父提交上跑它们改过的文件。70 token 时 0/10；40 token 时 2/10，报出的是 #1971 的锚点判定和 #1584 的模型表。
- **按普查口径**（产品代码，至少 12 行、90 token）：现在 27 处、629 行（占 0.11%），#1639 修完时是 21 处、330 行。产品代码里的复制粘贴不是主要问题。

**复杂度补充**
- **主要来源**：改用 `variant: "modified"` 之后，超过 15 的只从 1128 个降到 1106 个，说明复杂度主要来自 `&&`、`??`、三元表达式和可选链，而不是 switch。嵌套超过 4 层的只有 68 处，真正深嵌套的很少。
- **30 天增量**：用只开复杂度规则的同一份配置，分别跑 11-18 的 `48ad810e8` 和今天的代码，数字和上表差 1 是因为配置不同：
  - 超过 30：235 个变成 299 个，新出现 90 个，其中 83 个在以前干净的文件里。
  - 超过 50：61 个变成 83 个，新出现 27 个，其中 25 个在以前干净的文件里。
- **基线可以直接用现成的**：仓库已经在用 ESLint 自带的批量抑制文件 `eslint-suppressions.json`。新增违规照样报红；修掉之后多余的抑制条目也会让检查失败，天然只减不增。

**依赖新旧补充**
- **核心依赖**：
  - `electron` 装的是 43.4.1，最新 45.8.2。按 [Electron 排期](https://releases.electronjs.org/schedule)，43 预计 2027-01-05 停止支持；官方只支持最新 3 个稳定版本（[支持周期](https://www.electronjs.org/docs/latest/tutorial/electron-timelines)）。
  - `vite` 7 → 8、`zustand` 4 → 5、`tailwindcss` 3 → 4（升 4 是技术栈决定）都落后大版本。
  - `react` 落后一个补丁版本，`@xyflow/react` 和 `pi-*` 已是最新。
- **这一项为什么不能做门岗**：结果随上游发版每天在变，跟 PR 本身无关。
- **与 `check:supply-chain-pins` 的关系**：它管的是运行时才下载的二进制和权重文件，Dependabot 看不到这些，所以两者不重叠。

### 4. 每一类问题能用什么工具拦

| 类 | 工具 | 能拦到什么程度 |
|---|---|---|
| C 第二份 | 没有 | 拦不住。jscpd 0/10；AFFiNE 用的 sonarjs `no-identical-functions` 也只比较同一文件内的函数。只能靠动手前的独立审，加上 concept-owners 登记 |
| D 该用现成却手写 | 没有通用的 | 已知的写法可以用 `no-restricted-*` 规则禁掉，没见过的写法拦不住；framework-boundary 只覆盖登记过的框架 |
| E 多余复杂度 | complexity、knip | 部分。上帝函数和死代码能拦，「猜测性的分支」是语义问题，拦不住 |
| F 耦合 | dependency-cruiser | 已经在拦，30 天修补 PR 里是 0 |
| A 依赖旧 | Dependabot | 只能提醒，不能当门岗 |
| B 手写胶水 | framework-surface（自写） | 部分 |
| G 其他 | 不归这些工具管 | 靠走查、验收、派工 |

### 5. 同类开源项目的做法（都是一手配置）
- **Signal Desktop**（Electron 45.8.0 + React 19.3.0）：
  - knip 6.49.0 在 CI 的 lint 任务里当门岗，默认模式和 production 模式都跑，配置了 `treatConfigHintsAsErrors: true`，production 模式开了 `ignoreExportsUsedInFile`，个别符号用 `@knipignore` 标签豁免。不留基线：存量先清零，之后逐个符号豁免。
  - Dependabot 每天跑，但只放行 electron。
  - 出处：[ci.yml](https://github.com/signalapp/Signal-Desktop/blob/main/.github/workflows/ci.yml)、[knip.js](https://github.com/signalapp/Signal-Desktop/blob/main/knip.js)、[lintKnip.mts](https://github.com/signalapp/Signal-Desktop/blob/main/scripts/lintKnip.mts)、[dependabot.yml](https://github.com/signalapp/Signal-Desktop/blob/main/.github/dependabot.yml)
- **AFFiNE**（Electron ^43.8.3）：
  - oxlint 在 CI 里以 error 级别开 `import/no-cycle`（忽略只引用类型的情况），以及 sonarjs 的 no-identical-functions、no-duplicated-branches，没开复杂度规则。
  - Renovate 把非大版本更新合成一个 PR。
  - 出处：[.oxlintrc.json](https://github.com/toeverything/AFFiNE/blob/canary/.oxlintrc.json)、[build-test.yml](https://github.com/toeverything/AFFiNE/blob/canary/.github/workflows/build-test.yml)、[renovate.json](https://github.com/toeverything/AFFiNE/blob/canary/.github/renovate.json)
- **Joplin**：
  - Renovate 设了冷却期（大版本 200 天、小版本 120 天、补丁 90 天），同时最多 4 个 PR，自动合并。
  - 用 madge 查循环依赖，只是 warning 级别的脚本；推断它不在 CI 里跑。
  - 出处：[renovate.json5](https://github.com/laurent22/joplin/blob/dev/renovate.json5)、[package.json](https://github.com/laurent22/joplin/blob/dev/package.json)
- **三家共同点**：都没有把复制检测或复杂度阈值当门岗；一家把 knip 当门岗；都用机器人管依赖。

### 6. 推荐门岗清单

| 工具 | 门岗还是报告 | 怎么保证只减不增 | 放在 CI 哪里 | 预计误报 | 能删掉的自写部分 |
|---|---|---|---|---|---|
| knip | 门岗 | 升到 6.55.0 以上（[发版说明](https://github.com/webpro-nl/knip/releases/tag/knip%406.55.0)，[批量抑制文档](https://knip.dev/features/bulk-suppressions)），用 `--suppress-all` 冻住存量，CI 里跑 `--check-suppressions`。冻之前先修配置：开 `ignoreExportsUsedInFile`、处理图标别名、补 `mcpNodeLauncher` 入口、补 3 个 ignoreDependencies、加 `--exclude binaries` | Contracts，约 7 秒 | 实测别名误报约 15%，修完配置后估计不到 5%（推断） | `dead-code:report`，以及 Q-smell 那样的人工死代码普查 |
| dependency-cruiser | 门岗（保持现状） | 现在已经是新增或消失都报红 | Contracts（已在） | 0 | 不删 |
| ESLint complexity | 超过 50 当门岗，超过 30 只出报告 | 设 `complexity: ["error", 50]`，再用 `--suppress-rule complexity` 冻住现有 82 个，写进 `eslint-suppressions.json`（已有协调签字流程） | Contracts 的 `lint:ci`，几乎不增加时间 | 每月约 25 次新触发，其中约 4 成是平铺取值，也就是每月约 10 次需要拆函数或申请签字 | 无 |
| jscpd | 周报 | 只看产品代码里跨文件的克隆，排除生成文件和 json | 周会或夜跑 | 10 条里 2 条误报，对「第二份」0/10 | 无 |
| Dependabot | 机器人开 PR | 小版本和补丁按周合成一组，大版本单独开，electron 单独一组 | 不进 CI | — | 不删 supply-chain-pins |

- **代价**：会多一个共享的 `.knip-suppressions.json`，和 `eslint-suppressions.json` 一样容易在并行 PR 间冲突。也可以自写「merge-base 现算差集」来避免，但这违背 P0。我推荐先用现成的 suppressions，遇到冲突就重新生成。
- **门岗管不到的**：「第二份」（占 31%）和「其他」（占 63%）没有任何工具能在 PR 上拦住，只能靠动手前的独立审（设计卡 P5 ②③「这块归谁」）以及走查和验收。

### 7. 哪些是验证过的
- **已验证**：
  - 五样工具的实跑数字和全部抽样（逐条读了代码或 grep 过）；
  - jscpd 对「第二份」的检出测试；
  - 复杂度 30 天增量、knip 打开 `ignoreExportsUsedInFile` 后的效果、图标别名误报的数量；
  - knip `paths` 映射无效；
  - 同类项目的配置原文、Electron 排期、knip 和 ESLint 抑制机制的文档。
- **推断**：
  - knip 26 天长回约 442 条（基数是推算的，前后 knip 版本也不同）；
  - knip 修完配置后的误报率；
  - Joplin 不在 CI 里跑 madge；
  - 复杂度门岗每月触发次数。
- **局限**：
  - 分类是同一个人判的，19/20 是自己和自己比；
  - jscpd 检出测试只跑了 PR 改过的文件；
  - 复杂度增量按「文件 + 函数名」配对，函数改名会被算成一增一减；
  - 有 16 个修补提交没对上 PR。

### 8. 产物
都在 `<本机路径>`：
- **分类**：`classify-v2.tsv`（终版）、`classify.tsv`、`rejudge-pick.tsv`、`fix-prs.json`、`extra-prs.json`
- **热点**：`hotspot-table.md`（标签已修正）、`hotspots-with-pr.json`、`hotspots.json`、`commit-pr.txt`
- **工具原始输出**：`knip.out`、`knip-iuf.json`、`knip-iuf-alias-out.json`、`depcruise.out`、`jscpd/`、`jscpd-census-scope/`、`eslint-complexity.json`、`eslint-complexity-modified.json`、`cx30-old.json`、`cx30-new.json`、`outdated.out`、`tool-runs.log`
- **抽样**：`samples.json`、`jscpd-prod-sample.json`、`complexity-gt30-sample.json`、`knip-iuf-sample.txt`
- **jscpd 检出测试**：`c-test/<PR号>/`

如果需要报告落成文件，由协调把上面的全文写进 `REPORT.md`。