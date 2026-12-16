# 方向检查：渲染器来源真源与本地协议 CORS 边界

**这一处的全图在哪**：表外（主进程入口与自定义协议边界，不涉跨进程写锁）。链路是「开发/打包渲染器 URL 判定（`electron/main.ts`） + 窗口来源校验（`electron/appWindowRegistry.ts`） → `nomi-local://` 协议响应头与预检闸（`electron/protocol/localProtocol.ts`）」。

### 0. 一句话根因

主进程内「应用自己的渲染器来源是谁」过去由多处硬编码和宽松通配符各自回答：窗口入口在 `electron/main.ts` 硬写 `"http://127.0.0.1:5273"`，协议层用 `"*"` 回避来源匹配且未收紧 `OPTIONS` 预检，导致每次改动策略（如接入 Web Audio `crossOrigin="anonymous"` 或排查本地资源越权访问）都要重复修同一组入口与响应头。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `electron/main.ts` 近 14 天多笔 fix（含 `#1916`、`7cd1e2046`、`41f991431`） | 入口注册、窗口重建、环境判定与安全守卫全集中在主入口文件，缺独立单源边界 | 宿主规则分散在主入口 |
| `electron/protocol/localProtocol.ts`（`9a734f2d9` 及之前） | `withLocalAssetHeaders` 长期写死 `Access-Control-Allow-Origin: *`，且 `OPTIONS` 预检落入文件读取路径返回 404 | 协议层缺与窗口同源的 allowlist |
| 本次收窄（#2225） | 将渲染器来源抽出至 `electron/appWindowRegistry.ts` 单一真源，协议层仅回显命中来源并仅放行 `GET`/`HEAD` 与 `Range` | 源头收口（由分散常量改为单源派生） |

### 2. 为什么这一类会一直出现

`electron/appWindowRegistry.ts` 已经持有 `originOfUrl` 负责把 dev `http://127.0.0.1:5273` 与打包 `file://` 折叠为可比来源，但 `electron/main.ts` 的 `getRendererUrl()` 和 `electron/protocol/localProtocol.ts` 的 CORS 头却各自独立硬编码，互相不知道对方的合法来源集合。

三条体验铁律：不适用（这是主进程协议安全边界收口，不改变创作者的画布参数、模型菜单或可点目标语义）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 若渲染器开发端口通过 `VITE_DEV_SERVER_URL` 或 `NOMI_RENDERER_URL` 切换而协议层仍硬编码默认端口或 `*`，换端口即跨域静音或越权放行 | `pnpm exec vitest run electron/protocol/localProtocol.test.ts`（覆盖 `VITE_DEV_SERVER_URL`、`NOMI_RENDERER_URL` 与未命中来源 403） |
| 第三方网页或 `null` 源通过 `OPTIONS` 探测本地项目资产，若预检未在读盘前拦截会暴露存在性或返回 CORS 头 | `electron/protocol/localProtocol.test.ts` 验证 `Origin: https://evil.example` / `null` / 无 `Origin` 一律 `403` 且无 `Access-Control-*` 头 |

### 4. 靶子独立性检查

- 协议单测 `electron/protocol/localProtocol.test.ts` 直接对照 WHATWG Fetch CORS 规范，分别验证合法开发源 / 打包源回显与恶意源 / `null` 源 / 非法方法与头被拒。
- 真打包 `mac-arm64` `.app` 在独立实窗探针中实测 `file://` 页面 `canvas.toDataURL()` 与 `nomi-local://` `createMediaElementSource` 非零 PCM。
- 没有「修对了反而掉分」的先例。

### 5. 这一整块归谁（P0）

这一整块：Electron 主进程渲染器合法来源清单与 `nomi-local://` 跨源读取策略
归谁：我们唯一的主人 `electron/appWindowRegistry.ts`（`DEFAULT_DEV_RENDERER_URL`、`PACKAGED_RENDERER_ORIGIN`、`resolveExplicitRendererUrl`、`resolveAllowedRendererOrigins` 与 `originOfUrl`）及唯一协议出口 `electron/protocol/localProtocol.ts`（`handleNomiLocalRequest`、`withLocalAssetHeaders`），遵循 WHATWG Fetch CORS 规范（https://fetch.spec.whatwg.org/#cors-protocol-and-credentials）
我们哪里绕开了它：原 `electron/main.ts` `getRendererUrl` 自行硬编码开发端口字符串，原 `electron/protocol/localProtocol.ts` `withLocalAssetHeaders` 直接返回 `"*"` 绕开来源核对，现已收口为从 `electron/appWindowRegistry.ts` 单源读取

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 继续在 `localProtocol.ts` 返回 `*` 或在两处各写一套来源判断 | 零重构成本 | 会；`main.ts` 改端口或新增来源时 `localProtocol.ts` 立刻漂移或过宽放行 | 任意跨源上下文可读取本地资产 | 否 |
| 换一种做法 | 从 `electron/appWindowRegistry.ts` 单源导出渲染器来源集合供 `main.ts` 与 `localProtocol.ts` 共用，协议仅回显命中来源且严格校验预检方法/头 | 需补 20 行来源解析并更新协议测试 | 仅当新增第三类宿主协议时需在同一真源登记 | 打包 `file://` 若发出 `Origin: null` 需实窗核对（已用真 `.app` 实测通过） | 是 |
| 删掉 | 移除 `nomi-local://` CORS 支持 | 破坏画布 `canvas.toDataURL()` 与预览 Web Audio 非零出声 | 不适用 | 功能直接失效 | 否 |

### 7. 用户要权衡的核心

将 `nomi-local://` CORS 收窄到与主窗口同一份渲染器来源真源，换取不向任意源或 `null` 源暴露本地资产读写权限，同时通过真打包 `.app` 实测保住 `canvas.toDataURL()` 与 Web Audio 预览出声。

## 特征测试清单

- `electron/protocol/localProtocol.test.ts`：覆盖默认 dev 源、环境变量覆写 dev 源、打包 `file://` 源、恶意/不透明/缺失 `Origin` 拒绝、`OPTIONS` 方法与 `Range` 头白名单，以及 `200`/`206`/`416`/`HEAD` 语义。
- `electron/ipcSenderGuard.test.ts`：守卫继续共用 `appWindowRegistry.ts` 窗口与来源定义。
- `tests/perf/canvas-scale/previewCutOracle.node-test.mjs`：区分舞台在场媒体数与离场归零的音频节点泄漏校验。
