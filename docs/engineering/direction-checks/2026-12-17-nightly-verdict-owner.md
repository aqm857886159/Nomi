# 方向检查：「一个 diff 要跑哪些验证」——夜跑的「未跑 / 红 / 绿」由谁说了算，付费演练谁点名

**全图**　夜跑一个走查的结论链：走查退出码（跳过码唯一出处 `tests/ux/_walkSkipCode.mjs`，`_launchApp.mjs` 重新导出）→ 工作流写 `results-*.tsv` → `scripts/nightly-walk-summary.mjs` 判红 / 绿 / 跳过并写问题单。付费演练链：`tests/ux/_paidRehearsalBatch.mjs` 夜里批 0 才跑；PR 上的验证分档（`scripts/validation-policy.mjs`）不点名它们。表外。

### 0. 一句话根因

同一个事实有两个以上的判官：「未跑（125）」在工作流 bash 和汇总脚本各判一遍，走查读 MCP 结果却读的是会变的文本块。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 批 0 三晚红（49820308325 / 49885672579 / 49971483160） | mcp-key-window 退出 125；工作流 bash `:88`/`:235` 的 `-ne 0` 当红，汇总 `:130` 当跳过；`recovered` 还要求零跳过，单永远关不掉 | 判官分叉（码在四处各自读） |
| external-agent-gate 12-13 夜起红 | ac8e0ecf8 / b91671732 把 MCP 文本块改成给人看的散文，走查仍从文本里抠 JSON 读 contract | 谁读哪份输出没有登记，改写的一方不知道要跑它 |
| mcp-key-window 12-17 设置页修好后红在 propose（`needs_input` / `adapter_contract_required`） | 走查 09-06 写的 propose 不带说明卡；09-10～09-18 产品改成媒体模型由驱动 Agent 交说明卡；10-27 起走查按前台声明每晚跳过，两个月没人看见 | 拍板落进产品，读它的走查没有跟；跳过让过时不出声 |
| agent-gpt6 12-12 夜起红 | 12-05 拍板新对话默认档从中起，走查仍按「没选档不带 include」判 | 拍板落进产品，读它的走查没有跟 |
| #1121 状态账挂着已删走查的红（`vendor-connection-health`，11-18 随 #1560 删，挂到 12-17） | `mergeState` 只清登记进排除名单的键；文件删了的、场景从登记表撤了的没人清，红永远挡 `recovered` | 状态账的键不核主人（删走查的 PR 看不到仓外的账）|
| archetype-batch1 停在第 3 个样 | 12-15 发送键按余额判（`sendCostLowBalance.ts`），演练替身答余额 1，Seedance 2.5 1080p 约 16.7 积分 → ↑ 变「去充值」，点了既无请求也无确认框，干等到 120 秒 | 同上；且与 12-15 Metaso 同一形状（`_paidRun.mjs` 里注释已写「仅够接入还不够」），没有扩到 APIMart |
| windows-freeze-sweep 12-17 连红三轮（导入 → 第 8 步 → 第 9 步「切回项目库」） | 走查 09-24 写成时用 `getByText('项目库').first().click()` 回库；10-08 外壳重设计（f59b38d80）后这几个字只在项目库里当「你在这」标签，回库搬进顶栏项目菜单；10-15 分诊 42 条找旧外壳入口时，raw-shell-anchor 门岗没收这个形状；10-27 起这条走查按前台声明跳过，所以一直没人发现 | 门岗漏形状：外壳位置的唯一出口 `tests/ux/_shell.mjs` 早有 `backToLibrary()`，门岗没把这种手抄写法列进去 |

### 2. 为什么这一类会一直出现

验证的「谁读什么」靠人记：付费脚本（`*.paid.mjs`）不在 PR 的走查名单里，夜里才跑，改产品的一方既看不到它读什么，分档也不点名。判官分叉同理：125 的含义写在启动器注释里，三处各抄一份判断。夜跑那一端「声明了没跑」本来是中性的（GitHub Actions 的 skipped / neutral、JUnit / TAP 的 `# SKIP` 都不算失败），我们却在 bash 里按「非 0 即红」又判了一遍。

