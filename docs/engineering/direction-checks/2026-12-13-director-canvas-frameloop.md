# 方向检查（RW）：导演台 3D 视口帧调度（`DirectorCanvas`）与 `#37` Linux CI WebGPU 路由

> **模式**：独立架构线只读复盘（零仓库修改、零本机绝对路径），可直接落盘为 `docs/engineering/direction-checks/2026-12-13-director-canvas-frameloop.md` 供 Track F2 的 `Direction-Check:` trailer 引用。  
> **核实基线**：`origin/main`（2026-12-13）+ `@nightly-f-fixer` 实测剖析（`_directorLab.mjs` 无界面 Chromium SwiftShader）+ 源码逐行核查 `DirectorCanvas.tsx` 全部 15 处 `useFrame` 回调、`@react-three/fiber@9.8.1`、`@react-three/drei@10.7.9`、`@sparkjsdev/spark@2.1.0`。

---

## 第一部分：`DirectorCanvas` 帧调度 RW 类根因复盘

**这一处的全图在哪**：表外（概念登记 `docs/engineering/concept-owners/director.viewport-presentation.json` 归属 `director.viewport-presentation` /「导演视口绘制通道」；主装配根 `src/workbench/generationCanvas/nodes/director/scene/DirectorCanvas.tsx`，连带 `SparkHost.tsx`、`ViewCamera.tsx`、`SelectionOutline.tsx`、`PipRenderer.tsx`、`useTimelinePlayback.ts`、`SplatEntity.tsx`、`PanoramaSphere.tsx`、`useCharacterRig.ts`、`DirectorViewport.tsx`、`PipViewport.tsx` 及 `tests/ux/director-layer-in-page.walk.mjs`）。

### 触发

- **14 天热点（RW 触发 #1）**：概念 `director.viewport-presentation`（`DirectorCanvas.tsx`）在 14 天内已落 2 个 `fix` 提交（`f035e4b81` 2026-12-07、`67abdf37a` 2026-12-09），本次修 Nightly `#1121` `#10 director-assets.walk.mjs` 与 `#11 director-j5-splat-valley.walk.mjs` 将是第 3 个 `fix`——且要加的是**第 4 道局部暂停特例（RW 触发 #5）**。
- **复现数据（`_directorLab.mjs` Headless Chromium SwiftShader）**：
  - 导入 15k 高斯泼溅前：`33–50 ms/frame`。
  - 导入 15k 泼溅且**显现已结束（`revealing: false`）、静止、未选中、无弹窗、无出片**后：`DirectorCanvas.tsx` 仍以 `frameloop="always"` 每帧提交 `73` 次 WebGL 绘制，Apple Silicon CPU 上达 **`633–733 ms/frame`（~1.5 FPS）**；Mac 上 Playwright 单次点击耗 **`8.3 s`**，Linux CI VM 上超过 **`15 s`** 直接超时（`#10` 卡死 `openOutliner` / `director-scene-menu`，`#11` 卡死 `openAddMenu`）。

### 0. 一句话根因

`DirectorCanvas` 把可见态默认帧循环写死为无条件 60fps 空转（`frameloop="always"`），却没有接入 R3F / drei / Spark 原生的按需渲染（`frameloop="demand"` + `invalidate()` + `SparkRenderer.onDirty`），导致每逢重场景、出片或多画布争抢只能层层打「局部暂停」补丁，静止 3D 视口仍把软件渲染与主线程拖死。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `3f78e2e06`（切页后台占 GPU） | 导演台切去别的页/列表后 `frameloop="always"` 仍在后台空转 | 可见态默认无条件空转，靠逐个场景补「暂停开关」 |
| `f035e4b81`（2026-12-07，Nightly `#47` `director-j6-outputs` 424s > 300s 超时） | MP4 逐帧采样期间 `frameloop="always"` 仍驱动 `SelectionOutline`/`PipRenderer`/`ViewCube`/`LabelProjector` 与空场景 `SparkRenderer` 同主线程争抢 | 同类：保留 `always` 空转，只在外壳加 `videoRecording` 挂起与 `spark.visible` 补丁 |
| `67abdf37a`（2026-12-09，动作弹窗卡顿） | 打开带独立 3D 预览 Canvas 的 `ActionSelectModal` 时主视口 `frameloop="always"` 持续空转争抢上下文 | 同类：再在 `directorStore` 加 `previewModalPauseCount` 计数打补丁 |
| **本次 `#10` `director-assets.walk.mjs` & `#11` `director-j5-splat-valley.walk.mjs` 超时** | 15k 泼溅加载且显现完成后画面完全静止，既无弹窗也无出片，`frameloop="always"` 以 `633–733 ms/frame` 死循环阻塞主线程导致 UI 菜单点不动 | **同一类根因第 4 次爆发**：只要用户停在含泼溅的正常可见编辑态，没有任何「暂停特例」可加 |

