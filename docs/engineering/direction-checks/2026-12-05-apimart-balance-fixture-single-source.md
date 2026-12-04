# 方向检查：APIMart 余额读取应复用单源连接基址、出站守卫与统一演练假 Key

**这一处的全图在哪**：表外（不在 `docs/engineering/seams.json` 交接处表内；概念主人在 `docs/engineering/concept-owners/catalog.vendor-account-balance.json`，上版复盘见 `docs/engineering/direction-checks/2026-11-24-apimart-balance-sources.md`）。链路：`ApimartConnectPage` / 发送侧 / 模型设置 → `electron/catalog/rendererCatalogMutation.ts:152` 或 `electron/ai/onboarding/onboardingIpc.ts:101,116,118` → `electron/ai/onboarding/vendorAccountBalance.ts`（`balanceReader` / `checkVendorAccountBalance` / `readVendorAccountBalance` / `readModelSettingsAccount`）→ 官方端点 `/v1/user/balance` 与 `/v1/balance`。

### 0. 一句话根因

余额读取在已有唯一连接基址主人（`userVendorBaseUrl`）与凭据出站守卫（`authorizeSubmitDestination`）之外自造了一套硬编码官方 origin 白名单，同时 14 条走查绕开 `REHEARSAL_FAKE_KEY` 各自硬编码无 `sk-` 前缀假 Key、回环夹具缺 `/v1/user/balance` 路由，导致合法自定义/回环地址保存 Key 误报 `unavailable` 卡死接入页。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `0d3f0067a` → `bacbc2539` → `252d06033` → `d56ec3989` → `00da4bce9`（14 天文件第 5 修、目录第 8 修） | 接入保存、发送侧、模型设置先后接进 `vendorAccountBalance.ts`，连续修来源混读、逻辑错误码、并发缓存与 `checkedKeyId` 隔离，始终未打通与 `userVendorBaseUrl` 夹具门及统一假 Key 的契约 | 同一模块反复补字段与局部守卫，缺少单源基址/测试夹具收敛 |
| C-02 夜跑 12 条 `.rehearsal.walk.mjs` + `reference-dead-link.walk.mjs`（`[data-apimart-connect-page]` 不卸载） | 双重命中：① `vendorAccountBalance.ts:84-92` 在 `authorizeSubmitDestination` 前硬拦 `127.0.0.1` 回环；② 13 条 rehearsal 与 `reference-dead-link.walk.mjs:21` 硬编码无 `sk-` 假 Key 被 `isApimartKeyCandidate` 拒；③ `agent-runtime-fixture.mjs:578` 缺 `GET /v1/user/balance` | 平行 origin 分叉 + 测试常数多源抄写 + 夹具端点滞后 |
| C-02 `tests/ux/t5-onboarding-s7b.walk.mjs`（等 `[data-apimart-key-error]` 超时） | 走查第 524 行把 `apimart.baseUrlHint` 设成 `http://127.0.0.1:<port>`，`vendorAccountBalance.ts:89` 拒掉后返回 `unavailable`，触发 `ApimartConnectPage.tsx:463` 无 `data-apimart-key-error` 的报错分支 | 平行 origin 分叉把合法回环探针折成 `unavailable` |

### 2. 为什么这一类会一直出现

`userVendorBase.ts` 已按「E2E 夹具开关 → 用户 `baseUrlHint`」给出唯一基址，`vendorOutboundGuard.ts` 已按「绑定 origin + 官方备用域」守住凭据不外泄，`_paidRun.mjs` 已导出 `REHEARSAL_FAKE_KEY`。但 `vendorAccountBalance.ts` 为防带 Key 读余额发错站，在 `balanceReader` 内另起 `allowedOrigins` 硬编码白名单，既无视 `productionFixtureBaseOriginFromEnv` 也早退于 `authorizeSubmitDestination`；演练脚本又各自复制 `FAKE_KEY` 串而未引用 `REHEARSAL_FAKE_KEY`。

