# 方向检查：发送前失败的原因，走到卡面就没了（RW）

**这一处的全图在哪**：交接处 `upstream-error-reason`（`docs/engineering/seams.json`，「上游错误 → 创作者看见的原因」，全图 `docs/plan/2026-11-22-gen-chain-s4.md`）。那张图画的是「上游回了话」这一半；本文补的是另一半：请求没离开本机时，原因从哪产生、经过哪几层。

```
守卫（本机拒发，约 20 处，多数是一句话的裸 Error）
  → 两处包装 new SubmissionNotDispatchedError(一句话, 离没离开本机)
      electron/productionRun/submissionIntent.ts:412            画布单镜、分镜表
      electron/productionRun/productionGenerationSubmission.ts:387   花钱卡、整批、外部客户端
  → IPC / 结算编码：有 code + reason 就编成 {code:'submission_not_sent', reason}
      electron/tasks/taskIpcGuard.ts:22-31、electron/tasks/generationSettlement.ts:38-48
  → 判定唯一主人 electron/shared/observability/errorTaxonomy.ts
      :226 见到 submission_not_sent 就给「没有发出去」，排在认原因的检测器前面
  → 节点卡 / 分镜表 / 任务中心 / 反馈；花钱卡另有自己的兜底句（src/i18n/locales/agentPanelV4.ts:634）
```

## 0. 一句话根因

「离没离开本机」（管钱和重试）和「为什么没发」（给人看）挤在同一个机读码上：包装层只收一句话，于是原因只能靠那句话里碰巧带着的记号活下来，没带记号的全部塌成一类。

## 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 没填密钥、模型没发布，卡上只说「没有发出去」 | `executableModel.ts` 抛裸句子；包装后 `errorTaxonomy.ts:226` 先认「没发出去」 | 原因没有自己的身份 |
| 参考超上限、参考发不出 | `referenceReachability.ts`、`taskParamsGuard.ts` 抛裸句子 | 同上 |
| 自接脚本自己抛错 | `customCallRunner.ts` 的原话只进技术详情 | 同上 |
| `runtime.ts:427`、`shared/modelAvailability.ts` 两处注释自陈「包装后分类器先读码，所以一句话不够，补一个码」 | 一处一处给守卫挂码绕过去 | 绕路而不是修载体 |
| `errorTaxonomy.ts:226` 的三个 `asset-*` 豁免 | 素材类原因被「没发出去」盖住后单独放行 | 判定顺序的特例 |
| `9c54a738db` / `caab1087ec`（2026-12-16）「请求没出门就如实说没有发出去」 | 服务商没回话的 `input` 也归进 `submission-not-sent` | 又开一条进这个大桶的路 |
| `productionGenerationSubmission.ts:389` `generation_reference_scope_changed` 单独带码 | 同上：靠改写 `code` 保原因 | 绕路；而且改写后丢了 `submission_not_sent` |

## 2. 为什么这一类会一直出现

前两次为什么没收住：

- **2026-12-06**（码表收成唯一主人）只收了**判定端**。载体仍是「一句话 + 一个码」，没有「原因」这一格；新守卫写一句裸 `Error` 完全合法，类型和门岗都不拦。
- **2026-12-16**（400 猜参数）把「服务商没回话」的情形也指向 `submission-not-sent`，并在码表里写明「拦它的是哪一道我们分辨不了，所以不分路」。分辨不了不是事实：每一道守卫在抛错那一刻都知道自己是哪一道，是包装层丢的。

结构原因：构造口 `constructor(message: string, reason)` 让「包一层就丢原因」在类型上完全合法。

### 三条体验铁律

落在 **⑫ 点了=以为的**：点生成没发出去，创作者以为卡上会告诉他缺什么、按哪颗能解决；实际只拿到一句猜测和一颗「换个模型」。⑩ ⑪ 不适用。

## 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 下一个新增的发送前守卫默认塌进「没有发出去」 | 在任一守卫前加一句裸 `throw new Error('x')`，经画布路喂 `decideProblem`，得 `submission-not-sent`，且 typecheck / 门岗全绿 |
| 再修一次就是第 6 个按单个守卫挂码的绕路 | `git grep -n "submission_not_sent" -- electron` 里解释绕路的注释只增不减 |
| 花钱卡和节点卡对同一失败继续各说各话 | 同一个缺密钥失败分别走画布与花钱卡，两处句子不同 |

