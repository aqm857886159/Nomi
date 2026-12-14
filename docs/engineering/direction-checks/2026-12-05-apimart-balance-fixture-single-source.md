# 方向检查：APIMart 余额读取保持单一官方目标授权并复用隔离测试传输层与受控演练假 Key

**这一处的全图在哪**：表外（不在 `docs/engineering/seams.json` 交接处表内；概念主人在 `docs/engineering/concept-owners/catalog.vendor-account-balance.json`，上版复盘见 `docs/engineering/direction-checks/2026-11-24-apimart-balance-sources.md`）。链路：`ApimartConnectPage` / 发送侧 / 模型设置 → `electron/catalog/rendererCatalogMutation.ts:152` 或 `electron/ai/onboarding/onboardingIpc.ts:101,116,118` → `electron/ai/onboarding/vendorAccountBalance.ts`（`balanceReader` / `checkVendorAccountBalance` / `readVendorAccountBalance` / `readModelSettingsAccount`）→ `authorizeSubmitDestination` 校验唯一官方 `target.href` → `fetchVendorWithBaseFallback` → `electron/appFetch.ts:24`（测试改道 `guardTestNetworkUrl`）。

### 0. 一句话根因

官方域名专用的余额读取误调了会把基址替换成 `127.0.0.1` 的生成夹具入口 `userVendorBaseUrl(vendor)`，与自身的官方白名单自相冲突（绕开了 `appFetch.ts:24` 已有的 `NOMI_TEST_NETWORK_REDIRECTS` 隔离测试改道），同时 14 条走查绕开受控演练常量各自硬编码无 `sk-` 假 Key、回环夹具缺 `GET /v1/user/balance` 路由，导致连接页保存 Key 误报 `unavailable` 或被前端格式校验拦下。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `0d3f0067a` → `bacbc2539` → `252d06033` → `d56ec3989` → `00da4bce9`（14 天文件第 5 修、目录第 8 修） | 接入保存、发送侧、模型设置先后接进 `vendorAccountBalance.ts`，连续修来源混读、逻辑错误码、并发缓存与 `checkedKeyId` 隔离，未厘清官方余额读取与生成夹具基址替换/`appFetch` 测试改道的职责边界 | 同一模块混用生成夹具替换与官方白名单，缺少单一目标 URL 与测试传输边界收敛 |
| C-02 夜跑 12 条 `.rehearsal.walk.mjs` + `reference-dead-link.walk.mjs`（`[data-apimart-connect-page]` 不卸载） | 三重命中：① `vendorAccountBalance.ts:81` 调 `userVendorBaseUrl(vendor)` 在 `NOMI_E2E_PRODUCTION_FIXTURE=1` 下拿到 `127.0.0.1` 后被下一行 `allowedOrigins` 自拦；② 14 条走查硬编码无 `sk-` 假 Key 被 `isApimartKeyCandidate` 拒；③ `agent-runtime-fixture.mjs` 缺 `GET /v1/user/balance` | URL 构造层与测试传输层职责错位 + 假 Key 多源手抄 + 夹具端点滞后 |
| C-02 `tests/ux/t5-onboarding-s7b.walk.mjs`（等 `[data-apimart-key-error]` 超时） | 走查手改 `apimart.baseUrlHint` 为 `http://127.0.0.1:<port>`（而非像 `t5-onboarding-s6.walk.mjs` 那样经 `NOMI_TEST_NETWORK_REDIRECTS` 改道），被 `allowedOrigins` 拒为 `unavailable`，落入无 `data-apimart-key-error` 的目录不可用分支 | 走查手改连接基址代替 `appFetch` 隔离改道 |

### 2. 为什么这一类会一直出现

`vendorAccountBalance.ts` 只服务官方/备用域余额与额度端点（自定义中转必须 `0` 出站拒绝），而 `appFetch.ts:24`（`guardTestNetworkUrl`）早已提供不污染业务 URL 与凭据源绑定（`authorizeSubmitDestination`）的 `NOMI_TEST_NETWORK_REDIRECTS` 回环改道。只因 `balanceReader` 顺手调了面向上传/生成的 `userVendorBaseUrl(vendor)`，在 E2E 开关打开时把官方 URL 提前换成了 `127.0.0.1`，才与自身白名单及 `credentialBinding` 打架；同时演练假 Key 散落在 14 个走查文件里未做 AST 导入源门岗约束。

