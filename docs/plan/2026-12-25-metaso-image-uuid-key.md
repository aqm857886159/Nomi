# 设计卡：秘塔出图请求编号改 UUID v5，自家文件当参考改给图片本体

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

- 状态：已实现（`fix/metaso-image-uuid-key`，#287），待合并。
- 方向检查：`docs/engineering/direction-checks/2026-12-25-metaso-documented-input-rules.md`
- 根因合同：`docs/fixes/2026-12-25-metaso-documented-input-rules.root-cause.json`

```
改动名：秘塔文档输入规则进声明 (#287)    类别：[花钱]
改动规模：生产代码 9 个文件 +45 / -16（净 +29 行）；测试 4 个文件 +63 / -2
```

## 先查别人

1. **RFC 9562 §5.5（UUID v5）** · [RFC 9562](https://www.rfc-editor.org/rfc/rfc9562#section-5.5) · 同一输入恒得同一 UUID，Node 内置 `crypto` 无内置 v5；对照 [`uuid` 的 `v35.ts`](https://github.com/uuidjs/uuid/blob/main/src/v35.ts) 只需 4 行 SHA-1 + 版本/变体位，**不往 `package.json` 新增 `uuid` 依赖**，测试用 Python `uuid.uuid5` 公开值独立核对。
2. **Stripe 客户端** · [RequestSender.ts](https://github.com/stripe/stripe-node/blob/master/src/RequestSender.ts) · 写请求固定用 `Idempotency-Key` 发 UUID；我们把格式要求声明到 `HttpOperation["idempotency"].shape`，默认仍保持 `hex` 兼容升级前在途单。
3. **fal 客户端** · [storage.ts](https://github.com/fal-ai/fal-js/blob/main/libs/client/src/storage.ts) · 手里有文件本体时优先内联/上传，不盲递远程链接；我们在 `OWN_FILES_UNREACHABLE` 登记秘塔域名，命中的自家链接在 `referenceLinkPolicy` 直接判 `dead` 改走图片本体。

## 九格

| 格 | 结论 | 证据 |
|---|---|---|
| ★1 用户怎么用 | 创作者用秘塔出图、或拿秘塔刚出的图当参考出视频时，点生成能一次成功，不因「请求编号无效」或「private address」白失败。不做：不改界面、不换在途视频单的 `hex` 算法。 | 离线付费读回（见下表）与 4 个单测/回环测试 |
| ★1b 连带界面 | 无界面改动，无新增按钮或文案。 | diff 仅限 `electron/` 与 `docs/` |
| ★1c 老用户 | 无存量数据迁移。缺省 `shape` 仍为 `hex`，升级前在途付费提交重发仍得同一摘要值；退回旧版打开项目无格式冲突。 | `generationIdempotencyKey.ts` |
| ★2 谁说了算 | 幂等值派生唯一归 `deriveWireIdempotencyKey`；格式声明唯一归 `HttpOperation["idempotency"].shape`；自家文件不可达域名表唯一归 `OWN_FILES_UNREACHABLE` + `isUnreachableOwnFile`。 | `docs/fixes/2026-12-25-metaso-documented-input-rules.root-cause.json` |
| ★3 源头无错与单源演进 | 不在秘塔出图处另拼 UUID，也不留并行旧字段；`runtime.ts` 与 `apimartGenerationProvider.ts` 统一透传 `idempotencyDeclaration`，`vendorHttp.ts` 仍只接品牌类型 `WireIdempotencyKey`。 | `git diff --numstat origin/main...HEAD`（+45 / -16，净 +29） |
| ★4 全状态 | 成功：出图与图生视频正常受理并落盘。失败/重试：同一内部键重发得同一 UUID v5 或 hex。外域链接：非 `metaso.cn` 域名仍按原逻辑探测，不多传。 | `metasoLoopback.test.ts`、`assetTransportRuntime.test.ts` |
| 5 中途表 | 本次不改队列、轮询与取消状态机；只修正提交请求头与参考素材传递形式。真实在途断线重连未单独验证。 | 下文「未验证范围」 |
| 6 外部数据与失败 | 回环假服务器按秘塔文档与真跑原话校验：`/image_generation` 非 UUID 回 `400`「请求编号无效」；`metaso.cn` / `files.metaso.cn` 自家链接直接判 `dead` 改给 data URL。 | `metasoLoopback.test.ts`、`assetTransportRuntime.test.ts` |
| ★7 性能 | 不是新功能。命中的自家链接省掉一次注定失败的探测请求，其余路径无额外开销。 | `assetTransportRuntime.test.ts`（`probed.urls` 为空） |
| 8 真实条件 | 已完成真额度离线读回（见下表）；账本仅晋升 `metaso/minimax-h3/video` 与 `metaso/minimax-h3-image/image`。 | `docs/integration-certification/model-certification-ledger.json` |
| 拍板图清单 | 不适用：无任何界面改动。 | — |
| ★9 验收与回滚 | 回滚直接 revert 本分支合并提交，无数据迁移、无新增依赖。2027-01-08 复查失败日志中两类报错是否为 0。 | 方向检查 §7 |

## 离线付费读回证据

| 模型 | 产物 | 尺寸 / 时长 | sha256 前缀 | 新进程无凭据离线读回 |
|---|---|---|---|---|
| `MiniMax-H3-Image` | `.jpg`，`298,896` bytes | `768×1376` | `969cd50cc39d` | 画布 `15/15`，时间轴 `57.03s` |
| `MiniMax-H3` | `.mp4`，`1,769,680` bytes | `480×832`，`5.17s` | `6d9acf93e291` | 画布 `15/15`，时间轴 `57.03s` |

## 改动清单（+45 / -16 净 +29 代码；4 个测试文件 +63 / -2）

- 生产代码（9）：`electron/capabilityCore/apimartGenerationProvider.ts`（+2/-2）、`electron/catalog/assetIngestionRegistry.ts`（+14/-0）、`electron/catalog/assetTransportRuntime.ts`（+3/-2）、`electron/catalog/metasoImages.ts`（+1/-1）、`electron/catalog/metasoVendor.ts`（+4/-2）、`electron/catalog/types.ts`（+3/-0）、`electron/runtime.ts`（+1/-1）、`electron/shared/generationIdempotencyKey.ts`（+13/-4）、`electron/vendor/vendorHttp.ts`（+4/-4）。
- 测试（4）：`electron/catalog/assetTransportRuntime.test.ts`（+45/-0）、`electron/catalog/metasoLoopback.test.ts`（+9/-1）、`electron/shared/generationIdempotencyKey.test.ts`（+8/-0）、`electron/vendor/vendorHttp.test.ts`（+1/-1）。

## 未验证范围

- 完整工作台端到端 UI 流程（本次读回为离线新进程无凭据读取）。
- 真实付费提交中途断线后的重发与服务端幂等去重认账。
- `MiniMax-H3-Regeneration`（`metaso/minimax-h3-regeneration/video`）重生成端点未真跑，账本维持原状。