### 2. 为什么这一类会一直出现

1. **默认状态选反了**：3D 编辑器 95% 以上时间处于静止阅读/调参/开菜单状态，正确默认是「**静止 = 0 帧/秒（`demand`）**，仅在真实时间推进、交互输入或数据变化时渲染」。当前 `DirectorCanvas.tsx:86,133` 反过来把可见态默认设为 `always`，于是每一个新出现的重负载（出片、双画布弹窗、15k 泼溅、未来更密模型/群演）都会立刻撞死主线程与软件渲染，并逼出新的手工暂停计数。
2. **上游现成的按需信号被全部浪费**：
   - `@react-three/drei` 的 `OrbitControls`（含 `enableDamping` 惯性衰减）、`TransformControls`（实体与骨骼 IK 共用）、`GizmoHelper`（视图立方缓动）**全部已内置 `invalidate()`**，静止时自动停帧；
   - `@sparkjsdev/spark@2.1.0` 的 `SparkRendererOptions` **自带官方 `onDirty?: () => void`**（`SparkRenderer.d.ts:15`："Callback function to be called when SparkRenderer needs to re-render, for example when splat sort order or LoD updates complete"），而 `SparkHost.tsx:22` 根本没传；
   - 连仓库自己的 `webglContextRecovery.ts:6` 注释都早已写好 `demand 模式不会自己画`，同仓 `Model3DViewer.tsx:82` 也早已在跑 `<FencedCanvas frameloop="demand">`。
3. **无单口 `invalidate()` 闸门**：部分组件通过非 React 渠道修改 3D 状态（`directorStore` 变更供 `useFrame` 读取、DOM 指针直写 `placementGhostRef`/`boxGhostRef`/`pathGhostRef`/`pipRectRef`、异步 `preloadPoseClips()` 写入模块单例），在 `always` 下被空转掩盖；不统一收口就会漏帧。

#### 三条体验铁律

| 铁律 | 类根因要回答的问题 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 不适用：非意图抽取与草稿参数一致性问题 | — |
| ⑪ 能选到 | 不适用：非模型档案参数清单问题 | — |
| ⑫ 点了=以为的 | 用户在含 15k 泼溅的静止导演台里点击顶栏「▤ 图层名 ▾」（`director-scene-menu`）或「添加」菜单，预期毫秒级弹出菜单；实测因后台 633–733 ms/frame 死循环阻塞主线程，点击超时失败（Mac 8.3s / Linux CI >15s） | `#10` `tests/ux/director-assets.walk.mjs:68`、`#11` `tests/ux/director-j5-splat-valley.walk.mjs` |

### 3. 不改结构的话，接下来会冒出什么（可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 凡导入 ≥15k 泼溅或高面数 GLB/群演后操作任何 DOM 面板（资产库、大纲、检查器、导出浮层），在软件渲染或集显笔记本上持续满载 GPU/CPU、UI 交互掉帧卡顿，甚至逼出第 5 个暂停计数（如 `outlinerOpenPauseCount`） | 在 `_directorLab.mjs` 导入 15k `valley.ply` 等 `revealing: false` 后静置 2s 测量 `window.__drawCount`：不改结构仍 >0（持续拉满），改结构后 **= 0** |
| 2. 创作者在 Mac/Windows 笔记本上开着导演台思考或切去右栏写文案时，风扇长转、耗电与 `GenerationCanvas` 共用 GPU 发热 | 桌面端打开导演台静置 5s 采样 `electronApp.getAppMetrics()` GPU/Renderer CPU 占用 |
| 3. 若仅给 `#10/#11` 调大点击 timeout 或改 `antialias: false` 绕过，下次新增重型场景（如 30k 泼溅、多角色阴影）会在下一批走查继续超时 | `@nightly-f-fixer` 实测已证仅 `antialias: false` 无法消除 `633–733 ms/frame` 静止空转 |

