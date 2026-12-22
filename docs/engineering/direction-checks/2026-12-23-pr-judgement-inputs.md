# PR 正文判据的输入一致性（REV-DET-CHECKS-01）

全图（表外）：pr-open 或 pre-push-contracts → check-pr-judgement → pr-body-criteria → lib/prBodyLines。

### 0. 一句话根因

入口各自拼装子进程参数时，丢失了标题和时间是否存在的信息。

### 1. 归类表

|问题|直接原因|类别|
|---|---|---|
|归属检查漏判|开 PR 时只把标题传给 gh|遗漏字段|
|缺失时间变成文本|有标题就写入时间|字段耦合|
|验收线串行|冒号后的空白吞掉换行|字段越界|
|概念登记失效|函数迁移后仍指向重导出|定义位置漂移|

### 2. 为什么反复出现

两处调用共用判据，输入却各自组装。原有开 PR 夹具只改 CLAUDE.md，无法触发源文件的归属要求。这里影响交付检查，创作界面的体验铁律不适用。

### 3. 可验证预测

漏传标题会让修改 src 的 fix 草稿绕过归属检查。允许跨行取值会把空验收线下一行的文字认成验收人。

### 4. 靶子独立性检查

以实际提交给 gh 的标题和报告同一行的姓名为准。有效时间须原样传递，缺失时间不得生成占位字符串。

### 5. 这一整块归谁

这一整块：PR 正文与归属判据的输入和裁决
归谁：scripts/pr-body-criteria.mjs:474 统一裁决，scripts/lib/prBody.mjs:49 解析远端输入。
我们哪里绕开了它：scripts/pr-open.mjs:30 丢掉拟用标题，scripts/pre-push-contracts.mjs:579 把可选时间绑到标题上，裁决时已无法还原。

[Node.js 子进程](https://github.com/nodejs/node/blob/main/lib/child_process.js)负责传递环境变量，[GitHub CLI](https://github.com/cli/cli/tree/trunk/pkg/cmd/pr/view)提供结构化 PR 字段。直接沿用两者。哪类标题要求写归属、历史 PR 按哪天豁免由仓库判据决定。

### 6. 三条路对比

|方案|代价与风险|
|---|---|
|按字段独立传递，推荐|保留草稿和远端时间各自的来源，新增字段仍需核对两端|
|统一构建整个环境|需同时处理继承环境和增量覆盖，扩大本轮改动|
|删除本地标题检查|推迟到 CI 才发现漏写归属|

### 7. 核心权衡

让作者在写入前得到准确反馈，避免要求草稿作者手填远端时间。

## 特征测试清单

scripts/pr-open.node-test.mjs 覆盖创建和编辑，scripts/pr-body-gates.node-test.mjs 覆盖远端字段，scripts/pr-body-criteria.node-test.mjs 覆盖正文判据。子进程时间缺失分支本轮仅静态核对，按任务约束不跑递归钩子测试。
