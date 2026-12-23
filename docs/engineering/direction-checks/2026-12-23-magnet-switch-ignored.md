# 方向检查：磁铁开关关了还在吸附（2026-12-23）

**这一处的全图在哪**：表外。时间轴拖动手势：按下（`timelineGesture.ts`）→ 每个拖动入口各自算落点 → `kernel` 落盘。

### 0. 一句话根因

「这一下吸不吸附」没有主人：四个拖动入口各写了一份 `!event.shiftKey`，只有拖播放头那一份顺手读了磁铁开关。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 关掉磁铁，拖片段仍吸到邻居 | `TimelineClip.tsx` 拖动分支只看 Shift | 同一规则多处各写 |
| 关掉磁铁，裁两头仍吸附 | 同文件裁剪分支只看 Shift | 同上 |
| 剪辑节点里拖片段不看开关 | `ClipNodeTimeline.tsx` 同样只看 Shift | 同上 |

### 2. 为什么这一类会一直出现

开关住在 store，读不读全凭每个手势入口自觉。铁律 ⑫（点了=以为的）：点了磁铁以为关掉了，实际没关。⑩ ⑪ 不适用：不涉及模型与参数。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 新增一种拖动（字幕吸附、框选挪动）照旧抄 `shiftKey`，开关又失效 | `git grep -n "shiftKey ? null\|!.*shiftKey.*resolveSnap" src/workbench` |
| 拖到一半按临时键没反应 | `timelineMagnet.test.tsx` 第 4 条 |

### 4. 靶子独立性检查

判据是任务书给的（关掉磁铁、离邻居 3px 松手必须停在原处），测试先红后绿；没有改掉任何旧断言来换绿，走查里的 Shift 改成 ⌘ / Ctrl 是因为临时键换了。

### 5. 这一整块归谁（P0）

这一整块：时间轴拖动时「吸不吸附」的裁决。
归谁：我们唯一的主人 `src/workbench/timeline/snapping/dragSnapSwitch.ts:8`
我们哪里绕开了它：`src/workbench/timeline/TimelineClip.tsx` 与 `src/workbench/generationCanvas/nodes/ClipNodeTimeline.tsx` 各自用 Shift 判断，没读开关；本次全部改走主人。

**成熟实现对照**：Shotcut 拖片段、裁两头读同一个吸附设置、按住 Alt 临时不吸附（https://github.com/mltframework/shotcut/blob/master/src/qml/views/timeline/Track.qml 第 195、233、283 行）；Final Cut 也是一个开关管拖动（https://support.apple.com/zh-cn/guide/final-cut-pro/ver90ba5929/mac ）。保留自写的领域约束：吸附点（镜头边、播放头）和帧换算是时间轴内核的领域规则；手势寿命为什么不接 `@use-gesture` 见 `docs/plan/2026-10-09-clip-gesture-ownership.md`。自写登记 `timeline-gesture-review` 现在不换，手势线换坐标来源时复查。

**同提交碰到的其他自写登记**（只接了事件，没改它们的领域规则）：`timeline-track-controls`（面板把滚轮与缩放键交给一个挂钩、字幕双击发一个事件）、`preview-media-stage`（预览收到事件后打开原有改字框）、`export-job-lifecycle`（快捷键事件和导出请求放在同一个通路文件里，任务流程没动）。现在不换现成方案：轨道控件与预览舞台是镜头和时间轴的领域界面，没有可整体接入的库；三条都按登记的 2027-01-19 复查。

### 6. 三条路对比表 + 推荐

| 路 | 做法 | 代价 |
|---|---|---|
| 接现成库 | 换拖动库接管手势与吸附 | 吸附点仍是领域规则；现成库把被打断当松手提交，评估过不接 |
| 沿原方向 | 每个入口补读开关 | 下一个入口还会漏 |
| 收成一份（推荐） | 一个函数裁决，四个入口只认它 | 新入口忘了用仍可能绕开，靠测试与复盘记录提示 |

## 同区另一处：手动缩放把播放头拉回旧帧

`setTimelineZoom` 借用了「打开工程时的整套投影」，顺手把播放头写回时间轴里存的那一帧。播放头的主人只有 `timelinePlayheadFrame`，缩放只该记下比例；现在只写比例。缩放的三个入口（滚轮、键、按钮）同时收进一个函数。上面列的登记条目与结论不变。

## 同线补记：删除键认得出、没人执行

改键表时执行处漏接了删除动作，单测只测“键认成哪个动作”，所以全绿；真窗口按删除键才发现（未发版）。处理：执行处对动作类型做穷举检查，漏接任何一个动作类型检查就不过；另加一条按删除键后片段真的没了的测试。方向不变。
