# 方向检查：浏览器侧项目保存的提交临界区（防已删复活与修订号回退）

**这一处的全图在哪**　见交接处全图 [草稿 → 保存](2026-12-23-draft-save-seam.md) 与概念登记 `docs/engineering/concept-owners/project.directory-lifecycle.json`、`docs/engineering/concept-owners/project.name.json`。

### 0. 一句话根因

浏览器侧 `saveProjectRecord` 在 `await stashQuarantineBeforeWrite` 之前就快照了记录存在性与修订号，跨微任务重入后既用旧存在性放行已删项目复活，又用旧修订号覆盖并发改名与保存推进后的版本。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `REV-HOME-PROJECTS-344C-03` P1 #1：浏览器删除项目后，迟到的 `saveProjectRecord`（或带 `previousRecord: null`）把已删项目复活回首页 | `src/workbench/project/projectRepository.ts:419` 仅在 `existingRecord && !latest` 时抛错；删除先于保存或调用方传入 `previousRecord: null` 时 `existingRecord` 为空，跳过拦截直接写回记录与索引 | 跨 `await` 存在性校验缺口（TOCTOU） |
| `REV-HOME-PROJECTS-344C-03` P1 #2：在途 `saveProjectRecord` 与连续两次 `renameLocalProject` 重叠，修订号从 `2` 倒退回 `1` 且备份版本高于现行版本 | `src/workbench/project/projectRepository.ts:374-383` 在 `await` 前用旧 `existingRevision + 1` 固化了 `summary.revision` / `record.revision`，`await` 后只重算命名未重算修订号与元数据 | 跨 `await` 预计算提交状态（非单临界区读改写） |

### 2. 为什么这一类会一直出现

桌面端由 `electron/workspace/workspaceRepository.ts:524-565` 的 `updateWorkspaceProject` 在单把锁与单临界区内统一校验项目存在、绑定身份、命名规则并计算 `revision = existing.revision + 1`。浏览器预览分支此前把「读旧摘要、算 `revision`、校验 `expectedBinding`」放在 `await` 前，把「重读 `latest`、重算命名、备份、写盘」放在 `await` 后，两段状态分裂导致任何并发删除、改名或重叠保存都能撕裂不变量。

体验铁律对照：⑩（意图参数一致性）与 ⑪（模型档案清单）不适用本项目存储层；⑫（点了=以为的）直接受影响——创作者在项目库点击删除后，项目不得因迟到自动保存重新出现，连续改名与保存后版本历史不得倒退。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 删除项目后再触发延迟保存或 `previousRecord: null` 保存，已删项目重新出现在 `listLocalProjects()` | 在 `src/workbench/project/projectRepository.workspace.test.ts` 中 `deleteLocalProject` 后调用 `saveProjectRecord`，未修前 Promise 误 resolve 并复活记录 |
| 一次在途 `saveProjectRecord` 期间连续执行两次 `renameLocalProject`，最终 live `revision` 退回 `1` 而 backup `revision` 为 `2` | 并发发起 `saveProjectRecord` 与两次 `renameLocalProject`，检查 `live.revision` 与 `backup.revision` |
| 两次并发 `saveProjectRecord` 同时跨越 `await`，写出相同 `revision` 并破坏备份单调性 | `Promise.all([saveProjectRecord(...), saveProjectRecord(...)])` 检查返回与落盘修订号严格递增 |

### 4. 靶子独立性检查

- 两项反例由跨家族 Codex 独立评审 `REV-HOME-PROJECTS-344C-03` 提出，非实现线自定靶子。
- 无「修对了反而掉分」先例。
- 回归测试直接断言真实 `localStorage` 键值（live record、backup record、backup index）及 `readLocalProject` / `listLocalProjects`，并在改生产代码前验证双反例均红。

### 5. 这一整块归谁（P0）

