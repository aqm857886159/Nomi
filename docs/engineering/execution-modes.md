# 工作模式

> 谁读：协调会话（见 [编排手册](agent-orchestration-playbook.md) §19）。
> 第一版 2026-10-08（用户：「把这个放入仓库作为以后类似的工作模式……收集数据持续更新这些注意要点和规则」）。本文讲「怎么跑、怎么用数据改规矩」；Codex 的规矩和画像在 [codex/](codex/) 目录。

## 1. 多模型能力画像与异构派工

额度充足时不卡细碎强度与配额，按模型所长分工并守住**写审分离（Writer ≠ Reviewer）**：

| 引擎 / 模型 | 最擅长什么 | 一条行为边界 |
|---|---|---|
| **Claude Code · `Opus 5.6`** | 架构与合同设计、复杂跨文件重构、空间/视觉与 3D 终审 | 避免大段机械活；高强度审查留意去噪 |
| **Claude Code · `Sonnet 5.6`** | 高吞吐日常开发、PR 高召回首轮审查、边界清晰的快修 | 遇深层跨模块推理直接交 `Opus 5.6` |
| **Google Antigravity · `Gemini 4 Neon`** | 日常主力开发、多文件收口、调研与样图 | 深层并发/状态机根因卡壳时切 `Carbon` 或 `Opus 5.6` |
| **Google Antigravity · `Gemini 4 Carbon`** | 深度并发/死锁排查、跨仓架构重塑、形式化与安全审计 | 速度偏慢，常规开发用 `Neon` 更快 |
| **OpenAI Codex · `GPT-6.3 Astra`** | 对抗评审、独立验收、事实普查、有界实现、前端交互与多模态原型 | 明确范围、禁触清单与门岗命令，防过度建造与自审盲区 |

**写审分离（Writer ≠ Reviewer）**：显式声明的作者模型与评审模型不得同属一家家族（`claude` / `gemini` / `openai-codex`），确需同家族须写 `跨模型不可用理由：`（由 `scripts/check-dispatch-brief.mjs` 自动检查；历史未写模型声明的任务书零误伤）。

## 2. 每个改动走的流水线

1. **任务书**（协调会话写）：引用户原话；写清根因或合同、「别动什么」、交付物；结构改动附必红测试清单。模板见 [codex/templates/](codex/templates/)。
2. **实现**：同 PR 完成测试与实现；目标测试需能证明在修前基线上失败（`node scripts/goal-red-on-base.mjs --changed`）。
3. **独立审 / 验收（IA）**：独立审只给四类改动（花钱 / 长跑 / 可打断 / 新界面）与单向门方案，只审一次（模板 `independent-acceptance.md` / `adversarial-review.md`）；低风险改动只要 CI 绿 + `merge-preflight` 干净即合。
4. **协调会话审**：共享模块语义变化、界面截图亲眼 Read、规矩解释。
5. **推送 → CI → `pnpm run merge:pr -- <PR>`**（自动 fetch、校验、扫描、合并）→ 合并 SHA 收据；红即停。仅冲突或同改文件才并 `origin/main`。

## 3. 本机运行 `codex exec`

- **派工队列**：一个只追加的队列文件，每行 `名字|强度|worktree|new 或 resume:<会话 id>|任务`；一个单实例循环按「`node scripts/line-capacity.mjs` 给的余量、同一 worktree 同时只跑一条（占用标记，跑完删）」派出。
- **OpenAI 容量中断**：日志尾部出现 `at capacity` 就自动以 `resume` 续跑同一会话，最多 3 次；大任务拆成几条新开的中等任务，比反复续跑一个长会话可靠。
- **盯队列**：用轮询（`wc -l` + `sed` + `sleep`），不用 `tail -f`——Windows 上 `tail` 管道会留孤儿进程，攒多了桌面堆耗尽，新进程起不来（0xC0000142）。
- **worktree**：每条线一个 sibling worktree（同盘），合并后交用户脚本清理；不在共享主仓切分支。
- **按任务设 effort，不用最高档**：机械活 low、写清楚的实现 / 只读调查 medium、根因未定的疑难诊断才 high。默认最高档一次任务耗费很大，还频繁撞上「模型容量不足」。
- **大任务拆成小段、每段开新会话**：每次 `resume` 都带着全部历史，上下文越滚越大、连续满载失败；拆成 A 纯函数 + 测试 / B 写入与接线 这样的小段更可靠。`resume` 必须在仓库目录里执行；任务书里别出现推送字样（Bash 推送闸门会拦整条命令），把要求写进文件再引用。
- **后台运行给足超时**：后台命令默认约 30 分钟就杀外壳，Codex 进程会变孤儿继续跑、报告照写但收不到完成通知；给 2 小时超时，被杀了就挂一个等报告文件出现的循环。
- **看到 done 先 grep 容量中断**：退出码 0 或 1 都可能，报告可能不存在或是半截。
- **Codex 的沙箱限制**：Windows 受限沙箱里起不了子进程（测试、tsc 都报 `spawn EPERM`），要它跑测试得给完全访问模式，且只限独立 worktree、任务书写明禁止碰真实资料目录和密钥；它也写不了 linked worktree 的 git 索引。它的输出会被 GBK 乱码，让它用 UTF-8 打印。要真人式点界面的端到端测试用桌面版而不是 `exec`，或改用仓库里的 Playwright 走查。
- **Codex 连不上时**（代理节点坏了会全体卡在「Reconnecting」）：先停掉卡住的 `exec` 进程（只停自己启动的，免得网通后它们续跑、和改同一批文件撞车）。
- **只杀自己启动的 PID**，绝不按进程名杀；开发服务器用完即停。

## 4. 红线（所有执行体都适用）

**Docker / WSL**：先看硬盘剩多少，少于 30 GB 不用；用完就停、就清。

密钥只进进程环境；公开仓库不写本机绝对路径、私有数据、价格与供应商商务；不 push main、不 force push；不用 `--no-verify`；不起可见窗口、不连用户真实的 Nomi 资料目录；子 agent / Codex 不认转述的花钱同意；机械删除走 PR，删功能或用户数据交用户。

## 5. 用数据持续改规矩

1. **记账**：每条 Codex 交付在 [codex/delivery-ledger.jsonl](codex/delivery-ledger.jsonl) 记一行：`date, line, kind（research / implementation / acceptance / review / design / gate-fix / release）, pr, outcome（accepted-first-pass / returned-by-coordinator / ci-red-after-push）, defects（问题类别）, note`。
2. **触发**：同一问题类别累计 ≥ 2 次 → 在 [质量画像](codex/quality-profile.md) 补对策，并在 [公共规矩](codex/rules.md) 加一条（写明日期和起因 PR）。
3. **升级**：规矩加了仍复发 → 改成机器判据（门岗、lint、类型、必红测试、对抗评审检查项），补法优先级：删 > 结构 > 门岗 > 文字。
4. **复盘节奏**：每周看一次首轮通过率和「推送后 CI 才红」率。
   运行 `node scripts/codex-ledger-stats.mjs` 查看统计；提交前用 `node scripts/codex-ledger-stats.mjs --check` 只校验账本。