体验铁律落点：**⑫ 点了=以为的**（用户在连接页粘贴有效 Key 或在回环测试环境点保存，预期写入凭据并进入可用或明确 401/403 提示，实际误落「模型目录当前不可用」卡死页内；⑩、⑪ 不经此链）。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 凡开启 `NOMI_E2E_PRODUCTION_FIXTURE=1` 或演练回环经连接页保存 Key，仍必返 `unavailable` 并卡死连接页 | `node tests/ux/paid-env-key-connect.rehearsal.walk.mjs` 或 `node tests/ux/t5-onboarding-s7b.walk.mjs` |
| 2. 只要 `isApimartKeyCandidate` 或 APIMart 余额路由再调字段，散落在 `tests/ux/` 的 14 份硬编码 `FAKE_KEY` 与 `agent-runtime-fixture.mjs:578` 会继续整批静默失效 | `git grep -n "rehearsal-fake-key-0123456789abcdef\|reference-dead-link-fake-key" tests/` |
| 3. `readVendorAccountBalance`（发送侧）与 `checkVendorAccountBalance`（接入侧）若继续各自保留独立 origin 判断，未来新增备用域或夹具切换时两处表现再次分叉 | 对比 `electron/ai/onboarding/vendorAccountBalance.ts:84-99` 与 `electron/catalog/userVendorBase.ts:23-29` |

### 4. 靶子独立性检查

- 尺子并非同一条线抄写：`isApimartKeyCandidate`（`electron/shared/contracts/vendorAccountBalance.ts:39`）、`REHEARSAL_FAKE_KEY`（`tests/ux/_paidRun.mjs:53`）与 `userVendorBaseUrl`（`electron/catalog/userVendorBase.ts:23`）均为既有单源合同；14 条夜跑红项是线上走查独立暴露的真阻断。
- `vendorAccountBalance.test.ts:112-118` 仍保持「未经官方或 Gated E2E 夹具开关授权的自定义中转 `https://relay.example.test` 返回 `null` 且 0 次出站」，不得削弱任何防外泄安全线。

### 5. 这一整块归谁（P0）

这一整块：APIMart 连接基址解析、带凭据余额/额度探测的出站归属守卫，以及无 Key 演练假凭据与回环夹具应答。
归谁：连接基址归 `electron/catalog/userVendorBase.ts:23`（E2E 回环夹具口 `electron/shared/productionRunE2eFixtureGate.ts:31`）；带凭据去向归 `electron/vendor/vendorOutboundGuard.ts:33`（`judgeCredentialDestination` 在 `electron/catalog/credentialBinding.ts:121`）；演练假 Key 归 `tests/ux/_paidRun.mjs:53`；官方端点语义归 `https://docs.apimart.ai/en/api-reference/account/user-balance` 与 `https://docs.apimart.ai/en/api-reference/account/token-balance`。
我们哪里绕开了它：`electron/ai/onboarding/vendorAccountBalance.ts:84-92` 在 `userVendorBaseUrl(vendor)`（81 行）之后、`authorizeSubmitDestination`（99 行）之前自建 `!allowedOrigins.includes(parsedBase.origin)` 平行过滤，绕开了 E2E 回环单源与凭据绑定守卫；`tests/ux/paid-env-key-connect.rehearsal.walk.mjs:23`、`tests/ux/reference-dead-link.walk.mjs:21` 等 14 处硬编码假 Key 绕开了 `_paidRun.mjs:53` 的 `REHEARSAL_FAKE_KEY`；`tests/ux/agent-runtime-fixture.mjs:578` 只应答 `/v1/balance`，漏接 `/v1/user/balance`。

