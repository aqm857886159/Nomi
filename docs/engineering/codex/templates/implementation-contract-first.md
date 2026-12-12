# 按合同实现

先读 `docs/engineering/codex/rules.md` 和编排手册 §22。动手前必须写出以下五行 Full-Stack Upstream Trace，每行给本次证据，未涉及的说明原因。

1. Rules — `docs/engineering/rules.json` 中的规则、原决定和冻结的 DC ★9 判据。
2. Hook/Skill — 实际触发入口、注入内容和技能执行路径。
3. Capability Index — 跑 `node scripts/build-capability-index.mjs --path <目标>`，记录现有库、唯一主人与调用方。
4. Architecture Truth Map — 对照 `docs/ARCHITECTURE-NOW.md` 的子系统，核实 IPC、合同和实现的 file:line。
5. Gates — 查 `docs/engineering/test-routing.json` 和 `scripts/test-focused.mjs`，列出定向验证、反例与证据。

**已登记核心依赖区前置核对（Upstream-First）**：凡改动碰及 `electron/agentLane/`、`electron/capabilityCore/mcp*`、`src/workbench/generationCanvas/`、`src/design/`，写包装代码前必须先核三项并写进 ★0：(a) 本机已装 vs 最新上游 npm 版本与 changelog；(b) 官方文档 + 2–3 个同类世界一流产品做法；(c) 升级或使用原生框架 API 能否直接**删掉**既有自写代码。

**一次验全（DC ★9 / IA）** 实现线自验，独立线按同一清单一次给齐结论。只因冻结的 ★9 未通过、真实用户缺陷、数据丢失、错误扣费、崩溃或安全问题阻断。措辞、风格及偏好不阻断、不追加轮次。修后仅复验受影响项，红灯原命令不变。全量交 CI。

在 <独立工作树> 的 <任务分支> 跑 `pnpm run delivery:preflight`。按任务书列出用户结果、唯一主人、旧数据去向和明确不做的事。实施前冻结设计卡 ★9 的全部验收项、反例、量具与回滚办法。

先用真实入口证明旧行为失败、合法输入可达；目标测试要能识别无操作和全拦截。再在唯一主人处实现，同提交删旧，不放宽断言或门岗。按 ★9 交「反例 → 结果 → 证据」。

本机跑定向测试和改动文件 ESLint。按公共规矩核对推送档正文、最新 main 与快检，报告提交、命令退出码和未验证项。只按任务授权交付。
