# 方向检查：导演台参考出片不再烧录角色头顶标签

**这一处的全图在哪**：表外（导演台离屏出片与提示词附着边界：`DirectorHeadlessCapture.tsx` → `StagingCaptureHost.tsx` / `CameraMoveCaptureHost.tsx` → `CaptureBinder.tsx` → `directorPreviewState.ts` / `catalogTaskActions.ts`）

### 0. 一句话根因

离屏参考出片路径（站位图、3D-BOX 预演、截图、录像）与监看预览共用同一个可开关参数 `burnLabels`，且默认值为 `true`，导致头顶角色名牌被直接烧录进喂给图像/视频模型的参考像素里，诱导生成结果画出假文字和标签框。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 站位图 / 3D-BOX 预演 / 截图 / 录像带头顶标签喂给生成模型 | `DirectorHeadlessCapture` 暴露可选 `burnLabels` 且默认 `true`；`useDirectorOutputs` 的 `takeScreenshot` / `recordVideo` 硬编码 `burnLabels: true` | 出片边界把「编辑器监看标注」与「模型参考像素」混为同一个默认开的可选开关 |
| 旧工程持久化预演仍带烧录标签 | `directorPreviewSourceFingerprint` 只哈希场景内容，没有出片格式版本维度 | 派生产物指纹未包含渲染管线格式版本，管线变更后旧产物不会被自动标过期 |

### 2. 为什么这一类会一直出现

3D 视口监看（需要人眼识别角色名字）与参考图/视频出片（喂给下游生成模型，必须纯净无叠加文字）共用 `CaptureBinder.captureFrame({ burnLabels })`。由于 `DirectorHeadlessCapture` 把 `burnLabels` 做成可传且默认 `true` 的属性，任何新调用方不显式关闭就会静默烧入标签；同时提示词层缺少「角色画面左右顺序」的纯文字替代描述，导致团队此前不敢默认关标签。

#### 三条体验铁律

| 铁律 | 类根因要回答的问题 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 导演台参考图/视频是否与「给模型看的构图/运镜参考」一致（不含仅给人类编辑者看的名字牌） | 本次改动后 `DirectorHeadlessCapture` 无 `burnLabels` prop 且固定 `false`；`useDirectorOutputs` 固定 `false` |
| ⑪ 能选到 | 不适用（非模型参数清单） | — |
| ⑫ 点了=以为的 | 不适用（非可点控件预期变更；实时视口 DOM 名牌仍保留） | — |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 若保留 `DirectorHeadlessCapture` 的 `burnLabels?: boolean` 并只改调用方，新调用方漏传仍会烧录标签 | `git grep -n "burnLabels" src/workbench/generationCanvas/nodes/director/` 检查是否仍有除 `useMobilePreview.ts` 外的 `true` |
| 若不升 `DIRECTOR_CAPTURE_FORMAT_VERSION`，旧项目打开后仍拿着带标签的预演 MP4 通过花钱闸 | `directorPreviewState.test.ts` 中用不含 `captureFormatVersion: 2` 的旧指纹验证 `directorPreviewIsStale` 返回 `true` |

### 4. 靶子独立性检查

- 验证使用真实的 `director-render.html`（Playwright + Chromium WebGL）渲染双人站位前后对照图（zh/en），并在 `DirectorHeadlessCapture.test.ts`、`useDirectorOutputs.test.ts`、`useMobilePreview.test.ts` 中分别锁死出片路径 `false` 与手机监看 `true`。
- `ViewCamera.test.ts` 保留对 `CaptureBinder` 的 `burnLabels: true` 单测，确认手机监看路径未被破坏。
- 真实付费模型生成效果抽查当前标为 `未验证`（本次按要求零付费调用）。

### 5. 这一整块归谁（P0）

这一整块：导演台 3D 场景离屏出片与参考像素纯净性边界
归谁：渲染与相机投影归 `three` `0.187.0`（https://github.com/mrdoob/three.js，已装于 `package.json`）；离屏出片宿主唯一主人是 `src/workbench/generationCanvas/nodes/director/agent/DirectorHeadlessCapture.tsx` 与 `src/workbench/generationCanvas/nodes/director/scene/capture/CaptureBinder.tsx`；预演新鲜度判据唯一主人是 `src/workbench/generationCanvas/nodes/director/model/directorPreviewState.ts`
我们哪里绕开了它：原 `DirectorHeadlessCapture.tsx`（`CaptureDriver` 默认 `burnLabels = true`）与 `useDirectorOutputs.ts`（`takeScreenshot` / `recordVideo` 显式传 `burnLabels: true`）在生产参考出片路上打开了本应仅用于实时监看的标签烧录；`directorPreviewState.ts` 的 `directorPreviewSourceFingerprint` 未纳入出片格式版本。

