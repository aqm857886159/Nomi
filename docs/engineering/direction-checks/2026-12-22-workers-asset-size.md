# 方向检查：官网活演示打包成功后仍无法部署

**这一处的全图在哪**：表外。依赖解析 → `vite.config.ts` 主构建与独立 Worker 构建 → `vite.siteDemo.config.ts` → `marketing/assets/demo/` → `check-site-live-demos.mjs --built` → Wrangler 静态资源清单。

### 0. 一句话根因

升级时拆开了抠图库与推理运行时的版本约束，构建又只识别已知资源名，导致从未被页面直接引用的大文件也能通过官网验收。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| [12 月 21 日旧案](2026-12-21-site-demo-release-media.md)（修复 `6cc22c270`） | 桌面发布插件把亮点视频写入演示目录，媒体清单失配 | 共享构建带入目标不需要的文件 |
| #2168 | ORT 1.31.1 新增的 Asyncify 资源逃过 JSEP 匹配，单文件 28,747,738 字节，Wrangler 报 `Asset too large` | 同类，部署前未验最终文件大小 |

### 2. 为什么这一类会一直出现

`pnpm-lock.yaml` 记录了抠图库 1.7.0 要求 ORT Web 1.21.0 却解析到 1.31.1。抠图可导入默认和 WebGPU 两个入口，用自己的版本化镜像，深度推理用随包文件。运行时设置 `wasmPaths` 不会阻止 Vite 在构建时复制静态资源。原门岗只核入口引用与已知发布媒体，漏掉嵌套文件。体验铁律 ⑩⑪⑫ 均不适用，故障发生在站点发布前。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 单升 ORT 仍可能带入不匹配的运行时 | 对比抠图库声明的 peer、实际解析版本和随包版本，再核对两条推理路径 |
| 换文件名或扩展名仍能绕开原检查 | 在有效演示副本的子目录加入无引用的 26,214,401 字节文件，比较 `--built` 与 Wrangler 结果 |

### 4. 靶子独立性检查

合入主线后的修复前版本在 `WORKERS_CI=1` 下构建和 `check:site` 都通过，`wrangler deploy --dry-run` 失败。独立判据取[平台单文件上限](https://developers.cloudflare.com/workers/platform/limits/) 25 MiB。未见正确产物因此误判的证据。保留入口完整性检查，空目录不能过关。

### 5. 这一整块归谁（P0）

这一整块：官网演示所用推理资源的版本配对与部署验收。
归谁：`@imgly/background-removal` 1.7.0 的 peer 决定 ORT Web 版本，[ORT 1.21.0](https://github.com/microsoft/onnxruntime/blob/v1.21.0/js/web/lib/wasm/wasm-factory.ts#L100-L104) 解析资源路径，`scripts/check-site-live-demos.mjs:41` 负责演示产物验收。
我们哪里绕开了它：原提交 `package.json:297`、`package.json:389` 独立升了 Web 和 Common，`vite.config.ts:59` 仅识别 JSEP，`scripts/check-site-live-demos.mjs:59` 从 HTML 引用推断产物完整性。

**成熟实现对照**：[IMG.LY](https://github.com/imgly/background-removal-js/blob/main/packages/web/src/onnx.ts#L45) 在会话创建前指定资源，[微软 ORT](https://onnxruntime.ai/docs/tutorials/web/deploy.html) 支持按执行器选择二进制并指定路径。复用两者的版本约束与路径接口，Nomi 仅维护镜像和桌面随包两处供给约束。第三方最终生成的字节数无法由依赖类型保证，须在构建结束后实测。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同类复发入口 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 给插件补 Asyncify 文件名 | 跟踪上游打包细节 | 新变体与镜像错配 | 高 | 否 |
| 换一种做法 | 依赖升级时按 peer 配对 Web、Common 至 1.21.0，自动比对版本。构建后递归核对整个静态目录，再用 Wrangler 干跑 | 暂缓单升 ORT，增加文件检查 | 新资源仍可能超限，但可在上传前定位 | 低 | 是 |
| 删掉 | 只排除这份 Asyncify 文件，保留原演示和桌面入口，旧项目无迁移 | 须证明所有加载路径均不依赖它 | 仍有版本错配，引用可能悬空 | 高 | 否 |

### 7. 用户要权衡的核心

优先让访客能打开演示、创作者仍能抠图和生成深度视频。待抠图库明确支持目标版本、两条推理路径和站点干跑都通过，再同步升级。

## 特征测试清单（动结构前先锁住）

- `src/lib/removeBackgroundBundle.test.ts` 验证初始化顺序和实际解析的 peer 版本，修前期望 1.21.0、实际 1.31.1。
- `scripts/check-site-live-demos.node-test.mjs` 保留发布媒体旧案，补嵌套文件恰好 25 MiB 通过、多 1 字节失败。2027-01-05 复查上述用例与真实构建干跑，若门岗放行超限文件或误挡合法产物则重开。
