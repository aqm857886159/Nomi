# 方向检查：一键反馈的多行留言（R18-B，2026-12-14）

**这一处的全图在哪**：表外。按 `docs/engineering/seams.json:2` 的前缀规则，反馈卡没有命中登记项，`docs/engineering/seams.json:174` 登记的是官网社区二维码。`node scripts/fix-churn.mjs src/ui/community/FeedbackReportCard.tsx` 命中 `src/ui/community/` 目录 14 天内第 3 个 fix，前两次涉及两个文件。

设置内嵌页（`src/ui/community/FeedbackShareContent.tsx:205`）、失败弹窗（`src/ui/community/FeedbackShareHost.tsx:46`）、根错误页（`src/ui/ErrorBoundary.tsx:44`）和设计预览（`src/devlab/designLab/v4/states/08-consent.tsx:127`、`src/devlab/designLab/v4/states/08-consent.tsx:142`）共用一张卡。卡内编辑 → `src/ui/community/FeedbackReportCard.tsx:161` 去首尾空白、空留言省略 → `electron/feedback/feedbackReport.ts:285` 组包。

### 0. 一句话根因

反馈设计把一个可选字段限定成了单行，验收又跳过原生控件，漏掉了创作者能否分行核对复现步骤并按原顺序发送。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 12-07 `0b65b3544` 反馈类型越层 | 卡片从主进程实现导入 `FeedbackOccurrence`（`0b65b3544^:src/ui/community/FeedbackReportCard.tsx:1`），修后从共享契约读取（`electron/shared/contracts/feedback.ts:28`、`src/ui/community/FeedbackReportCard.tsx:12`）。 | 跨进程类型归属 |
| 12-09 `bf6493da7` 受控页面跳回首页 | 翻页改变回调引用，触发请求重置（`bf6493da7^:src/ui/community/FeedbackShareContent.tsx:70-76`）。修后区分新请求与受控翻页（`src/ui/community/FeedbackShareContent.tsx:89-96`）。 | 宿主与子页重复决定页码 |
| 12-14 R18-B 留言丢换行 | 旧卡使用 `DesignTextInput`（`3e488cae1:src/ui/community/FeedbackReportCard.tsx:292`），单行控件在 React 读取前已去掉换行。 | 输入控件与内容结构不符 |

### 2. 为什么这一类会一直出现

三次修复共享目录，失效机制各异。本次最早可在设计阶段拦住。`docs/plan/2026-11-01-feedback-delivery.md:154` 选定单行控件，只约定可空、长度和失败保留。`electron/shared/contracts/feedback.ts:41-42` 的注释仍描述单行，类型实际允许可选字符串。旧测试直接调用 `onChange`（`3e488cae1:src/ui/community/FeedbackReportCard.test.tsx:134`），即使传入多行也绕过浏览器对值的处理。

**三条体验铁律**：落在 ⑫ 点了=以为的。点击发送后，普通多行步骤的内部换行应出现在 `feedback.send` 的 `note` 中，留空仍能发送。用下列 DOM 测试对照输入和发送参数。⑩ 草稿参数一致、⑪ 模型选项可达均不涉及。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证 |
|---|---|
| 加宽单行框后，设置页和失败弹窗仍会把两步合成一行。 | 在旧版两个入口分别粘贴两行短文本，比较控件值与发送参数中的换行数，预期均从 1 变成 0。 |
| 只换对控件，旧走查也会找不到留言框。 | 在新卡上运行旧选择器（`3e488cae1:tests/ux/feedback-delivery.walk.mjs:228`、`3e488cae1:tests/ux/feedback-share-center.walk.mjs:186`），预期匹配 0 个单行输入框、1 个可编辑文本区。 |

### 4. 靶子独立性检查

控件和测试同批修改。旧走查把标签写死为 `input`，正确替换也会导致定位失败，未见实际评分回滚证据。独立用 jsdom 给两种原生控件赋同一份两行文本，实测 `input` 丢失换行、`textarea` 保留。验收还要对照发送值，避免只改定位器就通过。

### 5. 这一整块归谁（P0）

这一整块：一键反馈中可选留言的分行编辑、限高和发送，所有宿主共用同一字段。

归谁：[Mantine 8.3.18 Textarea](https://v8.mantine.dev/core/textarea/) 负责多行输入与自动增高，`src/design/forms.tsx:33` 的 `DesignTextarea` 默认开启 autosize。共享卡接收请求（`src/ui/community/FeedbackReportCard.tsx:55`），持有留言（`src/ui/community/FeedbackReportCard.tsx:81`），在 `src/ui/community/FeedbackReportCard.tsx:291-298` 设置 3 至 8 行和 `maxLength={1000}`。

我们哪里绕开了它：`3e488cae1:src/ui/community/FeedbackReportCard.tsx:292` 选用了 `src/design/forms.tsx:29` 的单行组件，发送时已无法还原分行。R18-B 在共享卡中移除该路径，各入口无需自行处理回车或计算高度。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同类问题还会从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 加宽单行框 | 占用横向空间 | 所有入口粘贴时仍丢换行 | 步骤连成一行 | 否 |
| 换一种做法 | R18-B 在共享卡唯一留言位接入 §5 的 Mantine 8.3.18 Textarea | 最少占 3 行 | 共用卡消除单行路径，另建独立编辑器才可能分叉 | 最小窗口需核对展开清单后的发送位置 | **是** |
| 删掉 | 只删可选留言，保留自动摘要和发送，旧队列按原字段投递 | 无法补充复现步骤 | 失去整个输入机会 | 报告缺少操作上下文 | 否 |

### 7. 用户要权衡的核心

多留两行起始空间，让需要说明问题的人能逐行核对步骤，其他人仍可直接发送。

## 特征测试清单（动结构前先锁住）

- 既有行为：`src/ui/community/FeedbackShareContent.test.tsx:96` 检查受控翻页，`src/ui/community/FeedbackReportCard.test.tsx:215` 检查失败保留与重试。
- 本次补齐：`src/ui/community/FeedbackReportCard.test.tsx:179` 检查行数与长度。`src/ui/community/FeedbackReportCard.dom.test.tsx:20` 拒绝单行和禁用反例，`src/ui/community/FeedbackReportCard.dom.test.tsx:35-74` 在中英文下检查 3 → 8 → 5 行及发送值。布局数据与发送桥均为模拟。
- 走查边界：`tests/ux/feedback-delivery.walk.mjs:368` 检查最小窗口可点击性，`tests/ux/feedback-share-center.walk.mjs:185-186` 和 `tests/ux/feedback-share-center.walk.mjs:219` 核对设置页单行样本与报文，尚未锁住多行文本到接收端的全过程。2027-01-14 复查两组卡片测试和两个走查入口，若出现单行控件或内部换行丢失则重开。
