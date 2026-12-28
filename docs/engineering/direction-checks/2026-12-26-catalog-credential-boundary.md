# 方向检查：模型目录凭据与迁移单源边界

**这一处的全图在哪**：表外（模型目录持久化、`networkConfig` 加密与旧版映射迁移闭环）

### 0. 一句话根因

请求头大小写匹配、凭据删除保留与不可信 JSON 字段校验分散在多个读写入口，导致修复一个入口时其余入口仍绕过冲突拒绝、误删密文或抛出/泄漏未脱敏字段。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| F29 冲突拒绝大小写绕过 | `authorization` 与 `Authorization` 按大小写敏感比较，既绕过写入拒绝又在投影中重复返回 | 多处自写归一化口径不一致 |
| v2 `[query, create]` 顺序覆盖 `create` | 逐行直接写入目标槽位而非先按角色归桶，导致查询行在前覆盖创建行 | 顺序依赖的隐式状态覆写 |
| `tx.deleteApiKey` / 清空自定义配置误删 `networkConfig` | 公开 API 已走保留辅助，但事务删除与自定义配置清空仍直接删整条凭据记录 | 同一凭据记录多写口未收口 |
| 异常对象 `{ toString: 1 }` 抛错与字段路径泄漏 | 对不可信 JSON 字段做 `String(...)` 强转并把原始键名直接拼入诊断信息 | 缺少不可信输入统一边界 |

### 2. 为什么这一类会一直出现

模型目录跨主进程读、迁移、投影、导入、事务与清除多个端口。只要任何端口绕过单源归一化、归桶、保留删除或安全键名格式化，同一类缺陷就会在相邻入口复发。

#### 三条体验铁律

| 铁律 | 类根因要回答的问题 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 不适用（本处是模型目录存储与凭据边界，非意图抽取） | 不适用 |
| ⑪ 能选到 | 已连接供应商与加密网络凭据在升级、清除 API Key、切换自定义配置后仍一致可用 | `electron/catalog/networkConfigSecrets.test.ts`、`electron/catalog/catalogPersistenceIsolation.test.ts` |
| ⑫ 点了=以为的 | 不适用（无新增可点目标） | 不适用 |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 新增凭据子字段的删除入口会再次误删同记录下的加密 `networkConfig` | 新增针对 `tx.deleteApiKey` 与清空 `customConfig` 的单测并检查仅当全部密文字段为空才删记录 |
| 新增导入或校验字段会再次在错误信息里回显原始路径/密钥或因非字符串强转抛错 | 传入 `{ toString: 1 }` 与含合成绝对路径的键名运行 `catalogNeverOverwrites.test.ts` 与 `networkConfigSecrets.test.ts` |

### 4. 靶子独立性检查

- 复验由本机独立跨家族模型（read-only）执行，使用内存文件系统与合成凭据独立复现，不复用实现线测试夹具。
- 无「修对反而掉分」先例；此前不通过均对应真实可复现的 P0/P1 安全或数据丢失缺陷。

### 5. 这一整块归谁（P0）

这一整块：模型目录凭据保护、请求头归一化、旧映射迁移与不可信 JSON 诊断脱敏
归谁：我们唯一的主人：`electron/catalog/networkConfigStore.ts`（请求头大小写无关匹配、凭据保留删除、安全诊断键名）与 `electron/catalog/legacyMappingMigration.ts`（共享 `extractLegacyMappingRowStages` 与角色归桶）
我们哪里绕开了它：`electron/catalog/catalogStore.ts` 的 `tx.deleteApiKey` 与 `electron/catalog/customConfigStore.ts` 的清空路径此前直接删除整条凭据记录；`electron/catalog/catalogFileAccess.ts` 与 `electron/catalog/networkConfigStore.ts` 此前将原始字段名拼入错误文本。

**成熟实现对照（必填）**　跨层对照 **L1** HTTP Fetch `Headers` 大小写无关名称语义（https://github.com/nodejs/undici/blob/main/lib/web/fetch/headers.js）——统一用小写规范名索引避免 `authorization` 与 `Authorization` 双键并存；**L2** 同类桌面客户端本地凭据存储，按记录内字段存在性决定删记录而非按单一子操作整条清除；**L3** 不适用（主进程存储层，无 UI 组件原语）。保留领域自写原因是目录文件需维持版本化六态只读/备份/迁移与 `safeStorage` 分字段加密合同，外部通用 KV 库不覆盖该约束。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 仅在报错的单个调用点补 `toLowerCase` 或判空 | 小 | 会，相邻删除口与导入校验继续漏 | 高 | 否 |
| 换一种做法 | 在 `networkConfigStore.ts` 收口请求头小写规范名、字段保留删除与安全键名格式化，在 `legacyMappingMigration.ts` 收口角色归桶与严格类型读取 | 需改动 4 个目录内核文件并补回归单测 | 明显收敛，所有入口共用同一边界 | 低 | 是 |
| 删掉 | 删除 `networkConfig` 分字段保留逻辑，清空 API Key 时整条删凭据 | 会静默丢失创作者已配代理与加密请求头 | 会造成数据丢失 | 高 | 否 |

### 7. 用户要权衡的核心

模型目录必须宁可多一次严格拒写与脱敏，也绝不允许静默丢密文、覆盖映射或向诊断文本泄漏本机路径。

## 特征测试清单（动结构前先锁住）

- `electron/catalog/networkConfigSecrets.test.ts`
- `electron/catalog/catalogNeverOverwrites.test.ts`
- `electron/catalog/catalogPersistenceIsolation.test.ts`
