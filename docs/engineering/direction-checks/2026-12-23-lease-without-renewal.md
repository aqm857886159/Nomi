# 方向检查：拿着锁干活却没人续租

**这一处的全图在哪**：表外（主进程提交链：`productionRunLock` 锁、`productionGenerationSubmission` 提交、`submissionOutbox` 发件箱、`productionRunRuntimeEnvelope` 信封）。

### 0. 一句话根因

租约锁把「拿着干活」和「续租」分成两件事交给调用方记：`withLock` 只拿和放，续租靠谁想起来自己写一个定时器。提交那一处没写，同步出图超过 30 秒就被当成丢锁。

回归范围（两个发布版各跑过 45 秒回图）：v0.25.0 落图并存住，v0.25.1 不落图，就是 `387049fb7d` 带进来的。同一条同步路上的不只中转出图：自定义调用脚本（脚本里自己轮询的视频，几分钟都在锁里）、方舟 Seedream 与 Agnes 的出图改图、ElevenLabs / MiniMax / 豆包 / APIMart 的同步配音与音乐音效。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 同步出图超过 30 秒，图回来了落不到节点，卡上给「重试」 | 提交全程持锁，租期 30 秒，没人续；`387049fb7d` 加的「锁还是不是我的」检查这时必红 | 长活持锁、续租靠调用方自觉 |
| 上游超时显示成锁错误 | 抛错后的收尾又查一次锁、又抛，跳过按结局落盘 | 丢锁之后没有唯一的收口 |
| 信封查询与落盘自己写了一份 10 秒心跳 | 同一个需要在第二处手写 | 续租有两个家（其一缺席） |
| 画布提交结果回填查询（`submissionIntent.recordResult`）跨 await 持锁不续 | 同上 | 长活持锁、续租靠调用方自觉 |

### 2. 为什么这一类会一直出现

12-12 那次（`2026-12-12-atomic-batch-ledgers-and-outbox-recovery.md`）要补的是「丢锁以后还能写账」，加了 `assertOwned`。它问了「写之前锁还是不是我的」，没问「正常干活时谁让它一直是我的」。测试也看不见：发件箱的替身派发立刻返回；锁丢失用例是直接把锁文件删掉造出来的，没有一条让真锁配着时钟走过一个租期。

#### 三条体验铁律

- 说了就放进去：慢模型出的图要落到节点上。
- 不适用项：不新增界面、不改确认花钱的闸。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 任何超过 30 秒的新持锁长活都会在收尾时抛丢锁 | 真锁 + 假时钟的慢回调用例（`productionRunLock.test.ts`） |
| 丢锁错误的类名会出现在节点失败卡上，并带一个会再花钱的「重试」 | 慢派发中途换掉锁文件的用例（`productionGenerationSubmissionLock.test.ts`） |

### 4. 靶子独立性检查

目标与判据出自任务书（协调写，动码前）。「不续租」「过期一律判丢不恢复」「把租期改长」三种假修法各有一条用例必须红。

### 5. 这一整块归谁（P0）

这一整块：Run 文件租约「持有多久就续多久」，以及请求出去以后丢锁的收口。
归谁：`electron/productionRun/productionRunLock.ts` 的 `withLock`（续租唯一一处）；收口在 `productionGenerationSubmission.ts` 的 `start`，走已有的重开恢复（`markInterruptedSingleShotUnknown` / `observeAccepted`）。
我们哪里绕开了它：`productionRunRuntimeEnvelope.ts` 的 `withLifecycle` 手写心跳、`submissionIntent.ts` 的 `recordResult` 手动 acquire 跨 await。现成库 `proper-lockfile` 自带定时续租，但发现丢锁只在定时器里异步报，做不了写之前的同步核验，登记在 `self-written.json`，不换。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 提交处再手写一份心跳，或把租期调到几分钟 | 两份心跳；调长租期后被强杀的进程很久没人接得走 | 会：下一个长活照样忘 | 高 | 不推荐 |
| 换一种做法 | 续租收进 `withLock`，删掉信封里的手写心跳；跨 await 的持锁一律走它 | 改动在主进程几个文件，盘上格式不变 | 走 `withLock` 的不会；仍直接 `acquire` 的只剩同步短写（定时器本来插不进去） | 低 | **推荐** |
| 删掉 | 删掉 `assertOwned` | 回到 12-12 之前，两个进程能同时写账 | 不可接受 | 高 | 不推荐 |

### 7. 用户要权衡的核心

无新取舍：租期不变，过期仍然不算自己的。

## 改哪一步以后同类写不出来

跨 await 持锁只有 `withLock` 一个现成写法，续租在它里面，调用方没有「忘了续」这一步可漏。`acquire` 仍公开给同步短写和宿主配置的逐步续（`hostConfigWrite.ts` 在同步代码里自己 `renew`，定时器插不进去）。

## 特征测试清单

- `electron/productionRun/submissionOutbox.test.ts`「锁丢失拒绝恢复」（不放松）
- `electron/productionRun/productionRunRuntimeEnvelope.test.ts`（等锁到期限抛 busy）

## 自查：真窗口对过的预测

用 v0.25.1 构建造出卡住的项目（节点 error、任务 submitting、收据已在信封里），换本分支构建打开两次：节点成功并有图、任务 completed，两次一致，零新请求。所以恢复这一半不需要第二套代码，缺的只是续租。