**自写登记说明（`self-written.json`）**：
- `send-cost-account-balance`（`docs/engineering/self-written.json:2621`，`status: justified`）：**为什么现在换不了现成方案**——需将主进程 APIMart 凭据、官方余额读取与 Nomi 按镜约价对比，输出「还差 N 积分 + 去充值」且未知/无限(`-1`)退回正常发送；传输、凭据解密与目的地授权已复用既有模块。**哪天换**：按 `self-written.json:2645` 约定，在建立统一供应商账户中心时并入该唯一 owner 并删掉独立文件。
- `apimart-onboarding-balance`（`docs/engineering/self-written.json:2694`，`status: justified`）：**为什么现在换不了现成方案**——Nomi 接入页需同时区分账户资金（零则停在充值卡）与 Key 额度（单行提示并按 `checkedKeyId` 隔离）并恢复原节点草稿，无通用库表达此双信号动作流。**哪天换**：按 `self-written.json:2718` 与上版复盘约定（2026-12-24 复查），在供应商账户合同或接入流程取消这两路独立信号、或统一连接层能直接提供两份读数与草稿恢复时合并删除。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `vendorAccountBalance.ts:84` 的 `allowedOrigins` 里再拼上环境变量检查；逐个把 14 处 `FAKE_KEY` 手改加 `sk-` | 小（局部几行） | **还会**：`vendorAccountBalance.ts` 与 `userVendorBase.ts` / `authorizeSubmitDestination` 仍维持双份规则；14 个文件继续各自持有假 Key 副本，下次格式微调再全红 | 新增备用域或更换测试 Key 规则时继续漏改某一份 | 不推荐 |
| 换一种做法 | ① 删除 `vendorAccountBalance.ts` 脱离 `userVendorBase.ts` 的平行 origin 分叉，只由 `userVendorBase.ts` 单源 `userVendorFixtureOrigin` 纳入 Gated E2E 回环 origin 并守住未授权自定义中转 `0` 出站；② 14 处硬编码假 Key 全收归 `tests/ux/_paidRun.mjs:53` 的 `REHEARSAL_FAKE_KEY` 并加门岗单测；③ `tests/ux/agent-runtime-fixture.mjs:578` 补齐 `GET /v1/user/balance` | 中（改单源基址导出 + 余额读者 + 夹具 + 14 处走查导入） | **同类收口**：基址（含 E2E 回环）全归 `userVendorBase.ts:23`，假 Key 全归 `REHEARSAL_FAKE_KEY`，消灭两处平行分叉，同时正式打包与官方外发防线零退化 | 需保证 `NOMI_E2E_PRODUCTION_FIXTURE` 仍 strictly fail-closed 且 `relay.example.test` 仍 `0` 出站（已加单测钉死） | **推荐（协调裁决采纳）** |
| 删掉 | 删除接入保存时的 `checkVendorAccountBalance` 预检，退回只走 `validateCandidateCredential` | 需处理充值卡/Key 额度双态 UI 退化 | 消除当前阻塞，但破坏 `docs/plan/2026-11-24-t5-onboarding-s6.md` 已拍板的账户零余额停充值卡与 Key 额度提示需求 | 回退已上线用户价值与 S6 合同 | 不推荐 |

### 7. 用户要权衡的核心

删掉 `vendorAccountBalance.ts` 私设的平行 origin 判断和 14 份手抄假 Key，全收归 `userVendorBaseUrl`（含 Gated E2E 回环单源）+ `REHEARSAL_FAKE_KEY`（并保持正式包与非授权中转域 `0` 出站安全底线不变），即可在不改变生产任何花钱安全行为的前提下彻底收口该类问题。

## 特征测试清单（动结构前先锁住）

- `electron/ai/onboarding/vendorAccountBalance.test.ts`（锁住官方 origin 读取、未知/无权 `relay.example.test` 0 出站拒绝，以及 Gated E2E 回环单源放行）
- `tests/ux/_paidRun.test.mjs`（锁住所有演练假 Key 复用 `REHEARSAL_FAKE_KEY` 并通过 `isApimartKeyCandidate`）
- `tests/ux/paid-env-key-connect.rehearsal.walk.mjs`、`tests/ux/reference-dead-link.walk.mjs`、`tests/ux/t5-onboarding-s7b.walk.mjs`（实窗走查锁住连接页保存闭环）
