# 方向检查：目录还没到被说成「没有模型」

**这一处的全图在哪**：表外。链路是目录缓存 `src/config/modelCatalogCache.ts` → 状态 `src/config/modelCatalogStatus.ts` → `useModelOptionsState` → 生成底栏 `InlineParameterBar.tsx` 的发送位。

### 0. 一句话根因

空数组同时表示「还没读到」和「确认没有模型」，生成位因此在目录到达前换成「连接模型」。

### 1. 归类表

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 2026-10-11 走查第 4 条 | 第一帧空清单画成无模型 | 未知被说成空 |
| #1862 | 走查改点击，避开 `data-composer-connect`，产品仍把连接钮放在 `data-bar-segment="generate"` | 只改测试 |

### 2. 为什么这一类会一直出现

冷启动第一次 `models:list` 经常先返回 `[]`，缓存把空数组当成读成功。底栏只排除 `status === 'loading'`，健康度未到时 `deriveModelCatalogStatus` 仍给 `kind_empty`。RW 的「第 3 个 fix 停派」让后续改动改走查而不改这条状态。

### 3. 不改结构的话接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 再改走查选择器，生成位在目录到达前仍是「连接模型」 | `InlineParameterBar.test.ts` 加载中断言 |
| 空读被缓存后，模型到了选择器仍空 | `modelCatalogCache.test.ts` 空读不粘 |

### 4. 靶子独立性

`modelCatalogStatus.test.ts` 与 `InlineParameterBar.test.ts` 锁的是状态和 DOM，不读走查剧本。

### 5. 这一整块归谁

这一整块：目录尚未确认时空清单能不能占住生成位。
归谁：`src/config/modelCatalogCache.ts:170` 的 `getCatalogRows`（空读不入缓存）和 `src/config/useModelOptions.ts:89` 的读取循环（空且未确认就继续等）。
我们哪里绕开了它：#1862 只改 `tests/ux/_spendCardWalk.mjs` 的点击目标。

### 6. 三条路

| 选项 | 做什么 | 推荐 |
|---|---|---|
| 沿原方向修 | 再放宽走查等待 | 否 |
| 换一种做法 | 未知保持 loading；空读不入缓存；确认没有模型才放「连接模型」 | 是 |
| 删掉 | 删掉连接钮 | 否。确认无模型时这颗钮仍是入口 |

本任务的要求已经定了：用户看得到的坏结果同一次修产品，不因 14 天热点停下来只改测试。

### 7. 用户要权衡的核心

目录还没到时，生成位保持发送钮且不可点；只有健康度确认没有模型，才换成「连接模型」。
