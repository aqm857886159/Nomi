# 方向检查：视频子进程背压死锁与奇数分辨率剪辑失败（U031、U033）

**这一处的全图在哪**：`electron/video/`（交接处表外；`depthVideoJob.ts` 与 `trimVideoArgs.ts`）。

### 0. 一句话根因

`electron/video/` 下两处 FFmpeg 边界缺少源头防呆：`writeVideoDepthFrames` 只等 `stdin.once("drain")` 忽略编码器早退与取消（磁盘写满必死锁），`buildTrimVideoArgs` 固定 `libx264 + yuv420p` 却未像 `framesToVideoArgs.ts` 一样兜底偶数宽高（奇数分辨率必失败）。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| U031 深度视频磁盘写满卡死 | `writeVideoDepthFrames` 仅等 `drain`，编码器退出时永不触发且 `encoderExit` 触发 UnhandledRejection，项目互斥锁不释放 | 子进程背压等待未监听退出/取消 |
| U033 奇数宽高视频剪辑必失败 | `trimVideoArgs.ts` 用 `libx264 + yuv420p` 却漏了偶数维度滤镜 | 编码器硬约束未在参数构造器源头兜底 |

### 2. 为什么这一类会一直出现

- 正常测试里 mock `PassThrough` 不会触发真实背压 + 编码器中途退出，且常规样例都是 16:9 偶数分辨率。
- 落在铁律 ⑫（点了 = 以为的）：用户点剪辑或取消深度视频，必须给出真结果或及时释放锁，不允许无限卡死或必败。

### 3. 什么会证明这次判断错了

| 出现什么就算判断错了（含不改结构会冒出的下一个） | 谁来发现：哪条回归用例或日巡条件 |
|---|---|
| 深度视频编码器背压期间退出再次卡死或泄漏锁 | `electron/video/depthVideoJob.test.ts` U031 回归用例 |
| 剪辑参数去掉偶数维度滤镜或越界起止时间失效 | `electron/video/trimVideoArgs.test.ts` U033 回归用例 |

### 4. 靶子独立性检查

- 两个用例先在 `origin/main` 实跑证红（且当场抓出未捕获的 `encoderExit` 拒绝），修复后 12/12 全绿。
- 盲区：单测不跑真实满盘内核写错误，靠 mock `stdin.write() === false` + 立即 `destroy` + `close(1)` 复现精确背压退出时序。

### 5. 这一整块归谁（P0）

这一整块：视频本地处理子进程参数构造与背压生命周期控制。
归谁：`electron/video/depthVideoJob.ts:360`（深度视频帧写入与会话清理）、`electron/video/trimVideoArgs.ts:15`（剪辑 FFmpeg 参数纯函数），同族参考 `electron/video/framesToVideoArgs.ts:32`。
我们哪里绕开了它：`depthVideoJob.ts:373` 手写裸 `new Promise(r => stdin.once("drain", r))` 绕开了退出/取消竞态；`trimVideoArgs.ts` 未对 `yuv420p` 的偶数像素硬约束做滤镜兜底。

**成熟实现对照（必填）**

- Node.js Streams `stream/promises` `pipeline`（`https://nodejs.org/api/stream.html#streampipelinesource-transforms-destination-options`）与 FFmpeg `scale` 滤镜文档（`https://ffmpeg.org/ffmpeg-filters.html#scale-1`）及开源视频工具 LosslessCut（`https://github.com/mifi/lossless-cut`）：背压写入必须同时监听 `drain`/`close`/`error`/`abort`，重编码到 `yuv420p` 须保证宽高为 2 的倍数。本处为按帧批写入已有会话进程与纯参数数组构造，直接落地标准 `waitForStdinDrain` 竞态清理与 `scale=max(2\,trunc(iw/2)*2):max(2\,trunc(ih/2)*2)` 即可。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只加一个固定超时 | 超时前仍锁死，长视频误杀 | 会：仍不响应取消与早退 | 高 | 否 |
| 换一种做法 | `waitForStdinDrain` 监听全部终态并释放会话锁 + `trimVideoArgs` 源头加偶数维度滤镜与 `clampTrimRange` 修复 | 小，约 80 行且 +0 自写基线 | 不会从这两处再冒出 | 低 | **推荐** |
| 删掉 | 关闭深度视频背压或禁用重编码剪辑 | 内存爆或切不准帧 | 不满足功能要求 | 体验倒退 | 否 |

### 7. 用户要权衡的核心

奇数分辨率视频剪辑时宽高各裁 1 像素至偶数（人眼不可察），换取 100% 不再被 `libx264` 拒收。

## 特征测试清单（动结构前先锁住）

- `electron/video/depthVideoJob.test.ts`（含 U031 磁盘满背压退出与锁释放回归）
- `electron/video/trimVideoArgs.test.ts`（含 U033 偶数维度滤镜回归）