### 4. 靶子独立性检查

- **发现一只「修对了反而判红」的旧靶子——必须同 PR 修靶子！**
  - `tests/ux/director-layer-in-page.walk.mjs:563-566`（`4.back.render-resumes`）在切回「生成」页并 `await settleLayout()`（切回那一帧的按需重绘已经画完）**之后**，静止等待 1.5 秒并断言 `resumedDraws = await drawCountOver(1500) > 0`。
  - 该断言写于 `frameloop="always"` 时代，把「切回来视口恢复响应并重绘」错误等价成了「静止不动也必须持续刷 GPU draw call」。切到 `frameloop="demand"` 后，**正确的行为恰恰是切回瞬间重绘 ≥1 帧、静置期间 = 0 帧、交互（如滚轮/拖拽/选对象）后立刻重绘 >0 帧**！
  - **靶子修正（非削弱、而是更强）**：在 `director-layer-in-page.walk.mjs` 中将 `4.back.render-resumes` 改为三段实测：① 切回「生成」前后跨切页统计 `returnDraws > 0`（证明回页真重绘）；② 静置后 `idleDrawsOver(1000) === 0`（证明按需模式静止零空转，把类防线钉死进 E2E！）；③ 对视口做一次真实滚轮/拖拽交互后 `interactDraws > 0`（证明交互渲染管线完全恢复）。
  - 同文件 line 521 的 `visibleDraws`（仅写进 `report.perf` 与诊断文本，未作失败判据）同步标明交互 vs 静置读数。

### 5. 这一整块归谁（P0）

这一整块：导演台 3D 视口的帧调度与按需渲染通道（在可见静置时零绘制、只在真实持续动效或状态变更时出帧）
归谁：`@react-three/fiber` `^9.8.1`（`frameloop="demand"` + `invalidate()`，https://r3f.docs.pmnd.rs/advanced/scaling-performance#on-demand-rendering）、`@react-three/drei` `^10.7.9`（`OrbitControls`/`TransformControls`/`GizmoHelper` 内置 `invalidate()`）、`@sparkjsdev/spark` `2.1.0`（`SparkRendererOptions.onDirty`，`node_modules/@sparkjsdev/spark/dist/types/SparkRenderer.d.ts:15`）；同仓已有 `src/workbench/generationCanvas/nodes/model3d/Model3DViewer.tsx:82` 先例，导演台唯一调度主人为 `src/workbench/generationCanvas/nodes/director/scene/DirectorCanvas.tsx:79`（`FrameloopGate`）
我们哪里绕开了它：`DirectorCanvas.tsx:133` 与 `FrameloopGate`（`DirectorCanvas.tsx:86`）把可见态写死为 `frameloop="always"`，连续三次用局部暂停开关兜底（`3f78e2e06` 藏页、`f035e4b81` 出片、`67abdf37a` 弹窗计数），未用 R3F 原生 `demand` 模式；`SparkHost.tsx:22` 创建 `SparkRenderer` 时未接官方 `onDirty: invalidate` 回调，且 `directorStore` / 命令式 ref / 异步动作库未接到单一 `invalidate()` 闸口。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| **沿原方向修** | 保持 `frameloop="always"`，在菜单/抽屉打开时再加暂停计数、调大走查 timeout、或手写节流 FPS | 低（几十行补丁） | **一定会**：每次新增 UI 浮层、重场景或集显/笔记本静置都会继续空转卡顿，继续堆第 5/6 个暂停标志 | 违 P1/RW，需交用户拍板 | 不推荐 |
| **换一种做法（接现成方案）** | 切到 R3F 原生 **`frameloop="demand"` + 活动闸（`never` / `demand` / `always`）**：由 `DirectorCanvas.tsx` `FrameloopGate` 统一掌控，接入 `SparkRenderer({ renderer: gl, onDirty: invalidate })`、单口 `store.subscribe(() => invalidate())`、drei 自带 `invalidate()` 与下方完整清单的命令式触发点，并同 PR 修正 `4.back.render-resumes` 靶子 | 中（1 个干净 PR，~8–10 个目录内文件，零新增依赖、零跨 PR 冲突） | **结构上消除**：静止视口无论含多少泼溅/角色/几何体都是 **0 draws/s**，主线程零争抢；仅当明确登记的持续驱动活跃时才跑循环 | 漏掉某处非 React/非 store 的命令式写入会导致单次画面未刷新 → **下方全量 15 处 `useFrame` + 异步清单逐一封口并用单测+走查验证** | **推荐** |
| **删掉** | 最小可删单位：删掉或停用导演台里的 3D 实时泼溅渲染 | 破坏导演台核心 3DGS 场景创作能力 | 不会，但直接砍掉创作者功能 | 不可接受（损害长期产品价值） | 不推荐 |

