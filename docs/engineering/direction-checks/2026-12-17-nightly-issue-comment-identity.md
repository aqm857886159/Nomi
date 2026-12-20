# 方向检查：夜跑问题单上「哪条评论是机器写的新红」由谁说了算

**全图**　夜跑问题单（标题含「夜跑走查失败」）只有一个写入方 `scripts/nightly-walk-summary.mjs` 的 `updateIssue`：正文写本夜汇总和状态账，评论写「新增红项」逐条。读的一方是会话开场雷达 `scripts/daily-radar-session.mjs` 的 `nightlyWalkLine`。人（协调会话）也在同一张单上写定责评论。表外。

### 0. 一句话根因

读的一方靠评论正文里的文字（「新增红项」）认哪条是机器写的新红，写的一方明明在每条评论末尾带了身份标记，两边没共用。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 027d10d08（12-16） | 分支上手动试跑也往 #1121 写「新增红项」，雷达当成 main 的新红（12-15 那条，74 条性能场景） | 读的一方按文字认新红，认不出这条不是 main 定时夜跑写的 |
| 本次（12-17） | 12-15 18:29 人写说明评论引用了「新增红项」、没有「首红 SHA」，雷达把整张单判成读不懂，开场整段夜跑情况消失 | 同上：人写的评论也被按文字当成机器评论 |

### 2. 为什么这一类会一直出现

问题单是人和机器共用的评论流，读的一方却没有身份可认，只能猜。027d10d08 从写入侧堵住了「分支试跑」这个来源，但读的一方仍然按文字认，下一个往评论流里写字的人（定责、更正、引用）照样能把它弄坏。标记 `<!-- nightly-notification:<id> -->` 从 11-09（c25901ec9）起就每条都带，当时只当发送回执用，读的一方没接上。

铁律 ⑩ ⑪ ⑫：不适用（协调工具，不是创作者路径）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 协调把一行机器格式的新红（含「首红 SHA」）抄进定责评论，雷达把它算成又一条新红 | `node --test scripts/daily-radar-session.node-test.mjs`：人写评论不带标记，不进新红列表 |
| 写的一方改了新红行格式，读的一方没跟，雷达报「对不上」或漏读 | `node --test scripts/nightly-walk-summary.node-test.mjs` 的往返测试：真写出来的评论喂给雷达，必须读出那条新红 |
| 别处另起一份标记字面量，两边再分叉 | `grep -rn "nightly-notification:" scripts/ --include=*.mjs \| grep -v node-test` 只应命中 `scripts/lib/nightlyIssueComment.mjs` |

**复查日 2027-01-17**：协调开场雷达一个月内没有再因人写评论报「对不上」或多列新红；有就重开。

### 4. 靶子独立性检查

旧案（12-15 18:29 人写评论）和正例（12-16 15:45 机器评论）都是 #1121 上的原文，不是本线编的。真数据回放：main 上的读法对现在的 #1121 返回 `ok:false`，新读法 `ok:true` 并列出新红。全部拦下（不认任何评论）会让正例和往返测试红；什么都不做会让旧案红。

### 5. 这一整块归谁（P0）

这一整块：夜跑问题单评论的身份（哪条是夜跑汇总写的）和新红行的写读格式。
归谁：我们唯一的主人 `scripts/lib/nightlyIssueComment.mjs:8`（`nightlyCommentMark` / `isNightlyMachineComment`），写入在 `scripts/nightly-walk-summary.mjs` 的 `updateIssue`；做法同 marocchino/sticky-pull-request-comment（https://github.com/marocchino/sticky-pull-request-comment/blob/main/src/comment.ts ，`headerComment` 在评论末尾写隐藏 HTML 注释，按它找回自己的评论）。
我们哪里绕开了它：`scripts/daily-radar-session.mjs` 的 `nightlyWalkLine` 原来用 `String(comment.body).includes('新增红项')` 认机器评论（三处），没用写入方已有的标记；本次删掉，改调 `isNightlyMachineComment`。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 把文字判断收紧（比如要求评论第一行是「新增红项（首次观测点…）」） | 小 | 会：人照抄第一行就又进来 | 继续按文字猜身份 | 否 |
| 换一种做法 | 读的一方只认写入方的隐藏标记，标记收进一个共用文件；再加写读往返测试 | 小，格式不变，旧评论全带标记，无过渡期 | 不会从人写评论进来；写入格式漂移由往返测试拦 | 有人手抄 HTML 注释（极少见） | 是 |
| 删掉 | 雷达不读评论，只读正文状态账里「仍记红」的表 | 中：正文表只列仍红的，不区分「最近 3 晚新转红」 | 不会 | 丢掉「新转红」这一层信息，协调开场要自己比对 | 否 |

另考虑过同时核评论作者（sticky-pull-request-comment 还比对 `author.login`）：写入用的令牌一换，读的一方会把机器评论全部忽略，说成「0 条」——正是「读不懂说成没有」那种错。只认标记。

### 7. 用户要权衡的核心

无：不改创作者看得到的东西，协调工具内部收口。

## 特征测试清单

- `scripts/daily-radar-session.node-test.mjs`「夜跑走查：只认机器写的评论」三条（旧案 / 只有人写评论 = 0 条 / 带标记读不出 = 照旧报对不上），原有夜跑段测试全保留。
- `scripts/nightly-walk-summary.node-test.mjs`「radar round trip」写读往返。