这一整块：浏览器预览侧项目记录的持久化提交边界（存在性、绑定身份、命名与单调修订号）。
归谁：src/workbench/project/projectRepository.ts:336 的 saveProjectRecord 与 electron/workspace/workspaceRepository.ts:524 的 updateWorkspaceProject 共同定义「仅更新已存在项目、在无 await 临界区内基于最新已提交版本生成下一修订号」的写契约（浏览器存储基于 WHATWG Web Storage API https://html.spec.whatwg.org/multipage/webstorage.html ）。
我们哪里绕开了它：修复前 src/workbench/project/projectRepository.ts:374-383 在 await 前预计算 revision 与元数据，:409-415 在 await 前校验 expectedBinding，:419 又用 existingRecord && !latest 放行了 deleted-before-save 场景，绕开了单临界区读改写不变量。

**成熟实现对照**　L1 遵循事务式读-改-写原语（[W3C IndexedDB Transaction](https://w3c.github.io/IndexedDB/#transaction-concept) / SQLite 单事务内读后写），确保存在性校验与版本递增之间无让出点；L2 对照同仓桌面主进程 `electron/workspace/workspaceRepository.ts:539-565` 与 [VS Code StorageService](https://github.com/microsoft/vscode/blob/main/src/vs/platform/storage/common/storage.ts)，所有并发写入在串行临界区内读取最新已提交记录再提交；L3 在单线程浏览器 `localStorage` 上以无 `await` 同步段直接实现同等原子性，无需额外自写锁或第三方库。创建记录仍唯一归 `createLocalProject`（`src/workbench/project/projectRepository.ts:149`），`saveProjectRecord` 永不隐式创建。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 加内存 `deletedIds` 集合并只在 `await` 后补一句 `record.revision = latest + 1` | 引入无界内存墓碑且不跨刷新/标签页，其它元数据（`createdAt`、`expectedBinding`、`savedAt`）仍用旧快照 | 会，刷新后或并发修改元数据/绑定时仍漂移 | 内存墓碑与真实存储双轨分叉 | 否 |
| 换一种做法 | 将浏览器侧 `saveProjectRecord` 的存在性校验（无条件要求 `latest` 存在且 `id` 匹配）、`expectedBinding` 校验、命名决策、`nextRevision = (current.revision ?? 0) + 1`、元数据组装、备份与写盘全部收进 `await stashQuarantineBeforeWrite` 后的单个无 `await` 同步临界区，与桌面 `updateWorkspaceProject` 同构 | 重建 `committedSummary` / `committedRecord` 约增 20 行 | 同类跨 `await` 复活与版本倒退在浏览器单线程模型下构造不出来；多标签页跨进程写 `localStorage` 属 Web Storage 原生限制 | 低，仅作用于浏览器预览分支，不改动桌面 IPC 语义 | 是 |
| 删掉 | 删掉浏览器侧 `existingRecord && !latest` 条件分支与 `await` 前对浏览器提交记录的复用，保留 `createLocalProject` 作为唯一新建入口，不改动存储格式与老用户数据 | 与上行合并执行，无独立迁移成本 | 单独删分支不重建 `revision` 仍会版本倒退 | 无 | 合并进「换一种做法」 |

### 7. 用户要权衡的核心

宁可让指向已删项目的迟到保存报错中止，也绝不允许静默复活已删项目或把修订号写回退。

## 特征测试清单（动结构前先锁住）

- `src/workbench/project/projectRepository.workspace.test.ts`（含两条新反例测试：删除后延迟保存 / `previousRecord: null` 不复活且新建项目正常保存；重叠保存 + 连续改名 + 重叠双保存保持 `revision` 严格递增且 `backup.revision <= live.revision`；以及原有在途删除与邻近项目备份索引保护测试）
- `src/workbench/project/projectRepository.rename.test.ts`
- `src/workbench/project/projectRepository.itemQuarantine.test.ts`
- `src/workbench/project/projectDefaultName.test.ts`
- `src/workbench/generationCanvas/reactFlow/canvasManualViewport.test.ts`
- `src/workbench/project/projectPersistenceService.test.ts`