### 7. 用户要权衡的核心

花一个干净的中型 PR 把导演台从「默认 60fps 空转 + 逐个加暂停补丁」彻底切到 R3F / Spark 原生按需渲染（静置 0 绘制、交互与动效满帧），需要同步修正 1 条旧的空转假设测试（`4.back.render-resumes`）并按清单把非 store 命令式写入全部接入 `invalidate()`。

---

## 附：按需渲染（`frameloop="demand"`）全量活动闸与 `invalidate()` 穷举清单

> 已对 `src/workbench/generationCanvas/nodes/director/scene/` 下**全部 15 处 `useFrame`**（11 个源码文件）及全部异步加载、DOM ref 写入、外部事件源做 100% 源码普查（`ActionPreview.tsx` 与 `DirectorHeadlessCapture.tsx` 为各自独立 `<FencedCanvas>`，不在主视口内）：

### A. `FrameloopGate` 三态状态机（唯一主人：`DirectorCanvas.tsx`）

`<FencedCanvas frameloop="demand" ...>` 初始即按需，`FrameloopGate` 订阅以下最小集合决定目标模式：

| 优先级 | 条件 | 目标 `frameloop` | 说明 |
|---|---|---|---|
| 1 | `!active \|\| previewModalPauseCount > 0` | `'never'` | 导演台不可见或独立 3D 弹窗覆盖时完全停帧（保留现有不变量） |
| 2 | `timeline.isPlaying \|\| Boolean(recording) \|\| Boolean(videoRecording) \|\| revealBackdropCount > 0` | `'always'` | **全部 4 类真正需要逐帧时钟推进的持续源**：① 时间轴播放（`useTimelinePlayback.ts`）；② 运镜录制（`useCameraMotionRecorder.ts` rAF 推进播放头 + `RecordingGhost`）；③ MP4 离屏出片（`useDirectorOutputs.ts:127-130` 逐帧 `seekTo + nextFrames(2)`，同时 `SelectionOutline` 仍 `suspended={true}` 零视口开销，完整保留 `f035e4b81` 不变量）；④ 泼溅显现动画（`SplatEntity.tsx:71`）与 720 全景 1.8s 淡入（`PanoramaSphere.tsx:85`），两者均已 100% 绑定 `revealBackdropCount > 0`！ |
| 3 | 其余一切可见态 | `'demand'` | 静置 0 draw call；仅在 `invalidate()` 被触发时精确执行一次 `useFrame` 链（priority `-1` → `0` → `0.5` → `1` → `2`）并停机 |

**切换边沿必做的一次 `invalidate()`**：
- `never → demand` 或 `never → always`：调用 `invalidate()`（唤醒休眠循环 / 绘制回页首帧）。
- `always → demand`：调用 `invalidate()` 1 次（保证显现收尾、黑幕关闭、播放停止末帧、录制取消复位一定落屏后再休眠）。

### B. 单一结构兜底：`directorStore` 订阅自动 `invalidate()`（源头无错）

