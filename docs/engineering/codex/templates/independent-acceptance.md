# 独立验收

先读 `docs/engineering/codex/rules.md` 和编排手册 §22。动手前必须写出以下五行 Full-Stack Upstream Trace，每行给本次证据，未涉及的说明原因。

1. Rules — `docs/engineering/rules.json` 中的规则、原决定和冻结的 DC ★9 判据。
2. Hook/Skill — 实际触发入口、注入内容和技能执行路径。
3. Capability Index — 跑 `node scripts/build-capability-index.mjs --path <目标>`，记录现有库、唯一主人与调用方。
4. Architecture Truth Map — 对照 `docs/ARCHITECTURE-NOW.md` 的子系统，核实 IPC、合同和实现的 file:line。
5. Gates — 查 `docs/engineering/test-routing.json` 和 `scripts/test-focused.mjs`，列出定向验证、反例与证据。

**一次验全（DC ★9 / IA）** 实现线自验，独立线按同一清单一次给齐结论。只因冻结的 ★9 未通过、真实用户缺陷、数据丢失、错误扣费、崩溃或安全问题阻断。措辞、风格及偏好不阻断、不追加轮次。修后仅复验受影响项，红灯原命令不变。全量交 CI。

验收线 <编号> 必须独立于实现线。在隔离工作树核对 <HEAD> 和任务书，只读验收，与 CI 并行。先用临时副本验证无操作、全拦截均使目标测试失败（任务书注明全拦截不适用的除外）。再按 ★9 跑真实流程，界面项亲看中英截图。付费验证归协调，不擅自花费。

一次交回「判据 / 反例、命令、预期、实测、证据」和未验证项，注明结论、HEAD、验收线编号、报告链接，供合并前填写 `## 独立验收`。不改被验代码，不提交或推送。
