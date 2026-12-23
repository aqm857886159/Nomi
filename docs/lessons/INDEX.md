# 教训库 — 本仓踩过的坑，一条一个文件

> **这是什么**：Nomi 开发过程中真实踩过、并且**换个人换台机器还会再踩**的坑。每条是一次事故的疤：结论、当时为什么会踩、下次怎么避。
>
> **谁读**：接手本仓任何工作的人或执行体（Claude / Codex / 协作者）。动手前不必通读——**按触发场景查**：写走查查 A 区、判测试红绿查 B 区、动分支/合并查 C 区、排查线上/平台故障查 D 区、做产品判断查 E 区。
>
> **和 `CLAUDE.md` 的分工**：`CLAUDE.md` 是**永远相关**的原则（原则 + 少数常驻规则），必须每轮加载；本目录是**触发才查**的具体坑，可以有很多条、可以过期作废。原则升进 CLAUDE.md，细节留这里。规则详解在 [`../engineering-rules.md`](../engineering-rules.md)，编排纪律在 [`../engineering/agent-orchestration-playbook.md`](../engineering/agent-orchestration-playbook.md)。

## 维护纪律

- **真相源在这里**（2026-09-02 用户拍板）。本机 `.claude` 记忆里对应的文件已缩成一行指针，改教训**只改本目录**，不要在别处重写一份——本仓已因「两份手工维护」漂过 10 天（`CLAUDE.md` / `AGENTS.md` 双双取名 R17）。
- **一条一个文件**，文件名 = kebab-case 结论式短句（`expect-absent-passes-too-early`），不带日期前缀——日期写在文件头，文件名要能被 grep 到。
- **新增一条就在本索引挂一行**（格式：`- [标题](<slug>.md) — 触发场景钩子`，写成真链接）。索引是入口，孤儿文件等于不存在。
- **过期了就标，不要静默留着**：结论被推翻 → 头部状态改 `⛔ 已反转`，正文保留「当初为什么误判」（误判过程本身是教训）；已被门岗/代码结构消化 → 标 `✅ 已固化`，写清由哪个门岗接管。**删除只在这条彻底不再可能发生时**。
- **不进本目录的三类**：① 战况快照 / 路线图（几天就过期，属 `docs/plan` 或 `docs/DELIVERY-LEDGER.md`）；② 本机环境与个人账号偏好（属本机记忆）；③ 当前架构事实（属 [`../ARCHITECTURE-NOW.md`](../ARCHITECTURE-NOW.md)）。

## 规则编号映射

> 本目录的历史教训里写的是**当时的**编号，一律**不改**（改了就成了改历史）。碰到旧号去 [`../engineering/rules.json`](../engineering/rules.json)（视图 `rules.md`）里按 `aliases` 查：旧号都写在新规则的 aliases 里。

## 文件格式

```markdown
# <一句话结论式标题>

> 📎 教训 · 首次记录 <YYYY-MM-DD> · 状态：现行 / ✅ 已固化 / ⛔ 已反转
> **触发场景**：<读到什么信号时该翻这条>

**结论**：<一两句，可直接照做>

**为什么会踩**：<机制与根因，带 file:line / 命令 / PR 号等硬证据>

**怎么用**：
- <可执行的检查动作，不是态度呼吁>

**出处**：<PR / commit / 实测命令 / 文档链接>
```

---

## A. 走查与体验验证（Playwright / Electron 真机）

- [合成夹具永远走不到真实素材那条路](2026-09-14-real-media-first-run-exposed-import-and-open-time.md) — 画布/性能/导入/导出测试全绿、用户第一次拿真素材就卡死或导不进来时读；附夹具与真素材的量级对照 + 门岗 `check:real-media-fixture`
- [打包成功不证明包来自当前源码](package-only-is-not-a-source-build.md) — 切分支、合并、修代码后打包验收，必须核验两份构建戳
- [出厂配置只能在**产物**上验](shipped-config-must-be-verified-on-the-artifact.md) — 随包发出去的端点/令牌/默认地址；只读 `process.env` 在装机版里等于没配，四道绿灯一起骗人
- [测 Agent 不用各种 prompt 打它、走查靠灌状态 = 测不出东西](agent-tests-must-be-prompt-driven-and-human-path.md) — 写验收走查/派走查任务书前先读；执行版在 `docs/engineering/acceptance-walkthrough-doctrine.md`

- [UA 默认样式泄漏是一类问题，但蓝框未必来自 UA](ua-default-style-leaks-are-a-class.md) — 输入框点击厚环；先查计算样式，再按文本/非文本控件在全局边界治理