- 在 `FrameloopGate` 里注册 `store.subscribe(() => { if (get().frameloop === 'demand') invalidate() })`。
- **为什么 100% 收敛不死循环**（已逐一审计全部 15 处 `useFrame`）：没有任何 `useFrame` 在静止态无条件写回 `directorStore`——`useTimelinePlayback.ts` 仅在 `seek !== null` / `isPlaying` / `poseChanged` 时写，`ViewCamera.tsx:311` 仅在 `userDriven && moved > WRITE_EPSILON` 时写，`useCharacterRig.ts` 仅在 `ikDragsRef.current.length > 0` 时写，`SplatEntity`/`PanoramaSphere` 仅在动画完成瞬间单次调 `endRevealBackdrop()`。
- **消除整类遗漏**：所有面板编辑、添加/删除/重命名实体、选中切换、时间轴拖拽 `requestSeek`/`setTimelineContext`、撤销/重做、AI 写入、手机虚拟相机写回、POV 进出全部自动重绘，**物理上不可能因漏调 `invalidate()` 留下脏画面**。

### C. 非 store / 命令式入口全量 `invalidate()` 接点表（共 8 处，零遗漏）

| # | 来源 / 文件 | 现状为何会绕过 React & Store | 接法（精确到文件） |
|---|---|---|---|
| 1 | **Spark 异步排序 / LoD 完成** (`SparkHost.tsx:22`) | 后台 worker 异步重排 splat 缓冲 | `new SparkRenderer({ renderer: gl, onDirty: invalidate })`（官方内置 API！） |
| 2 | **Splat 异步解码完成** (`SplatEntity.tsx:46`) | `mesh.initialized.then(...)` 初始化显现控制器 | 回调里调用 `invalidate()`（且此时 `revealBackdropCount > 0` 已处于 `always`） |
| 3 | **键盘漫游 WASD/EQ/方向键** (`ViewCamera.tsx:76-95, 265`) | 按键放进 `keys.current` ref，不进 store | `onKeyDown` 接受移动键时调 `invalidate()`；`useFrame`（`:265`）在 `pressed.size > 0` 且有位移/旋转时末尾调 `invalidate()` 续帧，松键/失焦/移出视口自动停帧 |
| 4 | **命令式相机 API** (`ViewCamera.tsx` `applyCameraPose` / `setViewPose` / `resetView` / `focusSelected`) | `useMobileCamera` 录制态调 `applyViewPose`、按钮调 `resetView`/`focusSelected` | 末尾统一调 `invalidate()`（`orbit.update()` 也会发 `change`，显式调用双保险） |
| 5 | **创作幽灵体 DOM Ref** (`DirectorViewport.tsx` 写 `placementGhostRef` / `boxGhostRef` / `pathGhostRef` → `CreationGhosts.tsx:25,66` & `TrajectoryVisuals.tsx:138`) | 指针事件直改 mutable ref、故意不触发 React 重渲染 | 在 `ViewportApi` 暴露 `requestRender: () => void`（转调 R3F `invalidate`），`DirectorViewport.tsx` 指针回调命中任一 ghost 变更（含 `onPointerLeave` / `cancel`）时调 `apiRef.current?.requestRender()` |
| 6 | **画中画矩形测量 Ref** (`PipViewport.tsx:83,89,97` 写 `rectRef.current` → `PipRenderer.tsx:29`) | ResizeObserver / 布局测量直改 `rectRef.current` | `PipViewport` 更新 `rectRef.current` 时回调 `onRectChange`（或经 `apiRef.current?.requestRender()`）触发一次重绘 |
| 7 | **异步动作库预加载** (`poseClipLibrary.ts:78` → `useCharacterRig.ts:234`) | `preloadPoseClips()` 把 GLB 动作写进模块级 `let source`，不改 store / React state | `FrameloopGate`（或 `useCharacterRig`）在 `preloadPoseClips().then(() => invalidate())` 收尾，保证异步加载完成瞬间首帧立刻套上正确姿态 |
| 8 | **E2E 取证桥直接改网格属性** (`E2EBridge.tsx` `setMeshPropsByName`) | 测试桥直接改 `THREE.Mesh` 属性 | 修改后调用 `invalidate()` |