铁律 ⑩ ⑪ ⑫：不适用（走查与夜跑工具，不是创作者路径）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 再有一条走查按声明跳过（前台、真实素材），批 0 又红，问题单关不掉 | `node --test scripts/nightly-walk-summary.node-test.mjs`：`--verdict` 对 125 + 0 退出 0、混入一条 1 退出 1；工作流脚本里没有 `-ne 0` 自判 |
| 说明卡合同（`adapterSuppliedContractSchema`）再改，key-window 又悄悄过时 | `npx vitest run tests/ux/_agentAdapterContract.test.mjs`：卡从回包 `contractSchema` 推出来，产品真会话收下、到 `ready_to_certify`；合同加必填 → 「填不出来：路径」，删字段 → 「合同里没有：路径」 |
| 下一次改 MCP 文本投影，读 contract 的走查又红 | 走查读 `preview.outcome.contract`（`tests/ux/external-agent-gate-confirm.paid.mjs`），不解析文本；演练档跑绿 |
| 别的走查再写死 125 当退出码 | `node --test scripts/nightly-walk-summary.node-test.mjs`：tests/ux 里除 `_walkSkipCode.mjs` 外无字面 125 退出码 |
| 再删一条走查或撤一个性能场景，旧红挂在状态账上挡恢复 | `node --test scripts/nightly-walk-summary.node-test.mjs`：已删文件 / 撤登记的场景整夜跑完后不在账上；文件还在、场景还登记、只是没跑到的红照留 |
| 发送键新增一类拦截（价目、额度），演练替身答的数不够，演练停在点击之后 | `npx vitest run tests/ux/_paidRun.test.mjs`：APIMart 替身余额 ≥ 100 |
| 又有走查手写点外壳文字回库，外壳一改就悬空 | `node scripts/check-walkthroughs.mjs`：raw-shell-anchor=0；`node --test scripts/check-walkthroughs.node-test.mjs`：sweep 修前那 3 处原样都报；在库里等「项目库」出现、点「生成」都不报 |

**复查日 2027-01-17**：夜跑问题单连续两周内没有「全是跳过却红」，批 0 的演练无新增「过时」类红；有就重开。

### 4. 靶子独立性检查

旧案是真数据：run 49885672579 / 49971483160 的批 0 日志、`scripts/fixtures/nightly-summary/42471617380-results-1.tsv` 里真有 125 的行、12-13 夜 external-agent-gate 的收据。全部拦下（把所有 125 当跳过）会让「一条真退出 1 仍红」的测试红；什么都不做会让 125 + 0 的测试红。

### 5. 这一整块归谁（P0）

这一整块：夜跑里「这条走查没跑」的含义。
归谁：我们唯一的主人 `scripts/nightly-walk-summary.mjs` 的 `walkVerdict`（码取自 `tests/ux/_walkSkipCode.mjs:5`）；做法同 GitHub Actions 步骤结论模型（success / failure / skipped / cancelled，skipped 不令 job 失败，https://docs.github.com/en/actions/writing-workflows/choosing-what-your-workflow-does/accessing-contextual-information-about-workflow-runs#steps-context ）和 TAP 的 `ok … # SKIP`。
我们哪里绕开了它：`.github/workflows/nightly-walkthroughs.yml` 原 `:88`、`:235` 的 `if [ "$status" -ne 0 ]; then failed=1; fi` 自判红，原 `:75` 写死 `status=125`；本次删掉，改读汇总的 `--verdict` / `--skip-code`。`recovered`（`nightly-walk-summary.mjs` 原 `:285`）原要求零跳过，已改为跳过不挡恢复也不冒充绿。

状态账同理只认真源：走查键的主人是仓里那个文件，性能场景键的主人是场景登记表（`scripts/nightly-perf-smoke.mjs` 的 `perfSmokePlanFor`，和应跑清单同一份），「退出夜跑」的主人是排除名单；`mergeState` 在完整夜跑后按这三处核每条键，没主人的清掉。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 工作流 bash 里把 125 排除出 `failed` | 码与判断又多抄一份 | 会：下一个读码的地方再抄 | 低 | 否 |
| 换一种做法 | 码单点（`_walkSkipCode.mjs`）、结论单点（`walkVerdict`），工作流只读汇总的结论；走查读结构化结果 | 一个新小文件、两个 CLI 开关 | 不会从判官分叉出现；演练表没接进 CI 步骤前仍要人跑（见下） | 低 | 是 |
| 删掉 | 删夜跑里的跳过概念 | 前台 / 真实素材类走查无处声明 | — | 高 | 否 |

不加「改投影 → 跑演练」的分档映射（协调 12-17 定）：根因是走查从文本块抠 contract，而文本块本来就是给人看的、会改；走查改读结构化结果 `nomiOutcome`（MCP 规范放机器可读结果的地方）后，改文本投影就弄坏不了它，这一类从源头消掉，再加一张没有任何步骤读的映射只是死代码。ac8e0ecf8 / b91671732 当时没跑这条演练，是因为付费脚本不进 PR 的任何名单、夜里批 0 才跑；现在走查不再依赖文本，那两个 PR 的形状不会再造成红。

sweep 第 9 步（协调 12-17 定）：本该在 10-15 分诊那一步拦住，当时 raw-shell-anchor 门岗漏了 `getByText('项目库')…click` 这个形状。「被跳过太久」只是没人发现的原因，不是根因。改法：门岗补上这个形状，只抓「点」它，在库里等这几个字出现不抓；sweep 那 3 处改调 `backToLibrary()`。不给 `tests/ux/nightly-ci-exclusions.json` 加到期日：sweep 从没进过那份清单，清单里那 36 条要真密钥或真素材，夜里本来就跑不了，加了到期日也只会被挪日期，和 12-16 欠账复盘里归的是同一类。模块切换（生成 / 预览 / 创作）不收进门岗：裸按钮名在 tests/ux 和 evals 里有 154 处，和节点上的「生成」键在字面上分不开，正则拦不准。

### 7. 用户要权衡的核心

不需要用户：全部是夜跑与走查工具内部的收口，不改产品行为。