体验铁律落点：**⑫ 点了=以为的**（用户在连接页粘贴有效 Key 或在回环演练点保存，预期写入凭据并进入可用或明确 401/403 提示，实际误落「模型目录当前不可用」卡死页内；⑩、⑪ 不经此链）。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 凡开启 `NOMI_E2E_PRODUCTION_FIXTURE=1` 经连接页保存 Key，仍因 `userVendorBaseUrl` 返回 `127.0.0.1` 被 `allowedOrigins` 拒成 `unavailable` 卡死连接页 | `node tests/ux/paid-env-key-connect.rehearsal.walk.mjs` |
| 2. 若在 `vendorAccountBalance.ts` 内私自放行回环并把 `authUrl` 与实际 `target.href` 分离，凭据守卫检查的主机与真正收件主机脱钩，违背 `vendorOutboundGuard.ts:22` 单一最终 URL 契约 | 审查 `electron/ai/onboarding/vendorAccountBalance.ts` 是否向 `authorizeSubmitDestination` 与 `doFetch` 传入同一个 `target.href` |
| 3. 若单测只按正则或变量名查假 Key，新增走查手写内联 `sk-` 字面量或本地同名常量仍会漏网分叉 | `pnpm exec vitest run tests/ux/_paidRun.test.mjs` |

### 4. 靶子独立性检查

- 尺子并非同一条线抄写：`isApimartKeyCandidate`（`electron/shared/contracts/vendorAccountBalance.ts:39`）、`authorizeSubmitDestination`（`electron/vendor/vendorOutboundGuard.ts:33`）、`guardTestNetworkUrl`（`electron/testNetworkGuard.ts:101`）、`REHEARSAL_FAKE_KEY`（`tests/ux/_paidRun.mjs:53`）与自定义中转夹具专用的 `FAKE_RELAY_KEY`（`tests/ux/_relayVideoFixture.mjs:6`）均为既有独立边界。
- `vendorAccountBalance.test.ts` 保持「自定义中转 `https://relay.example.test` 与直接手填 `http://127.0.0.1` 在开发态及三开关齐全打包态下一律返回 `null`/`unavailable` 且 `0` 次出站」。

### 5. 这一整块归谁（P0）

这一整块：APIMart 官方余额/额度探测的单一目标 URL 授权、E2E 回环改道传输，以及演练假凭据单源导入与回环夹具鉴权应答。
归谁：余额目标构造归 `electron/ai/onboarding/vendorAccountBalance.ts:68`（备用域 `electron/vendor/vendorBaseFallback.ts:239`）；带凭据最终 URL 授权归 `electron/vendor/vendorOutboundGuard.ts:33`；测试回环改道归 `electron/appFetch.ts:24`（`electron/testNetworkGuard.ts:101`）；APIMart 演练假 Key 归 `tests/ux/_paidRun.mjs:53`（`REHEARSAL_FAKE_KEY`），独立中转视频夹具假 Key 归 `tests/ux/_relayVideoFixture.mjs:6`（`FAKE_RELAY_KEY`）；官方端点语义归 `https://docs.apimart.ai/en/api-reference/account/user-balance` 与 `https://docs.apimart.ai/en/api-reference/account/token-balance`。
我们哪里绕开了它：`electron/ai/onboarding/vendorAccountBalance.ts:81` 误调生成夹具替换入口 `userVendorBaseUrl(vendor)` 而非直接读取 `vendor.baseUrlHint` 交由 `appFetch.ts:24` 改道；14 处走查绕开 `_paidRun.mjs:53` 手抄假 Key；`tests/ux/t5-onboarding-s7b.walk.mjs` 手改 `baseUrlHint` 与手抄 4 个域名；`tests/ux/agent-runtime-fixture.mjs` 漏接带鉴权核验的 `GET /v1/user/balance`。

