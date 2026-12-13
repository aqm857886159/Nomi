# 对抗评审

先读 `docs/engineering/codex/rules.md` 和编排手册 §22。动手前必须写出以下五行 Full-Stack Upstream Trace，每行给本次证据，未涉及的说明原因。

1. Rules — `docs/engineering/rules.json` 中的规则、原决定和冻结的 DC ★9 判据。
2. Hook/Skill — 实际触发入口、注入内容和技能执行路径。
3. Capability Index — 跑 `node scripts/build-capability-index.mjs --path <目标>`，记录现有库、唯一主人与调用方。
4. Architecture Truth Map — 对照 `docs/ARCHITECTURE-NOW.md` 的子系统，核实 IPC、合同和实现的 file:line。
5. Gates — 查 `docs/engineering/test-routing.json` 和 `scripts/test-focused.mjs`，列出定向验证、反例与证据。

**一次验全（DC ★9 / IA）** 实现线自验，独立线按同一清单一次给齐结论。只因冻结的 ★9 未通过、真实用户缺陷、数据丢失、错误扣费、崩溃或安全问题阻断。措辞、风格及偏好不阻断、不追加轮次。修后仅复验受影响项，红灯原命令不变。全量交 CI。

只读核对 <分支> 的 <base>...<head> 与任务书、设计卡、PR 正文。查调用方、老数据、付费边界，逐条看删除的断言、放宽的基线及平行实现是否掩盖真实失败。对照获批画板逐态查证据。用定向测试复现存疑项，必要时在基线对照。

一次交回结论和所有阻断项，每项给出 ★9 编号或具体损失、file:line、复现命令、结果和修法。标明未验证项。不得改代码、提交或推送。
