# W1 任务 3：生成失败 → 看懂原因 → 改好重来（英文暗色）

- 实例：`--locale en --theme dark --size 1440x900 --vendor fake-apimart --vendor-fail-task 1`，全新隔离资料
- 与中文亮色那遍同一条路，只换语言与配色，便于对照

## 结论

失败 → 重试 → 出图这条闭环在英文暗色下同样通：重试后换了新的运行、新的任务号，图上真的出来了。

但「看懂原因」这一格，**英文比中文更差**：界面写 `See Technical details for the full response.`，而这一行的 `Technical details` 按钮在英文里被挤出底栏变成 0×0，只能从 `…` 菜单里点，点了又没反应。中文那边同样的按钮是看得见、也点得开的。用户按界面指的路走，走到的是死路。

## 逐步

| # | 做什么 | 界面反应 | 耗时 | 备注 |
|---|---|---|---|---|
| 1 | 起实例（`--vendor-fail-task 1`） | 就绪 | 10.6 s | `00-start` |
| 2 | 点 `New blank project` | 进入创作页 | 1044 ms | |
| 3 | 切到画布、选中图片节点 | 节点底栏露出 | 1928 ms | |
| 4 | 点提示词区 → 填文案 | | 917 + 505 ms | 文案 `A latte on a wooden cafe table, warm morning light, cinematic` |
| 5 | 点 `Generate asset` | 首反馈 17 ms，沉降 1560 ms，**`sawSpinner=false`** | 2470 ms | `02-generating`：点了和没点一样 |
| 6 | 约 4 秒后 | 浅红卡：`generation failed upstream` / `See Technical details for the full response.` / 按钮 `Retry · Switch model · Copy details · …` | — | `03-failed` |
| 7 | 点 `…`（aria `More`） | 菜单两项：`Report issue`、`Technical details` | 949 ms | `a1-en-overflow-menu` |
| 8 | 点菜单里的 `Technical details` | **无任何变化**（`aria-expanded` 仍 `false`，DOM 无新增 `<pre>`，正文长度不变） | 930 ms | `a2-en-canvas-after-click`；详见 `../forensic-A-tech-details.md` |
| 9 | 点 `Retry` | 首反馈 40 ms，沉降 1649 ms，**`sawSpinner=false`** | 2458 ms | 与中文一样「按下去一动不动」 |
| 10 | 等约 8 秒 | 图上出来，顶栏计数 `1/1` | — | `05-retry-result` |

## 数据层对照（`run.json`，两笔各一份）

失败那一笔：

```
run.status     = needs_attention
job.jobId      = generation-canvas-run-gen-v2-image-…-1b03e9250d513991
job.status     = needs_attention
errorCode      = provider_task_failed
providerStatus = failed
providerTaskId = mcp-l2-1
attempt        = 1
lastPollAt     = 2026-12-13 16:07:31Z
```

重试那一笔（全新运行）：

```
run.status     = completed
job.jobId      = generation-canvas-run-gen-v2-image-…-b5883898ab6af355
job.status     = ready
errorCode      = （无）
providerStatus = succeeded
providerTaskId = mcp-l2-2      ← 新任务号，确实是重新提交
lastPollAt     = 2026-12-13 16:09:59Z
```

两笔 `jobId`、`runId`、`providerTaskId` 全不同，说明重试不是拿旧任务重放。原始 `run.json` 与主进程日志已拷到实例证据目录的 `capture/`，`down` 之前拷的。

## 看不懂的地方（原样抄）

- `generation failed upstream` —— 英文这里比中文「生成失败」多说了「上游」，能猜到是服务商那一侧；但 `upstream` 是工程词，普通用户不知道指谁。
- `See Technical details for the full response.` —— **指路牌指向一个点不开的地方**（英文下入口还被挤进 `…`）。
- `No usage estimate yet` —— 生成前悬在数量旁的 tooltip，最需要价格的时候说估不出来。

## 花钱

假供应商，0 花费。失败那笔 `providerStatus=failed`，未结算。

## 一串数字

- 总步数：10 步（含 1 次起实例）
- 界面总耗时（不含等模型）：约 9.6 秒
- 卡住 1 次（`Technical details` 从菜单点了不生效），看不懂 3 处
