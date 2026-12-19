复盘线：R-task-center-row-dircheck

# 方向检查：任务中心失败行（PR #2006，第 3 轮前）

线：R-task-center-row-dircheck（没参与前两轮）。证据：验收 report.md / report-r2.md、TaskCenterRow.tsx @6bda7d0b6、`fix-churn.mjs`（coord-main 跑）。未起窗口，未补测；缺的数标「缺」。

**这一处的全图在哪**：表外（`docs/engineering/seams.json` 无 taskCenter 条目）。宿主：任务中心面板 `TaskCenterPanel.tsx:55`（宽 380，:63）；测试 `TaskCenterRow.layout.test.tsx`、`generationFailureSurfaces.test.tsx:19`；Design Lab `processFeedbackLabKit.tsx`（失败基线 pf-audio/image/video-failed.png）。改行内文字换行只连带这三处；挪控件才会改基线图。

### 0. 一句话根因
失败行里「创作者必须读全的标识符」（模型名、原因）被放进宽度不确定的左列，再用 `truncate` 兜底：缺「文字不许被截、该换行就换行」这一层，两轮都只在调左列分到多少宽，状态一多（重试后多出展开箭头、en 比 zh 宽）宽度就又不够。

### 1. 归类表
| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 第 1 轮 71335260b：模型名挪进标题行 | 标题行被挤，已完成行标题 300→180，被截模型 18→37 | 给变长文字分固定份额（宽度分配） |
| 第 2 轮 cd65938f8：模型名独占一行 | 默认 0 截；重试后右列多 32px 箭头，左列 186→154，4/61 被截 | 同上，换了一格份额，状态没盖全 |
| 走查断言「≤3 个被截」只在默认状态量 | 门槛无道理，且没覆盖重试后（报告二） | 靶子错：容许截断 |
| 近 14 天 taskCenter 目录 fix | `fix-churn`：4 个 fix，这是第 5 个，命中 | 热点 |

### 2. 为什么一直出现
`TaskCenterRow.tsx:210` 失败行模型名 `truncate`（单行省略），:199 标题、:266 非失败行模型名 `max-w-[120px] truncate` 同写法；右列 :316 的宽度随「主按钮 + 展开箭头」变，左列拿剩余。两轮方向都是「给 truncate 的盒子多留点宽」，而盒子宽 = 302 − 右列，右列在 en / 重试后天然变宽。落铁律 ⑫（点了=以为的：创作者要靠读全模型名决定换哪个，被截就读不到）；⑩⑪ 不适用。

**前两轮都没覆盖的组合**（实测数，report-r2 第一项 / 第三项）：en 1100 + 重试一次后 + 真选 `doubao-seedance-2.5-sample`，需 159.6px，可用 154，显示「…sam…」（pr-en1100-real-pick-sample.png）；同状态 gemini-3.1-flash-image-preview 168.3、grok-imagine-1.5-video-apimart 168、gemini-3.1-flash-lite-image-ext 164.6，共 4/61；en 1280 同；zh 1100 重试后可用 184，0 个。缺：429 的主按钮是「重试」时右列宽、重试次数 ≥10 时的左列宽、en 重试后再展开历史的模型名宽（推断同 154，历史列表在行下方不占右列）。

### 3. 不改结构会冒出什么
| 预测 | 怎么验证 |
|---|---|
| 再加一款更长的 APIMart 模型名（>168px）后，即使默认状态也被截 | 取 model-catalog 最长名量 11px Inter 宽度，对 186 / 154 比 |
| 第 3 次把右列箭头挪走、下次别的元素（取消、成本）进右列又挤回 | 走查加「重试后 + 展开 + 全目录 61 个」，看被截数 |
| 窄面板（面板宽变）或字体放大时 zh 也被截 | zh 1100 重试后可用 184，最长 168 余量仅 16px |

### 4. 靶子独立性
走查断言和实现同线写；`≤3` 门槛和 `model.width>=48` 下限（report.md 二）都放行了真实被截的 sample。判据本身不合理：模型名是创作者要读全的标识符，应是 0 个被截，而不是 ≤3；本复盘不改判据，交协调定。先修靶子再修行。