## 4. 靶子独立性检查

现有尺子 `unsentAttemptClaim.matrix.test.ts`、`claim-unsent-retry.walk.mjs` 断言的是「没有发出去」那一句。它们要守的是钱（认领释放还是对账、供应商收到几笔），不是那句话；改句子时只改文案断言，钱的断言一条不动。判「修对没有」的新尺子按诊断报告甲-1 表逐行喂真守卫，由报告（另一条线）先写出期望。

## 5. 这一整块归谁（P0）

这一整块：请求没离开本机时，原因从守卫到创作者眼前的全程（载体、判定、各出口投影）。
归谁：我们自己的唯一主人——判定归 `electron/shared/observability/errorTaxonomy.ts:374`（`decideProblem`），原因载体归 `electron/shared/generationDefiniteSendRefusal.ts:9`；语义标准 RFC 9457（https://www.rfc-editor.org/rfc/rfc9457.html ）。
我们哪里绕开了它：`electron/productionRun/submissionOutbox.ts:21`（构造口只收字符串）、`errorTaxonomy.ts:226`（先认「没发出去」再认原因）、`src/i18n/locales/agentPanelV4.ts:634`（花钱卡自备兜底句）、`electron/runtime.ts:427` 与 `electron/shared/modelAvailability.ts:125-135`（单点挂码绕过）。

**成熟实现对照**

- axios 包装错误走唯一口 `AxiosError.from(error, code, ...)`：收原错误对象，保留 `cause`，沿用原码（`code || error.code`）。https://github.com/axios/axios/blob/v1.x/lib/core/AxiosError.js
- AI SDK 每种原因一个带标记的错误类（`LoadAPIKeyError`、`NoSuchModelError`），基类收 `cause`，认它用标记不用认文字。https://github.com/vercel/ai/blob/main/packages/provider/src/errors/load-api-key-error.ts 、https://github.com/vercel/ai/blob/main/packages/provider/src/errors/ai-sdk-error.ts

能直接接的是做法（收原错误、原因自带身份），不是库：我们的原因要穿 IPC、落盘、翻两种语言，且和「钱有没有花」分开记，这是领域约束。

## 6. 三条路对比

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 继续给单个守卫挂码 | 每次很小 | 会：新守卫默认丢原因 | 绕路越积越多 | 否 |
| 换一种做法 | 构造口只收原错误；守卫给码进唯一码表；判定先看结构化原因，「没发出去」最后兜底且单独带着只管钱和重试 | 约 20 处守卫定码、两种语言句子 | 不会：构造口在类型上丢不掉原因，裸错误由门岗拦 | 牵着钱，要逐状态对拍 | 是 |
| 删掉 | 最小可删单位：`:226` 整条分支。删后靠文字检测器认 | 很小 | 会，换成认错字（缺密钥原话含 "API key" 会被判成服务商鉴权失败） | 本机失败被说成服务商拒绝 | 否 |

「换一种做法」里同一刀删掉：`generation_reference_scope_changed` 单独改写码、三个 `asset-*` 豁免、`runtime` 与 `modelAvailability` 绕路挂码、按中文字面认回的三种、花钱卡兜底句、「常见原因：…」。

## 7. 用户要权衡的核心

卡上说得准，代价是每一道发送前守卫都要有名字，新加守卫时多写一个码和两句话。

## 牵钱的五处，实现时逐条守住

1. **线上载荷**：`{code:'submission_not_sent', reason}` 两格一格不动，原因是**新增字段**。`taskIpcGuard`、结算、`generationTelemetry` 继续只凭这两格判钱。
2. **取原因只从 `SubmissionNotDispatchedError` 起步**，沿它的 `cause` 找；别的包装（结果未知、对账）不下钻，否则会把里面的 5xx 翻出来给「重试」。
3. **「先判原因」= 先判结构化码**，不是把 `:226` 挪到底让文字检测器跑。没离开本机时，服务商侧的类（auth / balance / quota……）必须走不到。
4. **`DefiniteSendRefusal` 不是纯标签**：`productionProviderPreparation.ts` 见它就把作业落 `needs_attention`。钥匙串锁住、上传失败这类暂时情形不实现它；原因码走另一个只管「说什么」的接口，放在同一文件。
5. **新码在 `NOMI_ERROR_ONLY_BEFORE_SUBMIT` 记 true**：取回出口 `retrievalStageError` 按消息里的码改挂取回阶段码，所以新原因必须仍用同一个消息记号，不能只放在结构化字段里，否则已付费任务会在查询阶段被说成「没发出去」。