*(已核实**无需**额外改动的内置 `invalidate()` 链路：`@react-three/drei` 的 `OrbitControls`（含 `enableDamping` 惯性衰减）、`TransformControls`（实体与 `SkeletonHandles` IK 共用）、`GizmoHelper`/`GizmoViewcube`、`webglContextRecovery.ts:15`、`ModelEntity`/`CharacterEntity` Suspense 挂载、以及 `HideEditingHelpers`/`LabelProjector`/`SkeletonVisual` 纯帧内被动投影。)*

### 特征测试清单（动结构前先锁住 / 结构化防回归）

1. **现有单测（不动语义，验证兼容）**：
   - `src/workbench/generationCanvas/nodes/director/scene/ViewportPresentation.test.tsx`（出片挂起与恢复）
   - `src/workbench/generationCanvas/nodes/director/scene/environment/SparkHost.test.ts`（扩展断言 `new SparkRenderer` 传入 `onDirty` 并转发 `invalidate`）
   - `src/workbench/generationCanvas/nodes/director/scene/ViewCamera.test.ts` & `entities/SplatEntity.test.ts`
2. **新增结构防回归单测（`DirectorCanvas` `FrameloopGate`）**：
   - 静止态 `frameloop === 'demand'`，无触发时 0 帧；
   - 仅当 `isPlaying` / `recording` / `videoRecording` / `revealBackdropCount > 0` 为真时切 `'always'`，归零后退回 `'demand'` 并补 1 次 `invalidate()`；
   - `!active` 或 `previewModalPauseCount > 0` 强制 `'never'`；
   - 任意 `directorStore` 变更自动触发 `invalidate()`；`SparkRenderer.onDirty()` 自动触发 `invalidate()`。
3. **E2E 真实走查闭环**：
   - `#10` `tests/ux/director-assets.walk.mjs` & `#11` `tests/ux/director-j5-splat-valley.walk.mjs`（15k 泼溅静置后 `openOutliner` / `openAddMenu` 瞬间响应 + `KeyD` 推轨视差正常）；
   - `#13` `tests/ux/director-layer-in-page.walk.mjs`（修正 `4.back.render-resumes` 为「切回重绘 >0 + 静置 1s 绘制 = 0 + 交互重绘 >0」三段断言）；
   - `#12` `tests/ux/director-j6-outputs.walk.mjs`（MP4 离屏出片逐帧不丢帧）；
   - `tests/ux/director-ual-mannequin.walk.mjs` & `tests/ux/director-j7-skeleton.walk.mjs`（验证动作库异步加载 + IK/FK 拖拽按需重绘）。

---

## 第二部分：`#37` `tests/ux/video-depth-real-task.walk.mjs` CI 路由二选一分析

### 事实盘点（代码与基础设施核实）

1. **产品设计故意 Fail-Closed，无 CPU 回退**（`src/workbench/generationCanvas/videoDepth/videoDepth.worker.ts:11-13, 111-125`）：
   - `onnxruntime-web@1.21.0` 仅启用 `{ executionProviders: ["webgpu"] }`；没有 WebGPU 适配器即抛 `WorkerFailure("webgpu-unavailable", ...)`，绝不静默降级 CPU wasm（避免把 4 秒任务拖成十几分钟误导创作者）。
   - Nightly 批跑运行在 `ubuntu-24.04` 无 GPU VM（`xvfb-run` + `tests/ux/_launchApp.mjs:516` 注入 `--enable-unsafe-swiftshader`），**物理上永无 WebGPU 适配器**，因此 `#37` 在 `ubuntu-24.04` 上**结构性必红**。
2. **还叠加外部公网 47 MB 实时下载依赖**（`tests/ux/video-depth-real-task.walk.mjs:192,284`，`electron/shared/canvas/videoDepthModels.ts:39`）：
   - 隔离 profile 每次运行放行 `NOMI_WALK_ALLOW_ORIGINS: '*.huggingface.co,*.hf.co'` 并从 HuggingFace 实时下载 47 MB `model_fp16.onnx`。