**成熟实现对照（必填）**：
- **L1（通用渲染标准）**：`three.js` `WebGLRenderer`（https://github.com/mrdoob/three.js/blob/dev/src/renderers/WebGLRenderer.js）本身只渲染场景几何与光照，不把编辑期 HUD / 文字标注烧进 render target；HUD 覆盖层永远由上层视口/监看单独合成。
- **L2（同类业务取舍）**：Blender / Unreal Sequencer 的 playblast / movie render 管线把「viewport overlay」和「reference / final render pass」硬隔离，避免标注污染下游合成或 AI 控制图（如 ControlNet / depth / staging pass）。
- **L3（UI/组件原语）**：Nomi 已在实时视口使用 DOM `<ViewportLabels>`（`DirectorViewport.tsx`），手机监看（`useMobilePreview.ts`）是唯一需要把名字牌烧进像素帧的终端监看流；把 `burnLabels` 从 `DirectorHeadlessCapture` 公共属性中删除后，参考出片路径在类型与运行时上都无法再误开标签烧录。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 仅在调用方传 `burnLabels={false}`，保留 prop 默认 `true` | 改 2 行，但未消除根因 | 会：任意新调用方漏传仍烧录标签 | 旧项目与新入口仍易回潮 | 否 |
| 换一种做法 | 从 `DirectorHeadlessCapture` 删除 `burnLabels` prop 并硬编码 `false`；`useDirectorOutputs` 固定 `false`；保留 `useMobilePreview` 与 DOM 视口名牌；新增 `describeCharacterPositions` 复用 `buildCaptureCamera` 把左右顺序写入提示词并明说不生成头顶文字；`directorPreviewSourceFingerprint` 纳入 `DIRECTOR_CAPTURE_FORMAT_VERSION = 2` | 新增一个纯投影辅助函数并让旧 3D-BOX 预演免费重渲一次 | 不会（`DirectorHeadlessCapture` 类型上不可传 `burnLabels`，参考出片路径默认纯净） | 旧的静态 `outputs.screenshots` / `outputs.videos` 与站位图节点暂无指纹字段，需诚实披露 | **推荐** |
| 删掉 | 直接删除 `CaptureBinder` 的 `burnLabels` 与 `drawLabels` | 最小删除范围会破坏手机监看端识别角色名 | 不会，但监看体验倒退 | 破坏 `useMobilePreview.ts` 与 `ViewCamera.test.ts` 现有监看契约 | 否 |

### 7. 用户要权衡的核心

以「旧 3D-BOX 预演在下次生成前免费重渲一次」的微小一次性代价，彻底消除参考图/视频带假文字标签污染生成画面的根因，同时保留实时编辑视口与手机监看上的角色名牌。

## 特征测试清单（动结构前先锁住）

- `src/workbench/generationCanvas/nodes/director/scene/ViewCamera.test.ts` — 锁住 `CaptureBinder` 在 `burnLabels: true` 下与视口投影同锚点及祖先隐藏语义（手机监看路径）。
- `src/workbench/generationCanvas/nodes/director/agent/DirectorHeadlessCapture.test.ts` — 锁住 `DirectorHeadlessCaptureProps` 无 `burnLabels` 属性且运行时固定传 `burnLabels: false`。
- `src/workbench/generationCanvas/nodes/director/useDirectorOutputs.test.ts` — 锁住 `takeScreenshot` 与 `recordVideo` 固定传 `burnLabels: false`。
- `src/workbench/generationCanvas/nodes/director/useMobilePreview.test.ts` — 锁住手机监看仍传 `burnLabels: true`。
- `src/workbench/generationCanvas/nodes/director/agent/describeCharacterPositions.test.ts` — 锁住 0/1/2+ 角色、默认人偶名省略、反方向机位左右翻转、开头帧措辞、zh/en、隐藏祖先与相机后剔除。
- `src/workbench/generationCanvas/nodes/director/model/directorPreviewState.test.ts` — 锁住不含 `captureFormatVersion: 2` 的旧预演指纹自动判 `stale` 并触发免费重渲。
- `src/workbench/generationCanvas/nodes/director/agent/attachCameraMoveToTarget.test.ts` — 锁住 3D-BOX 预演提示词里的 `3D-BOX 人物位置：` 行替换与禁文字说明。
- `src/workbench/creation/storyboard/exec/outboundContract.test.ts` — 锁住站位构图参考后缀包含禁文字标签说明与人物位置。