## 重试给不给（一条规矩）

卡上：同一份请求，人去别处修好（密钥、发布、脚本、接入）以后原样再发就能成的，次按钮留「重试」，主按钮仍是去解决它的那个动作；得改这个节点自己的内容才能成的（参考超上限、参考发不出），不给。「原样再按不会成功就不给重试」说的只是主按钮和这两类；早先把它套到所有发送前失败上，会让整组重试一个也带不上，是收掉了能力。

整组「重试失败的 N 个」和任务中心「全部重试」：不按按钮名猜，只读原因表的必填列 `unchangedResend`（什么都不改、从画布原样再发会怎样）。参考超上限是 `trimmed-request`：画布会把参考截到上限再发，批量一点就少发几张还照常收钱，所以不带；改好后在节点上点「生成」或在「整组生成」的勾选卡里勾上。参考发不出是 `stops-here`（还停在本机，0 请求），带上。`stops-here` 的每一类由 `electron/runtime.unchangedResend.test.ts` 量请求数。

## 开机网络设置那一条（另开，这个 PR 不做，维持「结果未知」；协调记进待办）

只有同时满足三条才判「没发出去」：① 本进程启动以来从未成功建立过任何出网路由；② 这次派发的账本里可能花钱的交出次数为 0；③ 没有起过子进程。任一条证明不了维持「结果未知」。

## 特征测试清单（动结构前先锁住）

- `electron/productionRun/unsentAttemptClaim.matrix.test.ts`：认领释放 / 对账、供应商收到几笔。
- `electron/productionRun/submissionIntent.test.ts`、`submissionOutbox.test.ts`、`electron/telemetry/taskSettlement.test.ts`。
- `src/workbench/observability/failureExits.parity.test.ts`。
- 待补（本分支代码提交前先写）：五种发送前失败现状都得 `submission-not-sent`；老存盘记录（`{code:'submission_not_sent'}` 无原因字段）打开句子不变。

## 追加（2026-12-23）：换了抛法的中文句子从基线里「消失」了

本分支把一批报错改成带原因码的写法后，`check:i18n-visible-text` 报基线「自动收缩 9 处」。句子一句没少，是扫描器按写法认（只认内置 `Error` 的第 1 个参数）。原因载体换了，量具没跟着换，门岗把「看不见」记成了「清掉了」。

这次做的：认本分支用到的三种写法（`PreSendError` 第 2 个参数、`invalidAsset`、先存常量再抛），基线一个数不动，反例测试四条（三红一绿）。

这仍是按名字点写法，下一种新写法还会漏。终点是按类认（任意 `*Error` 的任意参数，加同文件小函数转手）；试跑会多出约一百处主干上早就有、没记账的中文，清单在 PR 正文，要单独一件清账后再换认法，本分支不做，也不把它们写进基线。

## 2026-12-26 补查 #46 · 原因传到批量队列时再次丢失

同一条原因链还要经过调度。创作者点「生成剩下 N 张」，遇到断网时需要保留排队镜头，恢复网络后自己决定继续或取消。首镜已经失败，继续只发排队项。

- **丢失点**　修前 `generationRunController.ts:326` 把分类压成是否计数，`generationQueueStore.ts:176` 只看次数，`TaskCenterPanel.tsx:479` 和通知一律报三连败。网络未就绪和发送中断都能触发。此前的卡片修复保留了错误原因，调度没有沿用。
- **归属与取舍**　沿用现有分类，批次暂停原因归 `src/workbench/generationCanvas/runner/generationQueueStore.ts:163` 的 markSettled。降低全局阈值会让普通单次失败误停，只换提示仍会多发。删除控制器到队列之间只传计数的限制，由同一次结算决定暂停和原因，两个提示读取同一批次。已有并发请求照常结算，不能据此重发。
- **⑫ 验收**　任务书给出判据。`src/workbench/generationCanvas/runner/generationQueue.test.ts` 用单并发记录执行器调用。保持旧实现会多发，全部拦下则继续后没有结果。两种网络错误均应只发首镜，继续后余下各一次。普通失败前三次的暂停状态应依次为否、否、是。中英文网络提示均不得报三连败。此次未运行用例。