3. **关于 `macos-26` Runner 的诚实前提（关键 Caveat）**：
   - GitHub 托管 `macos-26` 运行在 Apple Virtualization Framework 虚拟机内，向 guest 暴露的是 **`Apple Paravirtual device`** 且无真实显示会话。
   - Chromium / Electron Dawn 在 Apple Paravirtual device 上默认常出现 `navigator.gpu.requestAdapter() === null`（或触发驱动/特征集 blocklist 导致 fp16 compute 失败或不稳定）；**目前仓内尚无任何一次在 `macos-26` 上跑通 Electron WebGPU + `onnxruntime-web` 的实证**！
   - 另：`packaged-mac`（30 分钟预算）专门守打包冒烟 `packaged-mcp-smoke.e2e.mjs`，且 macOS runner 分钟成本为 Linux 10 倍，不宜把未实证的 WebGPU + 47 MB 外网下载塞进打包冒烟。

### 两选项对比

| 维度 | **选项 A（推荐）：登记 `tests/ux/nightly-ci-exclusions.json`（`category: "B"`）** | **选项 B：挪到 `macos-26` Runner 作业（独立 job 或并入 `packaged-mac`）** |
|---|---|---|
| **改动面** | 仅向 `tests/ux/nightly-ci-exclusions.json` 追加 1 条 `category: "B"` 登记（已有 `scripts/nightly-walk-selection.node-test.mjs` 完整校验，零 workflow 改动） | 修改 `.github/workflows/nightly-walkthroughs.yml`、`scripts/nightly-walk-selection.mjs`、`scripts/nightly-walk-summary.mjs`（更新 `BATCHES` / `expectedBatches` / manifest 哨兵）及对应 node-test |
| **可靠性与信号质量** | **100% 确定性**：消除 `ubuntu-24.04` 必红噪音，与现存 36 条需真机硬件/凭证/外网的 `B` 类走查口径完全一致（见 `nightly-ci-exclusions.json`） | **高风险（未实证）**：`macos-26` 的 `Apple Paravirtual device` 极可能同样返回 `requestAdapter() === null` 或在 fp16 compute 报错，外加每晚 47 MB 公网拉取 HuggingFace 抖动，易把 Linux 必红换成 10× 成本的 macOS 假红 |
| **回归防护如何不掉空** | ① 现有 `videoDepth*.test.ts`（9 个单测套件）+ `startVideoDepthDerivation.test.tsx` 在每次 PR 的 Linux CI 照常守住状态机/取消/节点模型/防抢焦；② 本地 Apple Silicon / GPU 开发机在改 `videoDepth/` 或发版前手工跑 `node tests/ux/video-depth-real-task.walk.mjs`（Track F1 已验证本地 ①–⑧ 1m57s 全绿） | 若能跑通则获得每晚自动真推理覆盖，但前提是先单独验证 `macos-26` WebGPU 可用且把 47 MB 模型纳入缓存 |
| **结论** | **立即可做（推荐）**——诚实反映 `ubuntu-24.04` 无 WebGPU 硬件约束 + 外网模型依赖，零误报、零浪费 macOS 配额 | **延后为可选探测**：仅在未来需要每晚自动跑真实深度推理时，先发一次 10 行 workflow_dispatch 探针实测 `macos-26` 下 Electron `navigator.gpu.requestAdapter()` + `onnxruntime-web` fp16 是否稳定成功，成功后再建带缓存的独立 `macos-26` job（绝不塞进 `packaged-mac`） |

### 需协调拍板的 2 项结论

1. **Track F2（`DirectorCanvas` 帧调度）**：采用**换做法（R3F 原生 `frameloop="demand"` + 活动闸 + `SparkRenderer.onDirty` + `store.subscribe` + 8 处命令式 `invalidate()` + 修正 `4.back.render-resumes` 靶子）**，按 P1 规则协调拍板并事后报用户，落复盘至 `docs/engineering/direction-checks/2026-12-13-director-canvas-frameloop.md`。
2. **`#37` `video-depth-real-task.walk.mjs` CI 路由**：推荐 **选项 A**（`tests/ux/nightly-ci-exclusions.json` `category: "B"`，注明需要硬件 WebGPU 适配器与 HuggingFace 47 MB 权重下载，本地 GPU 机按需复核）；仅在日后实证 `macos-26` paravirtual WebGPU 可用后再考虑选项 B。
