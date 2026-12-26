# 方向检查：模型还没开口时等多久、谁来掐、掐了怎么说

**这一处的全图在哪**：`electron/agentLane/laneProviderGuard.mts`（预算与重发上限）→ `laneStreamObserver.mts`（计时）→ `laneHostDrive.mts`（重发）→ 红条与反馈码。`docs/engineering/seams.json` 表外。

本页由实现线自己写（没有另派独立复盘线），独立验收时请一并复核。

## 0. 一句话根因

「对面还在不在干活」在传输层拿不到事实，只能靠时间猜；猜的预算分成几份、散在看门狗、传输库缺省值和重发循环里，改一处就露出另一处。

## 1. 归类表

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 49bdfd822d | 流内错误与截断没归一 | 掐了怎么说 |
| 429d1de701 | 重试熔断与错误投影分散 | 谁来重发 |
| 0cf62056eb | 红条丢掉真实失败 | 掐了怎么说 |
| 本次（用户反馈） | 正文之前另有 90 秒一档，想得久的模型被掐断重发 | 等多久 |
| 本次（删 90 秒后露出） | 坏代理一直靠这 90 秒兜住，隧道本身没有超时 | 等多久 |

同目录其余 fix 属执行前拦截、花钱恢复，不是这一类（见 `2026-12-22-lane-execution-gates.md`）。

## 2. 为什么这一类会一直出现

每一段等待（建隧道、建连、响应头、第一段正文、两段之间）没有各自写明归谁，一档看门狗顺手兜了别人的段，删改时看不出它兜着什么。三条体验铁律：⑩ 说的=摆的、⑪ 能选到不适用（不涉及生成参数）；⑫ 点了=以为的适用：点了发送，以为模型在干活、没说停就不该被掐掉重发。

逃逸账本 `FB-agent-first-response-cutoff` 结账挂的类检查：`tests/agent-runtime/observer.test.mts`（生产预算下的矩阵）。

## 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 某种传输路（新代理类型）建连没有超时，要等满 300 秒 | 假服务收下连接不回话，量停下的秒数 |
| 新调用方自己包一层更短的超时 | `git grep -n "setTimeout" electron/agentLane` 看是否出现第二份模型等待预算 |

## 4. 靶子独立性检查

走查的 Agent 空闲时限原来引用被删掉的档，本次改为引用 `LANE_FIRST_TOKEN_MS`，同一份常量，不另写数。没有「修对了反而掉分」的先例。

## 5. 这一整块归谁（P0）

这一整块：一次模型请求从发出到开口，每一段等多久、超时后发不发第二次
归谁：传输段归 undici 6.19.8（https://github.com/nodejs/undici/blob/v6.19.8/docs/docs/api/ProxyAgent.md 的 clientFactory、Client 的 headersTimeout）；模型段归 `electron/agentLane/laneProviderGuard.mts:1`
我们哪里绕开了它：在库之上多加了 90 秒首响应档（`electron/agentLane/laneProviderGuard.mts` 原 `LANE_FIRST_RESPONSE_MS`）兜住了本该归传输库的建隧道超时

**成熟实现对照**　https://github.com/openai/openai-node ：正文之前只有一份请求超时（默认 10 分钟）、有限次重试。https://code.claude.com/docs/en/errors ：超时只再发有限次，之后交给人。可直接接的是 undici 自带的 `clientFactory` 超时，本次已接。看门狗保留自写：pi 只在响应头到达时发 `start`，没有可配的「第一段正文」时限。

## 6. 三条路对比

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 把 90 秒调大 | 改一个数 | 会，从下一个想得更久的模型出现 | 坏结果只是推迟 | 否 |
| 换一种做法 | 每段归一个主人：建隧道归 undici，正文之前归一份预算（本 PR 做） | 改代理分发器，影响所有走代理的请求 | 响应头那一段不会；新传输路仍需量 | 慢代理超过 30 秒会报错 | 是 |
| 删掉 | 删看门狗全靠传输缺省值 | 改得少 | 会：本机与私网路由关掉了传输超时，永远不收尾 | 回合挂死 | 否 |

## 7. 用户要权衡的核心

坏掉的服务要多等一会儿才知道，换来想得久的模型不被掐断、不重复花钱。

## 特征测试清单

`tests/agent-runtime/observer.test.mts`、`tests/agent-runtime/lane-resilience.test.mts`、`electron/systemProxy.test.ts`。
