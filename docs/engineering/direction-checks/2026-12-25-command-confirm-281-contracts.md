# 方向检查：命令确认卡合同门岗修复（#281）

**这一处的全图在哪**：表外（`src/i18n/locales/agentPanelV4.ts` 与 `electron/agentLane/laneCodingTools.mts` 的 Contracts 门岗）。

## 0. 一句话根因

两处都是静态门岗的输入/正则边界撞车：新增英文数量文案 `{{count}} declined` 没按 i18next 复数键成对写出 `_one` / `_other`；而 `laneCodingTools.mts` 往 pi 上游命令工具 schema 补单个 `summary` 字段时，辅助函数的 TS 形参恰巧命名为 `parameters`，落在 `check-tool-face` 的 12 行正则窗口内被误判为手写工具声明。

## 1. 归类表

| 报错 / 问题 | 直接原因 | 类 |
|---|---|---|
| `check:i18n`：`agentPanelV4.toolGroupSomeDenied => {{count}} declined` | `check-i18n-count-plural-lib.mjs` 的状态词表不含 `declined`，未拆成 `_one` / `_other` | 词典键形态未满足复数门岗 |
| `check:tool-face`：`electron/agentLane/laneCodingTools.mts:257` | `SHELL_SUMMARY_PARAM.description` 距 `function withShellSummaryParam(parameters: object)` 仅 3 行，`parameters:` 命中 `SCHEMA_KEY` 正则窗口 | 文本窗口正则误伤 TS 形参标注 |

## 2. 为什么这一类会一直出现

- 词典侧：新增 `{{count}} <word>` 文案在写入时没有类型层强制区分单复数后缀，只能靠 `check:i18n` 事后拦截。
- 工具面侧：`scripts/check-tool-face.ts` 用行窗口正则 `\b(?:parameters|inputSchema)\s*:` 扫手写工具形状，区分不了对象字面量属性与函数形参类型标注。
- 三条体验铁律：不适用（本次仅修正合同门岗失败，不改产品交互语义；⑩ ⑪ ⑫ 均不涉及）。

## 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 词典再新增 `{{count}} <不在 states 集合的词>` 仍会被 `check:i18n` 拦 | `pnpm exec tsx scripts/check-i18n-key-parity.ts` |
| 在 `description: '...'` 附近 12 行内写出 `parameters: T` 的 TS 函数签名仍会被 `check:tool-face` 误报 | `pnpm exec tsx scripts/check-tool-face.ts` |

## 4. 靶子独立性检查

两道门岗均由仓库公共脚本独立维护，非本分支编写。本次未修改任何门岗规则、未加豁免表条目、未改动既有测试预期。

## 5. 这一整块归谁（P0）

这一整块：i18n 复数键命名与上游 `pi-coding-agent` 命令工具 schema 包装
归谁：`src/i18n/locales/agentPanelV4.ts:214`（复数键遵循 `i18next` CLDR `_one`/`_other` 规则，由 `scripts/check-i18n-key-parity.ts:13` 校验）；`electron/agentLane/laneCodingTools.mts:260`（上游 `@earendil-works/pi-coding-agent` 的 `bash`/`powershell` schema，不属 Nomi `verbs/`）
我们哪里绕开了它：未绕开上游；`toolGroupSomeDenied` 当初未按同文件 `processAttempts_one`/`_other` 惯例拆分，`withShellSummaryParam` 的形参名 `parameters` 触发了 `scripts/check-tool-face.ts:85` 的正则窗口。

**成熟实现对照（必填）**：L1 遵循 `i18next` 官方 pluralization 规范（https://www.i18next.com/translation-function/plurals ）使用 `_one` / `_other` 后缀，`t(key, { count })` 自动选取。工具 schema 侧延续仓库 `electron/agentLane/laneCodingTools.mts` 直接复用 `@earendil-works/pi-coding-agent` 工厂定义并仅以 `Object.defineProperties` 保留元数据补充可选 `summary` 字段；不将其塞进 `verbs/`，也不引入 `devDependencies` 中的 `typebox` 到生产运行时。

## 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | `toolGroupSomeDenied` 拆 `_one`/`_other`；`withShellSummaryParam` 形参改名 `baseSchema` | 极小，不碰门岗与运行时行为 | 门岗正则若遇同类形参名仍可能误报，但本次零豁免、零弱化 | 极低 | 是（本 PR 最小修复） |
| 换一种做法 | 把 `check-tool-face.ts` 改为 AST 解析对象字面量属性 | 需改公共门岗并补正反例自测，超出本任务范围 | 可根治形参名误伤 | 中 | 后续独立 PR |
| 删掉 | 删掉 `summary` 字段或 `toolGroupSomeDenied` 文案 | 直接丢失确认卡摘要与拒绝计数提示 | 不适用 | 高（损用户体验） | 否 |

## 7. 用户要权衡的核心

以 2 个文件、5 行零行为变更修复两处合同红灯，不扩大到门岗 AST 重构，也不往 `TOOL_SHAPE_EXEMPTIONS` 塞文件级豁免。

## 特征测试清单

- `src/workbench/ai/v4/agentPanelV4Collapse.test.ts`：已钉住 `toolGroupSomeDenied` 混拒绝、混失败与全拒绝分支（调用 `t(..., { count })` 不变）。
- `scripts/check-i18n-key-parity.ts`：实跑通过（7667 keys，zh-CN ↔ en 锁步）。
- `scripts/check-tool-face.ts`（`scanOwnerDrift` 对 `electron/agentLane/laneCodingTools.mts`）：实跑返回 `[]`。