### 5. 这一整块归谁（P0）
这一整块：任务列表行里变长标识符 / 原因文字的溢出处理。
归谁：CSS 文本换行标准 `overflow-wrap`（`normal | break-word | anywhere`，`anywhere` 把断点计入 min-content，弹性盒里能缩）https://developer.mozilla.org/en-US/docs/Web/CSS/overflow-wrap ；我们的唯一主人 `src/workbench/taskCenter/TaskCenterRow.tsx`。
我们哪里绕开了它：`TaskCenterRow.tsx:210` 模型名该换行处用了 `truncate`（原因行 :226 已用 `break-words`，是对的；模型名没跟上）；:266 已完成 / 运行中行同写法（本线不动，行为同 main）。

### 6. 三条路
| 选项 | 做什么 | 代价 | 同类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 再挪箭头 / 缩按钮腾宽 | 小 | 会：en 或新元素进右列就复发（第 3 个特例） | 又一轮 | 否 |
| 换做法 | 失败行模型名去掉 `truncate`，改 `min-w-0 [overflow-wrap:anywhere]`（保留 title）；模型名名字里的 `-` 本身就是断点，最坏 168.3 在 154 折两行；走查改量「无省略号 + 全目录 61 个 × {默认, 重试后, 展开历史} × en/zh」，断言被截 = 0 | 最坏多一行约 15px：重试后行高 106→约 121，仍 ≤ main 123（推断，需实现线量）；改一处 class + 走查，不动控件，Design Lab 失败基线可能需重录（模型名折行时） | 失败行不会：文字只会折，不会被省略 | 折行后观感需看图 | **推荐**（实现线第 3 轮做） |
| 删掉 | 最小单位：删失败行的模型名一行 | 创作者看不到该换哪个模型 | — | 违背目标 | 否 |
| （备选，需协调定） | 把主按钮「换个模型」与箭头移到操作行（与「仍要重试 · 试了 N 次」同一行），模型名和原因占整行 302px | 挪控件，改拍板图元素位置 | 彻底不挤 | 要重画 | 标「需协调定」，本轮不做 |

三态核对（推荐改法为什么不再截）：en 1100 默认——186 可用，最长 168.3，本来就不折；重试一次后——154 可用，4 个会折成两行、不省略；展开历史——历史列表在行下方、右列同重试后，模型名同上，原因整句 289/289 已达标。

**两条判据**：什么都不做 → 4/61 被截，不过；全部拦下（藏模型名、加宽最小窗口）→ 创作者看不到该换哪个，或把问题推给用户，也不过；推荐改法两头都不是。

### 同类产品（公开页，只读到的）
- GitHub Actions：docs 只写「从运行列表点名字进摘要页」，重试按钮在摘要页右上「Re-run jobs」，历史是名字右侧「Latest」下拉选 previous attempt；列表里长名字截断 / 换行文档未写（缺）。https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-workflow-runs/re-running-workflows-and-jobs 、https://docs.github.com/en/actions/monitoring-and-troubleshooting-workflows/monitoring-workflows/viewing-workflow-run-history
- Vercel：失败部署的 Redeploy 收在行末「⋯」菜单；长名字处理文档未写（缺）。https://vercel.com/docs/deployments/managing-deployments
- Linear / Runway 队列：本轮未取到公开页面，缺。
共同点：失败行主操作不挤在文字旁，重试历史放二级位置，与备选改法同向，但这是读文档推断、非截图。

### 7. 用户要权衡的核心
为了模型名永不被截，重试后个别长名字会折成两行（多约 15px）；若连这一行也不愿多，才需要挪主按钮到操作行（改拍板图）。

## 特征测试清单
已钉住：`TaskCenterRow.layout.test.tsx`（4 条，旧头红）与走查 `failure-actions-one-table`（默认状态量）。未钉住：重试后 / 展开历史 × 全目录模型名宽——第 3 轮先补，且判据改为 0 个被截。
