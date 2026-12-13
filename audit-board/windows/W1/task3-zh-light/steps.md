# W1 任务 3：生成失败 → 看懂原因 → 改好重来（中文亮色）

- 实例：`--vendor-fail-task 1`，让第一笔生成由供应商侧判失败
- 这一步同时是给协调的**错误码取证**：`provider_task_failed` 那条路的界面文案与 `run.json` 对照

## 结论

失败 → 重试 → 出图，**这条闭环是通的**：重试后新建了一次运行（新 `providerTaskId`），状态回到 `ready`，`errorCode` 清空，图上真的出来了。

但**「看懂原因」这一格不合格**：界面只写「生成失败」+「完整的原始报文见『技术详情』」，而「技术详情」点了**没有任何反应**。用户拿不到原因，谈不上「改好重来」，只能靠反复点重试。

## 逐步

| # | 做什么 | 界面反应 | 耗时 | 备注 |
|---|---|---|---|---|
| 1 | 起实例（`--vendor-fail-task 1`） | 就绪 | 11.2 s | |
| 2 | 进画布、选中图片节点 | | 3377 ms | |
| 3 | 点提示词区 → 填文案 | | 907 + 523 ms | |
| 4 | 点「生成素材」 | `sawSpinner=false` `sawProgress=false`，1.3 s 沉降 | 2665 ms | **提交后毫无「在生成」的信号** |
| 5 | 约 3 s 后 | 节点变浅红卡：「生成失败」/「完整的原始报文见『技术详情』。」/ 按钮「重试 · 换个模型 · 复制详情 · 反馈问题 · 技术详情 >」 | — | `03-failed` |
| 6 | 点「技术详情」 | **界面无变化**（页面正文里查不到任何新增详情文本，也无 `[role=dialog]`） | 955 ms | `04-tech-detail`；与任务 2 第 6 步同一处毛病 |
| 7 | 点「重试」 | 首反馈 58 ms，1.6 s 沉降，**`sawSpinner=false`**——界面看起来和没点一样 | 2147 ms | 上一轮报的「重试按下去一动不动」原样复现 |
| 8 | 等约 8 s | 图上出来 | — | `06-retry-result` |

> **订正（2026-12-13 英文暗色那一轮补测）**：第 6 步「点技术详情无变化」这一条不成立。用 `read` 探针复测，中文画布卡点下去 `aria-expanded` 由 `false` 变 `true`，出现「服务商原话：…（taskId=mcp-l2-1, kind=text_to_image）」。当时判成打不开是点错位置。真正打不开的是**英文**画布卡（按钮被挤成 0×0）。详见 `../forensic-A-tech-details.md`。

## 落盘（`run.json`）对照

失败那一笔：

```
run.status   = needs_attention
job.status   = needs_attention
errorCode    = provider_task_failed
providerStatus = failed
providerTaskId = mcp-l2-1
attempt      = 1
```

点「重试」之后：

```
run.status   = completed
job.status   = ready
errorCode    = (无)
providerStatus = succeeded
providerTaskId = mcp-l2-2      ← 换了新任务号，说明是一次全新提交
```

所以「重试后至少要换掉 taskId」这一条**数据层已经做到了**；缺的是**界面上让用户看见它真的换了、真的在跑**。

## 看不懂的地方（原样抄）

- 「这一轮没跑完」/「生成失败」——不说哪一轮、不说哪一方（模型 / 网络 / 额度 / 内容审核）。
- 「完整的原始报文见『技术详情』。」——中文下这个按钮能打开（见上方订正），所以这句话本身指得对；**英文下才是指向死路的指路牌**（入口挤成 0×0）。
- 「暂时比不出这次用量」——生成前悬在按钮旁的 tooltip，最需要价格的时候说比不出来。

## 花钱

假供应商，0 花费。失败那笔 `providerStatus=failed`，`cost/credits` 未结算（假供应商回 `credits_cost: 1.5` 但任务判失败，实际未扣）。

## 一串数字

- 总步数：8 步
- 界面总耗时（不含等模型）：约 13 s
- 卡住 1 次（技术详情点了不开），看不懂 3 处
