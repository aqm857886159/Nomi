# 方向检查：预览页时间轴「拖不动」（类根因复盘，RW）

- 日期：2026-12-16
- 触发：`src/workbench/timeline/`、`src/workbench/preview/TimelinePreview.tsx` 近 14 天各已有 2 个 fix，这一刀是第 3 个（`fix-churn.mjs` 命中）。用户原话：「时间轴甚至都不能拖动」。
- 复现：用户真实项目拷贝（15 段 / 2 段 / 4 段），0.25.0 与 main 一样坏；本 PR 的 `tests/ux/timeline-drag-real-shape.walk.mjs` 在 4 段真实视频轨上 main 红、修后绿。

**这一处的全图在哪**：表外（`docs/engineering/seams.json` 没有登记「时间轴手势 → 预览播放」这条交接；交接事实见协调仓 factpack 02-data-model，本 PR 只确认改过的时间轴马上在预览里出画、不另起第二份播放头或顺序状态）。

### 0. 一句话根因
「一次按住的手势」的生命周期有唯一主人（`timelineGesture.ts`），但手势期间别的东西（React 重排 DOM、自动适配缩放、click 冒泡、播放器换源）都能在它脚下改地基，而这些「脚下的东西」没有一个声明「手势中不许动我」。

### 1. 归类表：bug → 直接原因 → 类
| bug | 直接原因 | 类 |
|---|---|---|
| 向右越过邻居回滚 | 片段按时间顺序渲染，顺序一变 React 挪被指针捕获的 DOM 节点 → lostpointercapture → 被当打断 | 手势中地基被改（DOM 顺序） |
| 拖末段向左回滚 | 总时长一变，面板自动适配缩放，换算比例跟着变 | 手势中地基被改（缩放） |
| 拖完播放头跳走 | `stopPropagation` 写在 return 之后，click 冒泡到轨道 | 事件归属（谁收这次 click） |
| 边播边拖停播 | `play()` 的 AbortError（我们自己换源打断）被当成播放失败 | 把「自己的下一步」当「失败」 |
| 紧排换不了序 / 圆钮盖把手 | 语义缺口 / 命中区重叠（PR-B） | 交互设计缺口 |

### 2. 为什么这一类会一直出现
走查夹具只有一段图片（`clip-gesture-ownership.walk.mjs`），没有相邻片段、没有邻居可越过，还专门断言「丢捕获 → 回滚」是对的；feel / perf 夹具量帧间隔，不量手势结果。所以每个手势修补只在自己的现场有测试，换到真实形状（≥4 段首尾相接）就没人量。铁律归属：⑫ 点了=以为的（拖了以为换序，实际回滚）。

### 3. 不改结构的话，接下来会冒出什么
| 预测 | 怎么验证 |
|---|---|
| 以后任何「手势中改总时长 / 改片段顺序」的新功能都会再撞同一类回滚 | 新量具 `node tests/ux/timeline-drag-real-shape.walk.mjs` 的 3.2b / 3.2c （是否被夜跑选入未验证）；红即复发 |
| 换源 / 卸载元素处再出现新的被当失败的 play 拒绝 | 同量具 3.4 的 `playRejections` 与停播数；复查日 2027-01-15 |

### 4. 靶子独立性检查
量具是新写的真实形状走查，素材用仓库登记的真实镜头（real-media-fixtures.json），断言抄自复现线报告 §3，不是本线自己定的尺子；main 上先跑红（3.2b / 3.2c / 3.3 / 3.4 与一条正例），再看修后绿。没有「修对了反而掉分」的先例。

### 5. 这一整块归谁（P0）
这一整块：时间轴上一次按住手势（拖片段 / 裁剪 / 拖播放头）期间的所有权，以及它与播放器、缩放、渲染顺序的交接
归谁：我们唯一的主人 `src/workbench/timeline/timelineGesture.ts:1`（登记 `docs/engineering/self-written.json` 的 timeline-pointer-session；拖动状态租约在 `src/workbench/generationCanvas/components/canvasDraggingFlag.ts`）；编辑操作归 `src/workbench/timeline/kernel/timelineKernel.ts:148`
我们哪里绕开了它：界面拖动不经内核而走 `workbenchStore.ts` → `timelineEdit.ts`（PR-B 收回内核的按序插入）；自动适配缩放 `TimelinePanel.tsx` 的 effect 不问手势主人（本 PR 改成问）；`TimelineTrack.tsx` 的渲染顺序不问手势主人（本 PR 改成稳定 id 顺序，源头上让被捕获节点不会被挪）

### 6. 三条路对比表 + 推荐
| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 每处各打补丁 | 小 | 会，下一处新手势又撞 | 低 | 否 |
| 换一种做法 | 手势主人 `timelineGesture` 对外暴露「手势中」这一个信号，自动适配订阅它；DOM 顺序与时间顺序脱钩（结构上不会被挪）；play 拒绝按原因分 | 中 | 地基类不再出现（DOM 顺序：结构上做不出来；缩放冻结：单一信号） | 键盘 Tab 顺序不再跟时间顺序（时间轴片段本来靠鼠标） | 是 |
| 删掉 | 禁止拖片段 | 创作者主路丢失 | 不会 | 高 | 否 |

### 7. 用户要权衡的核心
无需用户权衡：全是纯 bug 修复，看不出样子变化；紧排换序的语义（插入并后推）由协调已定，在 PR-B。

## 特征测试清单
`tests/ux/timeline-drag-real-shape.walk.mjs`（真窗口，4 段真实视频轨）；`src/workbench/timeline/timelineGesture.test.ts`（手势中标志）；既有 `tests/ux/clip-gesture-ownership.walk.mjs` 钉住中断回滚语义，本 PR 不改它。