- [删旧实现里的一道门之前，先问它在保证什么](migration-parity-needs-user-behavior.md) — 磁吸带子的「选中才出」不是实现细节，它保证的是「卡片之间的连线永远点得到」；删门前先把那条保证写成断言并验它会红
- [跑批渲染必须一格一个浏览上下文，复用同一个到第 34 次就再也起不来](one-browser-context-per-render-or-the-batch-dies-midway.md) — 前几十格都好、从某一格起 `waitForFunction` 恒超时，而单独 `ONLY=` 跑那一格完全正常
- [不在任何 CI 链里的走查会一批腐烂，而腐烂的走查会把真 bug 一起藏起来](unwired-walks-rot-as-a-batch.md) — 某个面多条走查同时红、要判「产品回归还是走查过期」时读；21 层过期里藏着 1 个真回归，附四条死法对照表与落盘取证法
- [走查断言必须有真信号](walkthrough-assertions-need-a-real-signal.md) — 写/改走查前必读：用 `tests/ux/_assert.mjs`，假绿是框架缺陷不是手滑
- [走查取点只信真实光标到位后的那一次](walkthrough-geometry-must-reverify-under-the-real-cursor.md) — stage 一变窄「点空白被磁性 + 吃掉 / 框选 autoPan 永不安定 / 连线点中心被卡拦」一起来；判据是白名单（最顶层元素就是 pane），单一 owner `tests/ux/_canvasHit.mjs`
- [`waitForFunction` 配 async 判据 = 一个从不等待的等待](wait-for-function-with-async-predicate-never-waits.md) — 判据里有 `await` 就等于没等：Promise 被当 truthy，0ms 返回 null；下游那句 `Cannot read properties of null` 长得像业务 bug。换 `expect.poll`
- [「Execution context was destroyed」不一定是导航](execution-context-destroyed-is-not-always-a-navigation.md) — 主进程 `app.evaluate` / `browserWindow` 偶发报这句时读：先抓原始协议消息，原文常是 `Promise was collected`（主进程忙时结果被 GC 收掉），已由 Playwright 补丁 + 类回归测试固化
- [expectAbsent 会通过得太早](expect-absent-passes-too-early.md) — 「元素不存在」断言在计数本来就是 0 时首次采样即过
- [gates 全绿 ≠ 走查真的跑过](gates-green-does-not-mean-walkthrough-ran.md) — `check:walkthroughs` 是静态检查；旧截图不会自动失效
- [hook 指向的技能可以根本不存在，而且没有任何东西会发现](hook-pointed-at-a-skill-that-never-existed.md) — 「我们明明有规则为什么没照做」；任何 hook/文档说「走 XX 技能」时先 ls 那个文件；.claude/* 是 gitignore 的本机数据、技能没有仓内真相源也没门岗
- [门岗说「机器超载」，其实是页面自己崩了](gate-blames-environment-for-a-page-error.md) — 任何「等不到 ready / 预热超时」的失败，尤其它还贴了 load 数字时；先开页面看控制台再谈环境，curl 一下就能分开「服务器起没起」和「页面崩没崩」
- [「先查别人」要查两层：open PR 之外还有已合入 main 的](check-merged-main-not-just-open-prs.md) — 动手修红之前；gh pr list 查不到已经合进 main、只是你没 fetch 的那条修复；同一晚躲过一次、没躲过一次，代价是造了一份并行版
- [typecheck 绿 ≠ 构建绿：图标白名单 barrel 只在构建期生效](typecheck-green-does-not-mean-build-green.md) — 新加 Tabler 图标；src/vendor/tablerIcons.ts 只有 252 个，typecheck 解析真包、构建解析 barrel，两者看的不是同一份模块图
- [设计实验室基线全绿 ≠ 那套组件能接线](design-lab-baselines-green-does-not-mean-wirable.md) — 接手「已落基线、只差接线」的组件前先查两条：有没有回调 props、`src/` 里有没有非 devlab 的 importer；顺带附「换 UI 先数 DOM 测试锚点」的量法
- [修过期走查先打探针，别读源码猜选择器](walkthrough-repair-probe-first.md) — 附画布 composer 已验证锚点与三个坑
- [走查里别用 `win.reload()`](walkthrough-no-win-reload.md) — 原地刷新后活动项目恒 null，面板静默空掉，像极了真 bug
- [走查默认跑隔离 profile，不是真实资料库](walkthrough-default-profile-is-isolated.md) — 要写真库得 `isolate:false`
- [隔离实例的 key/设置组装五坑](iso-walkthrough-key-seeding-traps.md) — `hasApiKey=false` 不证解密失败；别手拷设置文件；Windows 上钥匙是 userData 的 `Local State`，目录备份也带密文（owner `tests/ux/_realProfile.mjs`）
- [走查里种供应商：渲染层 bridge 种不出「能用」的那一家](walkthrough-cannot-seed-a-vendor-through-the-renderer.md) — 三个 sanitize 一律按下 `enabled`；「没钥匙 ⇒ 0 个可用」会以 `vendor_disabled` 的理由假绿，要逐字断言 reason
- [断言计算色：别比字面串、翻主题先等 transition](walkthrough-computed-color-asserts.md) — oklch 序列化 + 插值帧两坑
- [一个死选择器同时造假红和假绿](dead-selector-lies-both-ways.md) — 找到一处失效锚点就 grep 它的全部用法
- [按「位置」认对象的锚点，多一个兄弟就变成掷硬币](positional-anchor-breaks-when-a-sibling-appears.md) — `.first()` 不会报错，只会安静指错；失败顶着下游的名字出现，加超时永远修不好
- [GitHub Windows runner 把窗口夹到下限](gh-windows-runner-clamps-window-to-minimum.md) — 「只有 Windows 红」的头号原因，先反推 stage 尺寸
- [功能落地后要做体验测试并记情绪摩擦日志](experiential-qa-emotion-log.md) — 截图审查要问「舒服吗」，不只问「在不在」
- [断言前先证明你在你以为的现场](assert-you-are-in-the-situation-you-claim.md) — 注入的 meta 会被归一，两种假绿看起来都和真绿一样
- [带状态的 UI 元素要立双层一致性合同](stateful-ui-needs-two-layer-conformance-contract.md) — 设计断言 + 功能承诺三层验证，专防装饰性 UI（`deviated` 恒 false 前科）
- [弹层被祖先 overflow 裁掉时三样证据同时失明](overlay-clipped-by-ancestor-overflow.md) — 浮层走查必查：`toBeVisible` / rect / 「点得动」全绿也可能用户点不到，改用 `expectOverlayReachable`

- [固定等待三连坑](fixed-station-waits-three-incidents.md) — 视频、审批、点击统一用状态判据与预算上限；R18 拦固定等待
- [付费验收挂住时，第一步是截图，不是读日志](paid-acceptance-hang-screenshot-before-logs.md) — 「等上游」和「屏幕上有个框在等人点」在日志里长得一样；四个付费 e2e 因不铸 grant 长期默认 SKIP 也是同一类盲区

- [Windows 笔记本的真实可用画布是 1280×720](windows-laptops-are-1280x720.md) — 改浮框 / 停靠物 / 面板位置前；1920×1080@150% = 1280×720，面板全开时生成钮会被画面小窗盖住，用 elementFromPoint 验可点
- [判定「这段从没生效过」之前，先顺着效果找一遍所有来源](dead-code-verdict-must-trace-the-effect.md) — 以「main 上没生效」为由删代码或说服用户改拍板之前；按效果（如 requestCanvasFit）数门，别只看要删的那个调用者
## B. 测试与 CI 的红绿判读

- [本机视觉变化要与同机渲染的源码基准比较](compare-local-visuals-on-the-same-machine.md) — 主分支在开发机大量像素不符、异机字形差异与本机随机格

- [CI 的 E2E 链是串行 fail-fast，本地 gates 一条都不含——push 前先本地跑完整条链](ci-e2e-is-fail-fast-so-run-the-whole-chain-locally-before-push.md) — ✅ 已固化（`pnpm run test:e2e:ci-chain` + CI 汇总步 + 正文现取）；连红几轮但每轮红的是不同走查 = 发现被串行化，不是没到根因
- [Release-critical 旅程必须一轮收齐失败](release-critical-must-collect-all-failures.md) — RC 的 Electron/MCP/性能链串行但不中断，最后统一判定并上传证据；防止一轮只暴露第一条红
- [启动器默认值不能覆盖调用配置](launcher-defaults-must-not-override-env.md) — GUI 已起但 MCP resources/list 超时：先打印双方 capabilityDir；默认派生只能在显式参数与 env 都未配置时发生。
- [超时被放弃的用例还在后台跑完，把任务和半初始化模块留给下一个用例](timed-out-tests-keep-running-and-poison-the-next-one.md) — ✅ 已固化（ESLint 测试文件规则 `shortenedTimeoutSelectors` + `tests/setup/inflightWork.ts`）；第一个用例超时、后面一串报「已有任务在进行」/「is not a function」，单跑全绿时读
- [测试目录必须等资源真正关闭后再删](fixture-teardown-must-await-resource-owners.md) — node:test 红后挂死、临时目录 ENOTEMPTY、kill-only 清理。
- [停掉一个 agent ≠ 现场清空：子 agent 还在写、哨兵还在跑](stopping-an-agent-leaves-children-and-sentinels.md) — B · TaskStop 只停一个；先 ListAgents 停子 agent，再 pgrep 杀 until 循环，证明无写入后才派接力写手

- [管道跑测试会吞掉退出码](piped-test-runs-mask-exit-codes.md) — `| tail` 的 exit 0 是 tail 的；错的 reporter 名会「全绿」通过
- [门岗对它看不见的东西永远是绿的](a-gate-is-green-on-what-it-cannot-see.md) — 门岗说「通过」前先确认要查的东西在它扫描范围里；文件夹样张曾整片逃过契约门岗
- [接框架与外部契约的几次学费](framework-and-external-contract-lessons.md) — 接框架 / SDK、对接外部格式或供应商 API、断言某工具不支持某能力、给安全关键依赖设计可选成员时翻
- [测试文件不进主 typecheck](tests-are-not-typechecked.md) — 已由 `check:test-types` 接管，但 `pnpm typecheck` 仍看不见测试
- [判测试翻红前先查别的 worktree](flaky-test-check-other-worktrees-first.md) — 并行 suite 能把耗时放大 40x，和真 flake 长得一样
- [写在规则里的分档，没人把它接到本机入口上](local-gates-ran-full-suite-and-jammed-the-machine-lock.md) — ✅ 已固化；`pnpm run gates` 排队十几分钟、9 棵树抢一把锁时读；判据存在 ≠ 判据被调用，改验证策略先 grep 全部调用点
- [并行会话各跑各的 gates 会把机器压进 swap](parallel-gates-thrash-the-machine.md) — ✅ 已由 `vitest-fair-share` 接管；判超时红灯前先看 load 与 `sys%`，sys>15% 时超时红灯不作数
- [门岗只能下它真拿到证据的那个结论](gate-verdict-must-be-backed-by-evidence.md) — ✅ 已固化；门岗指的证据文件根本不存在（让你看差异图但一张都没有）= 红的是工具不是你的改动
- [productionRun 这类 flake 的分腿处置](production-run-tests-are-flaky.md) — 验修复用 `git cat-file` 看代码，别看 PR 状态
- [复现竞态必须有阳性对照](race-repro-needs-positive-control.md) — 没阳性对照的绿灯不作数；「换平台才能复现」多半是仪器没 power
- [性能预算在 macOS 校准却在 Linux CI 执行 → 假回归](canvas-perf-budget-calibrated-on-macos-fails-on-linux.md) — 别改预算挤 PR，那是治症状
- [Canvas Performance 红了：先看它红在哪一条判据](canvas-perf-red-read-which-assertion-failed.md) — 上一条的**前置步骤**：2026-09-05 那次红预算全绿，真凶是框选手势跑进 React Flow 自动平移带（按帧积分）导致选中数在 8/9/12 间跳；先打印 verdict + warmupFailures 再定性
- [「没装」有四种相，别让读通道只认一个 null](not-installed-is-not-install-failed.md) — ✅ 已固化；性能门红在 `spend-surface-unavailable` console error 而预算全过：harness 按配置不起能力核，主进程日志零 ERROR，别去 catch 里找异常、别过滤 console；owner 在 `residentSurfaceLifecycle.ts`
- [在满载机器上用墙钟做一次性 A/B，不算性能证据](wallclock-bisect-on-a-busy-machine-is-not-evidence.md) — 「拆完 9.1s→47s」已被证伪；量 CPU 时间 + 交错 A/B + 先注入已知变慢验尺子
- [harness 的 catch 会把自己的 bug 洗成产品结论](harness-catch-launders-bugs-into-verdicts.md) — 报某腿失败前先分清是断言红的还是 catch 编的
- [A/B 两版提示词：确认关卡会污染两臂](prompt-ab-gating-question-confounds-arms.md) — 量到的是服从度不是质量
- [探针测不到它命名的那件事，断言就永远绿](vacuous-probe-passes-forever.md) — 按路径过滤 fs 读 spy 恒空；四个会话判成「负载 flake」的那条其实恒真。变异测试是唯一判据，「永不发生」必配阳性对照
- [迁移器被直接调用测了个遍，生产上却没人这么调它](migrator-tested-directly-is-never-tested.md) — 上一条的兼容层版本：`z.object` 默认剥未声明键，夹在原始数据和兼容读取之间就让迁移恒 no-op；老项目分镜因此打开即消失、下次自动保存永久抹掉
- [迁移矩阵要用旧版本真实落的数据；改夹具让 CI 变绿之前，先答真实用户的数据会不会长这样](2026-10-31-migration-matrix-real-old-data.md) — 写/审升级迁移的矩阵、或新版本上走查红了想改夹具时读：手写的旧目录证明不了任何事；矩阵至少一格用旧版本真实落的目录，期望从主线录，新规则只管带归属记录的新数据
- [硬链接复制 profile 会和运行中的 app 抢同一把 leveldb 锁](profile-copy-hardlink-shares-leveldb-lock.md) — 测启动性能前必读：`cp -Rl` 让副本共享 `Local Storage/leveldb/LOCK` 的 inode，凭空多出稳定可复现的 3.5s，伪装成"首屏渲染慢"；测前验 `lsof` 与两侧 inode；附冷/热文件缓存 10x 差异
- [门岗断言不许手抄真相源的派生值，且必须与真相源同触发面](gate-assertions-must-not-copy-derived-values.md) — 看到 `>= N` 先问「N 是抄谁的」；决定落后与否的是触发面不是细心；死名字既造假红也造假绿
- [有界性/复杂度不变量要用「计数」证，别用墙钟跑量](complexity-invariants-need-counters-not-wall-clock.md) — ✅ 已由 `check:test-waits` 第三条规则接管；留下的是门岗抓不到的那半：`fs.readFileSync(fd)` 让按路径过滤的 spy 断言恒真（实测 597 次重扫仍报 0）
- [转发壳能让「命令一字不改」的复核纪律失真](compat-shim-keeps-command-text-changes-its-meaning.md) — 钉死的是命令文本不是它验的东西；复核前先 `git log --follow` 看它有没有被掏空成 `import './别的.test'`
- [没进门岗的框架调研，在下一个 agent 眼里等于不存在](framework-research-must-become-gates.md) — 接框架/SDK/运行时（或它没用过的层）前必读：四列表模板 + 为什么结论必须翻译成 `check:framework-boundary` 规则；附 pi SDK 五处自研版本清单
- [文档级对照拦不住代码级硬写](doc-level-conformance-misses-field-level-hardcoding.md) — 刚交完四列表/逐层对照就想说「这个框架接好了」；框架某个字段逐项可选而我们对所有实例写了同一个值，两份文档都看不见（字段裁决要机器化、门岗不许绑死某个框架）
- [参考实现不拆开逐层对照 = 没研究](reference-implementation-not-dissected-is-not-research.md) — 上一条的第二半：四列表只覆盖「已经想到的能力」，照不出「压根没想到还有这一层」；框架自带 coding agent/官方 example 必须按九层拆开并排，判定 `一致`/`有意不同(理由须是领域约束)`/`没想到`，「没想到」清单是实施阶段前置门
- [写死的墙钟上限会在工作量长大时把 CI 砍在半路](fixed-wall-clock-caps-break-when-work-grows.md) — `exceeded <N>ms and was terminated` 而每条断言都有结果 = 进程被砍不是断言红；上限要从「有多少活」派生，别把 20 改成 40
- [夹具页的第一次 goto 是一次冷编译，不是一次界面操作](fixture-first-goto-is-a-cold-build.md) — ✅ 已固化（`useBrowserFixture` + ESLint `browser-fixture/no-restricted-imports` + 夹具合同测试）；浏览器夹具测试 goto / 钩子超时、单跑能过、想把 goto 调到 90 秒时读；共享 helper 想自己起浏览器时也读（浏览器由调用方传入）
- [机器速度的键盘选区，会被 ProseMirror 的聚焦收尾吃掉](prosemirror-focus-restore-eats-robot-speed-selection.md) — 点进编辑器立刻按方向键 / Shift+方向键，忙机上选区变空、变全选或偏几个字；测试要选区就用编辑器命令落下
- [门岗的 scope 指到不存在的目录，会安静地报绿](gate-scope-pointing-nowhere-passes-silently.md) — 依赖「登记表+scope+禁令」式门岗、刚搬过目录、或在给新禁令做阳性对照时；附「探针写成注释会被 stripComments 吃掉」一坑

- [技能里的指令会跨代累积，模型服从的是过期那条](stale-directives-outlive-tool-renames.md) — Agent「只回文字不调工具」先翻这条；工具**名**过期有门岗，「该不该调用它」的祈使句过期没有任何机器看得见；删过期禁令要只删过期那半（「不许写画布」作废时「不许花钱」仍成立）
- [走查手写的模型面调用没有类型，动词一改名它就静默失配](walkthrough-tool-args-are-a-compiler-blind-spot.md) — 改完动词字段名说「引用方都同步了」前；或走查报「某某没有落成」而你没动那条生产代码

- [CI 门岗拿两个时间点比较，别人刚合的改动会算到你头上](ci-gates-compare-two-points-in-time.md) — Contracts 红在你没碰过的文件上、刚 rerun 或刚批准 fork 运行时；合 main 重推即可，别抬基线（根治 T-QA-33）
- [夜跑 rerun --failed 混用 attempt 与冷启动冒烟单次抖动的四连坑](release-nightly-rerun-and-perf-smoke-traps.md) — 发版 gate 拦全绿 rerun、95 条 perf smoke 随机红 1 条、crossfade 双 img strict-mode、Vitest 重试残留文件翻倍时读
## C. Git 交付、分支与文档改动

- [三点 diff 会掩盖过期分支的大回滚](three-dot-diff-hides-stale-branch-reverts.md) — 判断能不能合必须用两点 diff
- [评审要放在意见还能落地的时刻，不是每次 commit/push](review-at-the-moment-it-can-land.md) — 设计「每次 X 都自动评一遍」的闸门前先读；判空转只看「输出被读过几次」，45 次评审 24 段发现 0 人读的数字在里面
- [远落后分支合并走 `gh pr update-branch`](stale-branch-merge-use-update-branch.md) — 本地 push 追平 merge 的巨型 diff 会撞 pre-push 钩子的 ENOBUFS
- [接到「修 X」先查在途 PR](check-open-prs-before-fixing-reported-bugs.md) — 30 秒 `gh pr list` + `git log --all`，省掉白做一版
- [PR 攒到阶段边界再开](pr-cadence-batch-by-default.md) — 频繁 PR 的成本是墙钟：CI 排队 + 合并列车 + 门岗链冲突；**但前提是还有下一件活可搭车——手上空了要交回给用户就是边界，必须开 PR，否则活搁浅在一次性分支上永远合不进去**
- [派任务只给分支名会撞车](dispatch-names-branch-not-path-causes-collisions.md) — 必须写死绝对目录 + 开工 `git worktree add`
- [下否定式结论前先证明你在哪个 checkout](prove-which-checkout-before-negative-claims.md) — 「仓库里没有 X」多半是你站在一个陈旧分支上
- [手写的状态账本没有时刻，读的人会把旧快照当现状](handwritten-status-ledger-goes-stale-silently.md) — 引用「盘点 / 台账 / inventory」下结论前先现查一遍；能机器派生的状态别手写
- [没对比提交历史与供应商种子清单，发版亮点会静默漏掉整家新供应商](release-highlights-missed-metaso-without-commit-diff.md) — ✅ 已固化（`prepare-release-showcase.mjs --audit-highlights` + `check-release-notes.ts`）；发版写亮点/做封面/发微信和 X 前必读
- [改 baseline JSON 用文本级编辑，别整体重写](json-baselines-need-surgical-edits.md) — 短数组原文是单行，重写会炸出上千行假 diff
- [方案讨论期别急着 commit/PR](discuss-before-committing-docs.md) — 聊透拍板再落 git；实施类不受限
- [commit 阶段的绕口要拒绝，push 阶段才留痕审计](commit-bypass-must-be-blocked-not-audited.md) — 同一种绕过写法两阶段处置相反；判据是「拦错代价 / 放过代价 / 有无合法场景」，不是「哪个更严」
- [防线文件缺失 = 静默放行](missing-guard-file-defaults-to-allow.md) — 登记了却不在树上的 hook 退 127，Claude Code 当「继续」；主会话/子 agent 开工先并 main，闸门自 2026-09-06 起随 checkout 生效
- [闸门凭据要绑「哪棵树 + 哪个提交」](gate-stamps-must-be-keyed-to-tree-and-head.md) — 只认固定路径 + mtime 的 gates 戳会跨 worktree 互相顶用，同一天误放和误杀各栽一次
- [git 的文件列表默认是转义过的，中文名一律「不像 docs/」](git-path-output-is-quoted-by-default.md) — ✅ 已由 `check:git-path-quoting` + `check:hook-behavior` 轴 C 接管；纯文档 PR 白等五门 / 门岗静默少扫文件，都是它；读 git 路径一律 `-z`
- [合并后不立刻录交付收据，窗口就永久关闭](verify-merged-receipt-window-closes-fast.md) — `verify-merged` 要求 HEAD == `origin/main` == 目标 SHA；main 一前进就再也录不成，收据命令要自带重试
- [RC 必须在 release 分支上触发，不能只把分支名填进 `ref` 输入](rc-must-be-dispatched-on-the-release-branch.md) — 手动触发 `Desktop Release Candidate` 时；漏了 `--ref`，RC 全绿、验收做完，发布却在最后一步报 `RC commit mismatch`

- [Windows 上删 worktree 会顺着 junction 删掉目标](windows-worktree-remove-follows-junctions.md) — 删 / 归档任何含 mklink /J 的工作树前；先 rmdir 链接本身；测试成片「Cannot find package」时先看包目录是不是空的
- [登记类核对必须由「新增被登记对象」触发](registry-checks-must-fire-on-the-registered-object-being-added.md) — ✅ 已固化；本机推送前全绿、CI 才红在「X 要在表里登记」的全集核对时读；`check:scan-guard-census` + GATE_INPUTS 的 `match`

## D. 排查与平台故障

- [探针判不了的不能当失败，同一个决定写在两处时第二处会把第一处撤销](inconclusive-probe-is-not-a-failure-and-a-second-shortcut-undoes-the-decision.md) — 给「发之前先试一下」类的决定加探测、缓存或回退时；一个二选一的判断散在好几个函数里都读同一个标志时；测试里的探针要出网时
- [跨进程那座桥的替身，要丢掉真桥会丢的东西](a-bridge-stand-in-must-drop-what-the-real-bridge-drops.md) — 窗口 / preload / 主进程之间要传失败的种类时；测试里自己写替身代替 IPC 或 contextBridge 时
- [附件只用假读取函数测过等于没测，「看过」不等于「有人管」](attachment-proved-with-fake-reader-and-seen-is-not-handled.md) — 给发出机器的包加附件时；清单或同意页写了「带上 X」时；写看一次就清零的「新增 N 条」时；摘要只留最后几行时；用户点过发送的东西要排队时
- [安全封闭要同时设计人工出口，否则一处坏记录就是永久锁死](fail-closed-needs-a-human-exit.md) — 给花钱或不可逆动作加「读不出来就拒绝」、身份是固定路径、回执里写 `allowedActions` 时；设计前答设计卡 ★0 的出口这一问，验收真走出口动作
- [程序自己的簿记不许冒充「用户留下的事实」](program-bookkeeping-must-not-pose-as-user-facts.md) — 一个判断「有时生效、有时不生效」、换条路径复现结果就变时读；先数它读的每个事实的全部写口，挡掉同步回声 / 挂载 / 默认值兜底
- [只在 Mac 上测，就是让 82% 的用户替我们测](mac-only-testing-ships-windows-blind.md) — 发版前；Windows 用户报卡死/点了没反应/保存或导入失败而 Mac 复现不了；「只在 Windows 红」的测试想当噪音跳过时。附同日五个 Windows 专属问题的机制对照表与「用 Electron 自带 Node 判红绿」
- [手拼 `file://` 判断「我是不是入口」，Windows 上门岗静默零输出、退出码 0](main-guard-hand-built-file-url-is-silent-on-windows.md) — ✅ 已由 `check:main-guard` 接管；Windows 上某个门岗/脚本一行不打印就退出 0 时先读；入口判断只写 `pathToFileURL(process.argv[1]).href`
- [修之前先数门：这份状态到底有几个入口](count-the-doors-before-fixing.md) — 判为 recurring、或同一模块这周又来一份合同时：先跑 `scripts/door-map.mjs` 把全部写/读入口摆出来再决定修在哪层；附 2026-09-11 三簇同根 bug 的 file:line
- [长寿命对象不许揣短寿命名词当身份证](holder-must-not-keep-a-shorter-lived-noun.md) — `surface_port_stale` / `unavailable`、或合同写了「现抓」真机仍红时先读；冻点从 open 滑到 prepare 再滑到 execute 是同一类，不是结构改完；产品债 T-AG-16
- [能力绑在组件挂载生命周期上，「不存在」就会被说成「过期」](capability-bound-to-component-lifecycle-reports-stale.md) — Agent/MCP 工具「时好时坏」、`*_stale` 一族错误码重试永远撞同一句、或你正要在 `.tsx` useEffect 里 `setXxxTools(api)` 发布能力时读；owner 上移到会话层、组件只做增强覆盖；门岗 `check:capability-lifecycle`
- [读路径不许写盘：像读实为写的 clientInfo 把本机 5 个 MCP 客户端配置指向死 profile](mcp-read-path-must-not-write-host-configs.md) — 开设置页就改写真实宿主配置、写了不读回照样绿灯；守卫下沉到唯一写盘门，隔离判据用 os.userInfo().homedir；跑隔离实例前先备份 5 个文件
- [Antigravity 图像验证两平台一起红：自己的 agent 定义关掉了自己的钩子](antigravity-hooks-need-inherit-customizations.md) — `inheritCustomizations:false` 在 agy ≥1.1.27 连 hooks 一起关；「加载了」≠「执行了」；同码双平台红先查共享层
- [全局 HID 不带目标应用：发 Cmd+Q 之前不确认前台是谁，你退掉的是自己的宿主](hid-global-input-must-verify-frontmost-app.md) — 准备用真鼠标真键盘驱动桌面 App（尤其 `Cmd+Q`/`Cmd+W`），或一批 agent 毫无征兆集体断线、用户看到某 App「闪退」时读；全局事件落在前台窗口不带目标应用，退出走 `osascript quit app`，能用 Playwright 页面级驱动就别用全局 HID

- [平台门控必须在 UI 上说人话](platform-gates-must-explain-user-action.md) — Windows 等平台被拒绝却显示未检测或部分受限时
- [Antigravity CLI Windows 修复计划](../plan/2026-09-08-antigravity-cli-windows.md) — 六条现场记录核实、回归与 RC 边界

- [`ERR_INVALID_STATE` 其实是 `ReadableStream.from`](err-invalid-state-is-readablestreamfrom.md) — 栈里有 `undici:NNNN` 就别去升 Electron
- [探测本机解析器要用真实 TLD，`.invalid` 探不到代理](reserved-tlds-cannot-probe-the-resolver.md) — 写「这台机器是不是被本地代理接管」的探针前必读：RFC 保留 TLD 被解析器就地答成 NXDOMAIN，查询根本不出门，真机上恒失效而单测全绿
- [grep 静默跳过含 NUL 字节的文件](grep-silently-skips-files-with-nul-bytes.md) — 搜不到已知存在的符号时先 `file` / `grep -a`
- [查重别按报错串 grep](dedupe-grep-misses-silent-copy.md) — 不抛异常的那份正好隐身，而它才是真 bug
- [死 i18n 词条有两种成因，处置相反](dead-i18n-keys-two-causes.md) — 删之前先做「译文值 × 源码硬编码」交叉比对
- [`satisfies TranslationKey` 不验证这个键存不存在](satisfies-translationkey-does-not-verify-the-key.md) — 界面对、报文/日志里却冒出原始 key 时；常量表里的键不算被验过，`ParseKeys` 对未知键回落 string
- [Tailwind 只扫 `.tsx` 时，住进 `.ts` 的类名会静默消失](tailwind-content-ts-classnames-silently-dropped.md) — 「类名写着却没生效」先查它在不在生成的 CSS 里；已由 `content` 加 `./src/**/*.ts` + 哨兵单测固化，附全仓 4 处失效盘点
- [Electron 被 macOS 误报恶意软件的修法](electron-xprotect-false-positive-resign.md) — 重下 + ad-hoc 重签换 cdhash；摘 quarantine 没用
- [Windows 改保存名闪退：根因已修、平台未验](sogou-save-dialog-crash-pending-win32-verify.md) — 再遇先要崩溃日志尾行和 minidump，别重猜
- [MCP 侧改动必须重新打包 app 才看得到](mcp-fixes-need-repackaged-app.md) — MCP server 就是 app 二进制
- [打包后「每条命令都要点头」= 沙箱运行时的二进制卡在 app.asar 里](sandbox-runtime-not-unpacked-from-asar.md) — asar 里的路径 `existsSync` 回 true 但 exec 不了；`asarUnpack` 只让盘上有一份真的，**不改**库用 `import.meta.url` 算出的那条路径，还得显式把解包路径交给它
- [多会话同开 MCP 会串库](nomi-mcp-multi-instance-library-swap.md) — 报「项目不存在」别重试、别改用当前 id
- [`nomi_get_run` 结果要读 `structuredContent.nomiRunData`](nomi-get-run-mcp-projection-shape.md) — text 块是人话不是 JSON
- [MCP elicitation 的支持面（结论已反转）](claude-code-lacks-elicitation-capability.md) — CLI ≥2.1.76 已支持；旧结论别再当前提
- [「参考图连了没用上」断在档案键 ↔ body 字段名的 join](reference-slot-to-body-key-join.md) — 先跑 `check:reference-contract` 别读码猜；含「reach=none 不等于 bug」「一次只种一个槽」两个假红坑
- [真实付费验收只用 APIMart；`task_failed` 先怀疑素材本身，别先怀疑链路](paid-smoke-apimart-only.md) — 100×100 纯色占位图会被判 `invalid image content` 并一路吞成通用失败；换真实照片同一条链路（含 `audio_urls`）立刻出片；附本地代理限制、kie 余额坑、轮询会重复上传引用素材的副作用
- [Windows 上跑 agent 与门岗的一组已踩过的坑](windows-agent-toolchain-traps.md) — 本机门岗零输出 / 莫名红 / 乱码 / python3 别名 / CRLF / BOM / 推送闸门误拦命令文字时；九条独立成因
- [遗留的开发服务器会漏到几十 GB 内存](leftover-dev-server-eats-all-memory.md) — 并行线里 tsc / vite 起不来、OOM、提交内存接近上限时；用 `&` 甩后台的 vite 是首嫌
- [worktree 不清理会撑满两个盘](worktree-sprawl-fills-both-drives.md) — 开新 worktree 前、出现 ENOSPC 时；清理脚本要纯 ASCII + CRLF

## E. 产品判断与对外表达

- [先想方向，再想修法](think-direction-before-the-fix.md) — 拿出修法之前、修了一轮还没好时；沿原方向修、换一种做法、干脆不要它，各要依据
- [修 bug 时长出来的界面也要先出图](visible-change-in-a-fix-needs-a-picture.md) — 修 bug 时加了确认、提示或新状态；准备写「布局沿用」或看自己截图说「符合」的时候
- [分镜表 = 画布节点的表格表示版](shot-table-is-a-projection-of-canvas-nodes.md) — 不是落画布前的临时物；两半列各有各的 derive 来源
- [参考槽：声明上限不是有效上限，锚→槽是语义绑定](nomi-reference-slots-are-already-declarative.md) — 别渲染 `slot.max`、别按下标推语义、Agent 建完只能改 prompt（结构本身见 `ARCHITECTURE-NOW.md`）
- [批量产出要逐步冒出来 + 自动编组](batch-output-appears-progressively-and-grouped.md) — 一个动作产出多个节点时的既定交互
- [「改不了 / 没有按钮」是可发现性问题](vendor-manage-is-a-discoverability-problem.md) — 功能一直在，根因是控件被 overflow 裁出视口
- [用户说「坏了」多半是「找不到」](group-says-broken-usually-means-undiscoverable.md) — 先真机实测再信；扫到真 bug ≠ 那就是他的 bug
- [拒绝话术只对人说，不对 Agent 说](refusal-text-must-also-tell-the-agent-a-path.md) — 工具错误写「请到设置里…」等于让程序去点按钮；人类面与模型面必须是两份文案
- [盘上状态有第二个读者时，写方不派失效信号 =「导进来了却用不上」](imported-thing-invisible-to-the-second-reader.md) — 用户说「我加进去了但用不了」；或要给某份进程外列表加第二个读者
- [中转平台的上限 ≠ 模型的上限](model-limits-first-party-over-reseller.md) — 参数上限要查一手厂商文档
- [对齐最近的已接入型号，不是模型接入的完成标准](sibling-layer-is-not-a-model-capability-ceiling.md) — 接新型号、准备按兄弟型号砍参数或写成「节点一次一张」时；绑定条文是 R5.1
- [KIE 文件上传的实测契约](kie-file-upload-real-contract.md) — 官方文档三处与实测不符（响应字段 / 回链域名 / 有效期）
- [讲方向必须说人话：自造名词和标准术语都要解释](d6-proposal-jargon-must-be-explained.md) — 附「从用户看得见的东西起头」五步结构
- [对外公开发言带 Nomi 品牌](public-upstream-reports-carry-nomi-brand.md) — 上游 issue / 社区默认具名，具名反而更有证据力
- [样张拍板只卡大 UI 改动](mockup-approval-gates-only-big-ui.md) — 小 UI / 非 UI 不等拍板照常推进，等待期并行推别的轨
- [样张合同必须从真实实验室屏产生](mockup-contracts-must-start-from-real-lab-screen.md) — 新验收样张必须由生产组件与真实宿主数据渲染，HTML 只作 exploration，整张区域对账进门岗
- [样张交付 = 逐屏逐件走读，不是统计表汇总](mockup-delivery-is-a-per-screen-walkthrough.md) — 每件「这是什么 / 为什么 / 什么时候碰」三段式；走读文档还是验收合同的上游
- [样张只画到 3 张图，最大数量下的坏排版没人看见](mockups-only-drawn-to-three-items-hide-max-count-breakage.md) — 出会随数据变多 / 变长 / 变窄的界面样张、或核验收证据图时；先数最大值再画，每处画空 / 常见 / 最大 / 最长文字，写进 `boundarySheet`
- [界面重设计走四步流水线：整件复用优先](ui-redesign-four-step-pipeline.md) — 分类 → 找证据（库解剖 / 竞品还原，禁脑补）→ 还原解剖 → 套 token + 认知负荷审计
- [本地旧构建的 `-h` ≠ 官方现役能力面](stale-local-build-is-not-the-current-capability.md) — 判「工具支不支持 X」先刷新到现役版本；update log 才是事实源
- [自造 `skill.json`：标准就摆在那儿，只是没人在动手前去看一眼](self-invented-skill-json-while-the-standard-existed.md) — 碰「外部也读写」的格式前先找规范；扩展只放标准的扩展点、不许另起平行文件；症状修复（加兼容导入）会让根因活得更久
- [一屏堆四颗文字按钮，是「规则缺席」不是「这四颗写错了」](text-buttons-pile-up-when-the-rule-is-missing.md) — 加第二颗文字按钮 / 给按钮想文案 / 纠结配什么 icon 之前；先问「它是不是主按钮的一个状态」
- [连带面必须单独成题，不能埋在一句话里](coupled-face-must-be-its-own-question.md) — 出方案/grill 前先扫：改动会不会连带同一组件的另一个宿主；连带面单独开 Q、不许并进主题目的从句
- [官网小字和两栏对不齐：规则只写了字、没有机器拦](site-small-print-grows-without-a-gate.md) — 给官网加说明句、新写图文两栏、被说「小字太多 / 左右排不齐」时

- [判据依赖的输入在现实里不存在，判据就是废话](a-rule-is-only-as-real-as-its-inputs.md) — 评审「按某个值决定行为」的规则前；先数那个值在真实数据里有几成存在（Nomi 目前不算价格）
- [修一个「回归」之前，先问那个行为有没有人要](restoring-a-regression-needs-a-user-reason.md) — 老走查红了、准备把它当回归恢复之前；框架默认行为或无需求出处的，先交用户拍板（方向键微调那次）
- [决策只凭判断，不拿数据当理由](decide-by-judgment-not-data.md) — 想写「等数据再定」「用量不到 N% 就收起」时；修坏结果和核对的数照旧用

## F. 多智能体编排

> 编排纪律的主文档是 [`../engineering/agent-orchestration-playbook.md`](../engineering/agent-orchestration-playbook.md)（`CLAUDE.md` R27 的 L2 详解）。本区只放**执行体自身的工具怪癖**——那不是编排原则，是踩过的具体坑。

- [按目录派工的并行 lane，会在合并之前各自长出同一概念的第二份实现](parallel-lanes-split-concepts-before-merge.md) — 开两条以上 lane、或看到「两边改的文件不重叠，应该不冲突」时必读；R33 的来源实例（参数准入两份判据 / 供应商落家两份规则 / 渲染层替账本做决定 / 草稿键绑错身份）
- [`codex exec` 后台派工要关 stdin](codex-exec-background-needs-stdin-closed.md) — 缺 `</dev/null` 会永久挂起等输入；会话内后台工人全随 App 死
- [查不查不能靠记性：先看别人做了没必须机器逼](prior-art-check-cannot-rely-on-memory.md) — 派实施前先派反方出 prior-art 报告；系统只奖励「做出来」，提醒在高负载下必漏（`check:prior-art` 已接管）
- [子 agent 起不来时的探针法](subagent-startup-400-probe-method.md) — 一次 harness 侧 400 故障的定位法与两次误诊，别照抄已过期的结论
- [长等待交给 shell 哨兵，别交给子 agent](long-waits-belong-to-shell-sentinels-not-agents.md) — 同一天三种死法（Monitor 交卷 / 零 commit 等到超时 / `--watch` 挂死）；附哨兵模板与「CI 不替你跑新入库走查」
- [设计派线和等待之前先读官方的缓存规则](read-official-cache-rules-before-designing-lines.md) — 写等待脚本、定上下文或线型、想改缓存时长时；子线缓存默认 5 分钟，单次等待压在 4 分钟内；取舍用真实轨迹算账，别凭印象

> 另见 playbook [§14 门岗验「没变坏」，不验「做到了」](../engineering/agent-orchestration-playbook.md#14-门岗验没变坏不验做到了把-p3-机器化进派工合同)——派下去的活「36 门全绿」不等于规格达成；派工要绑验收物、收货先验规格再看门岗。
- [两个各自绿的 PR 合到一起会红](two-green-prs-merge-red.md) — 连合同一区域 PR 前先 update-branch 等 CI；分类器 skip 的门不算绿
- [合并收据只认 main 的 tip](merge-receipts-need-exact-tip.md) — 合一个等 CI 记一个再合下一个；probe worktree 分离 HEAD 跑 verify-merged
- [Docs Gate Autosync 必须有正式 CI](docs-autosync-cannot-push-protected-main.md) — GH006 与跳过 CI 是写回链故障；固定 action PR + 默认 token 防循环，CI 批准边界明确
- [样张两条硬纪律：真字形、真比例](mockups-need-real-glyphs-and-true-proportions.md) — 图标从 @tabler 包抽真实路径；布局线框按 1680×842 真比例并自己看过

- [省额度：重复的事写脚本，有界的机械活给 Codex，要判断的才用最贵的模型](save-quota-script-the-repeats-codex-the-mechanical.md) — 派工前三问（做过吗·有界有判官吗·上下文是不是太大了）；Codex 外发姿势与四条硬约束；哪些验收绝不能省
- [实验夹具必须经过真实调用点的投影](lab-fixtures-must-mirror-real-callsites.md) — 模型目录、档位与 canonical 参数不可手写平行真相。
- [真机走查里的失败先查自己这条分支的调用链，再怪环境](branch-failure-blame-your-own-call-chain-first.md) — #777 把自己造的 `generation_surface_unavailable` 写成凭据问题；错误码字面量先找产生点、环境归因必须带排除证据、修法加门岗不补名字

- [协调会话运作手册](../engineering/agent-orchestration-playbook.md#19-协调会话运作手册用户只和一个会话说话2026-09-26-拍板) — 用户只和协调会话说话；总账与恢复例程、工人不建卡不直接问用户、合并加收据、归档、额度恢复后主动唤醒、发版前真实付费矩阵
- [只记在长期记忆里的规则，其他 agent 一条都看不见](memory-only-rules-are-invisible-to-other-agents.md) — 想说“已记进长期记忆”时；工程 / 流程规则当天进仓库，记忆只留偏好、敏感、本机细节与指针
- [起界面的测试会打扰用户，还可能连到真实应用](gui-and-mcp-tests-can-reach-the-users-real-app.md) — 派要起 Electron / MCP 外部宿主的测试前
- [资料副本里的项目登记会指回用户的真实项目](profile-copy-registry-points-at-real-projects.md) — 用真实资料副本做候选版 / 升级 / 真付费验收前
- [变异校验后别用 git checkout 目录还原](mutation-check-restore-one-file-not-the-directory.md) — 做“改回旧行为必红”变异校验时
- [“以前能用、现在坏了”的热修：最小恢复，别重新设计](hotfix-restore-old-behavior-do-not-redesign.md) — 热修丢失的能力、开始想加新通道 / 新规则时

- [重画界面前先查旧决定和真实代码](check-decisions-and-real-code-before-redesign.md) — 改现有界面、准备删控件或重画样张前；别把删过的控件画回来，也别误删用户已拍板的功能
- [照着一次事情写的规则，只对那一次成立](rule-written-from-one-case-only-fits-that-case.md) — 用户当场纠正、想「写成规则」时；要改 `CLAUDE.md` 或 `rules.json` 时
- [说「旧版改不了」前先查调用者](legacy-behavior-needs-callsite-proof.md) — 附定位路径、执行顺序、被调用行为原文；删除搬移事务的安装器案例
- [修已有的东西前，先问这一整块归谁，不要只问眼前那一段](ask-who-owns-the-whole-block-before-patching.md) — 同一处反复被补、写类根因复盘、想写「同类产品：不适用」时读；复盘模板 §5 三项由 commit-msg 核对

## 🤖 自动收录（待人工归位）

> 这些链接由 `.github/workflows/docs-autosync.yml` 在 main 上自动补登，只保证「能被搜到」，
> 不代表已归好类。顺手把某一行挪进上面对应主题的表里即可——挪走后本区自然变短。

- [2026-09-09-feel-regression](2026-09-09-feel-regression.md)
