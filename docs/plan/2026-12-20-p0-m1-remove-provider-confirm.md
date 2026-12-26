# P0-M1 第二轮 · 由创作者决定删除范围

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

创作者要能在 Nomi 里看清 AI 助手提议删除哪些模型、是否会失去连接和密钥。关掉确认框或中断任务后，目录应保持原样。创作者同意后，指定模型或整个连接必须确实消失。只拦请求、始终不删也算失败。

## 先查别人

- [MCP 表单询问](https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation)由客户端收集答复。发起删除的外部客户端也能作答，无法凭此证明创作者在 Nomi 里确认过。
- 复用[主窗口决策通道](../../electron/capabilityCore/rendererBridge.ts)的 `requestRendererDecision`。它核对收件窗口、帧和来源，避免另一个窗口替答。
- 复用[危险操作确认框](../../src/design/confirmDialogStore.ts)的 `confirmDialog`。只有明确确认才返回真，关闭或取消都保留原目录。
- 复用[目录事务](../../electron/catalog/catalogStore.ts)的 `mutateCatalog`。在同一份目录上复核提案并执行删除，模型范围与整连接范围分别处理。

## 证据与选择

原接入方案把删除声明为不可逆操作。基线的写入口却能把省略或过滤后为空的列表解释为整家删除。第一轮把决定交给外部宿主，客户端可以自己回答，无法证明是创作者在 Nomi 里按下按钮。[方向复盘](../engineering/direction-check/2026-12-20-p0-m1-remove-provider-confirm.md)记录取舍。

沿用应用内的 `requestRendererDecision` 与 `ConfirmDialogHost`。主进程按目录生成展示信息，密钥只传是否已保存。确认时在同一目录事务里重新核对指纹、连接、密钥、模型、映射和依赖关系。取消信号终止等待，迟到的答复无效。确认没有倒计时。

## 使用与迁移

- `nomi_read target=models` 给出指纹，模型清单为空时也能用它提议删除已知的连接。指定 `target: "models"` 和非空 `modelKeys` 时只删列出的模型及其映射，保留连接、密钥及其他模型。
- `target: "connection"` 删除整个连接、所有模型及已存密钥。需密钥的内置连接可重新保存密钥来恢复内置模型，已单删的模型仍保持删除。原密钥无法恢复。
- 旧调用缺少目标时直接拒绝。调用方须明确选择目标后重新提案。没有目录格式迁移。无窗口时需打开 Nomi 再发起，用户拒绝或取消后停止。
- 复用现有全局危险操作确认框。中英文各查两类删除，覆盖已存密钥、无密钥、内置重连、单个和多个模型。列表显示前五项及总数。

## 验收

按[根因合同](../fixes/2026-12-20-p0-m1-remove-provider-confirm.root-cause.json)中的回归清单核对目录落盘字节、保留项和成功结果。旧版向导和助手接入的模型都要能在确认后单独替换，原密钥和其他模型保持不变。真实 MCP 走查从隔离目录读指纹，在 Nomi 取消一次、确认一次，再读目录。