**自写登记说明（`self-written.json`）**：
- `send-cost-account-balance`（`docs/engineering/self-written.json:2621`，`status: justified`）：**为什么现在换不了现成方案**——需将主进程 APIMart 凭据、官方余额读取与 Nomi 按镜约价对比，输出「还差 N 积分 + 去充值」且未知/无限(`-1`)退回正常发送；传输、凭据解密与目的地授权已复用既有模块。**哪天换**：按 `self-written.json:2645` 约定，在建立统一供应商账户中心时并入该唯一 owner 并删掉独立文件。
- `apimart-onboarding-balance`（`docs/engineering/self-written.json:2694`，`status: justified`）：**为什么现在换不了现成方案**——Nomi 接入页需同时区分账户资金（零则停在充值卡）与 Key 额度（单行提示并按 `checkedKeyId` 隔离）并恢复原节点草稿，无通用库表达此双信号动作流。**哪天换**：按 `self-written.json:2718` 与上版复盘约定（2026-12-24 复查），在供应商账户合同或接入流程取消这两路独立信号、或统一连接层能直接提供两份读数与草稿恢复时合并删除。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `vendorAccountBalance.ts` 白名单塞入 `127.0.0.1` 例外并把 `authUrl` 与实际 `target.href` 拆成两个 URL；逐个手改假 Key | 小 | **还会且埋安全隐患**：凭据守卫检查的主机与实际收件主机分离；走查仍可再写本地假 Key 常量绕过检查 | 破坏 `authorizeSubmitDestination` 必检最终请求 URL 的安全不变量 | 不推荐 |
| 换一种做法 | ① `vendorAccountBalance.ts` 直接从 `vendor.baseUrlHint` 构造并授权唯一官方 `target.href`，E2E 回环完全走 `appFetch.ts:24` 既有 `NOMI_TEST_NETWORK_REDIRECTS`（`s7b` 复用 `codeDeclaredFallbackOrigins('apimart')`）；② 14 份 APIMart 演练走查统一导入 `REHEARSAL_FAKE_KEY`（中转夹具保留独立 `FAKE_RELAY_KEY` 避免耦合 Playwright），`_paidRun.test.mjs` 用 TS AST 强校验真实 `import` 绑定；③ `agent-runtime-fixture.mjs` 核验 Bearer 头并分列记录 `accountBalanceProbes` 与 `balanceProbes` | 小（生产文件仅改 2 行 + 测试与走查收口） | **源头消灭**：生产代码零测试分支、零双 URL 分裂，假 Key 经 AST 锁死真实导入源 | 零生产行为变化，开发/三开关打包 E2E 均由单测与实窗走查覆盖 | **推荐（协调裁决采纳）** |
| 删掉 | 删除接入保存时的 `checkVendorAccountBalance` 预检 | 需退化充值卡与额度提示 UI | 破坏 `2026-11-24-t5-onboarding-s6.md` 已拍板的零余额停充值卡与 Key 额度提示合同 | 回退已上线用户价值 | 不推荐 |

### 7. 用户要权衡的核心

让 `vendorAccountBalance.ts` 只构造并授权唯一官方 `target.href`、把 E2E 回环改道彻底归还给 `appFetch` 隔离测试传输层，并用 AST 门岗锁死 `REHEARSAL_FAKE_KEY` / `FAKE_RELAY_KEY` 单源导入，生产代码更短（仅 2 行净改动）且凭据出站安全不变量 100% 严丝合缝。

## 特征测试清单（动结构前先锁住）

- `electron/ai/onboarding/vendorAccountBalance.test.ts`（显式设定全部 E2E/打包/网络改道开关，锁住单一官方 `target.href` 授权、`appFetch` 回环改道、以及自定义中转/回环 `baseUrlHint`/篡改绑定 0 出站拒绝）
- `tests/ux/_paidRun.test.mjs`（TS AST 锁住所有走查 `[ENV_KEY_VAR]` 真实导入 `REHEARSAL_FAKE_KEY` 或 `FAKE_RELAY_KEY`，拦截内联 `sk-` 字面量与本地遮蔽常量）
- `tests/ux/paid-env-key-connect.rehearsal.walk.mjs`、`tests/ux/reference-dead-link.walk.mjs`、`tests/ux/t5-onboarding-s7b.walk.mjs`（实窗走查锁住连接页保存闭环与两路余额探测真实鉴权头）
