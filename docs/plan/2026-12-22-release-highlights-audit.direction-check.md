# 方向检查：发版亮点普查与供应商覆盖门岗（RW）

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

**这一处的全图在哪**：表外（发版亮点与宣发链路：`scripts/lib/releaseHighlightAudit.mjs` → `scripts/prepare-release-showcase.mjs` → `scripts/check-release-notes.ts`）。

### 0. 一句话根因

此前发版亮点靠人工挑 PR 撰写，没有对 Git 提交区间和 `BUILTIN_VENDOR_SEEDS` / `priceSnapshot.json` 做自动化 diff，同时初版静态解析依赖正则导致跨文件常量导入（`comfyui-local`、`antigravity-cli`）被静默跳过。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `v0.25.1` 漏写秘塔 AI | 发版说明与初版微信物料未对比 `v0.25.0..v0.25.1` 供应商种子差异 | 缺少自动化全量提交与供应商普查门岗 |
| `REV-RELEASE-HIGHLIGHTS-01` P0 #1 | `check-release-notes.ts` 对已打标历史版本也对比 `HEAD` | 未区分「待发布分支」与「不可变已发布 tag」 |
| `REV-RELEASE-HIGHLIGHTS-01` P0 #2 / P1 #3 | 正则扫描无法解析跨文件常量与注释内特殊字符 | 自写脆弱正则代替 TypeScript 官方 AST |

### 2. 为什么这一类会一直出现

`scripts/` 目录下工具持续演进，若用正则替代现成编译器 AST 或在缺数据时静默跳过，就会制造假绿。

#### 三条体验铁律

不适用：本改动属发版亮点普查工具与发版文档流程。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| `v0.25.3` 新增供应商时会误伤已发布的 `v0.25.2.showcase.json` | 在 `check-release-notes.ts` 固定已打标版本对比 `tag` |
| 新增使用跨文件 `VENDOR_KEY` 常量的供应商会被静默漏报 | `node --test scripts/prepare-release-showcase.node-test.mjs` 断言 `v0.25.1` 解析满 `21/21` |

### 4. 靶子独立性检查

- 靶子直接取自仓内真实 `v0.25.0` / `v0.25.1` Git tag、`BUILTIN_VENDOR_SEEDS` 与 `priceSnapshot.json`。

### 5. 这一整块归谁（P0）

这一整块：发版亮点普查、新增内置供应商双语覆盖校验与宣发全流程
归谁：TypeScript 官方编译器 AST（`typescript` 包 `ts.createSourceFile`）与仓内唯一主人 `scripts/lib/releaseHighlightAudit.mjs`、`scripts/prepare-release-showcase.mjs`、`scripts/check-release-notes.ts`
我们哪里绕开了它：初版 `releaseHighlightAudit.mjs` 曾自写正则剥注释，绕开了已安装的 `typescript` AST；本次已全部切换为 AST 并对未解析项 fail-closed。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 继续堆正则修边界 | 每多一种 TS 写法就漏一次 | 会 | 高 | 否 |
| 换一种做法 | 接入已安装的 `typescript` 官方 AST，递归解析跨文件字符串常量，未解析即 fail-closed，历史 tag 锁定 `targetRef: tag` | ~120 行清晰代码 | 不会 | 极低 | 推荐 |
| 删掉 | 取消自动化供应商普查 | 下次发版继续凭记忆漏亮点 | 必现 | 高 | 否 |

### 7. 用户要权衡的核心

复用仓库已有 TypeScript AST 把发版普查做成零漏报硬门，避免再次遗漏新供应商与核心亮点。

## 特征测试清单（动结构前先锁住）

- `scripts/prepare-release-showcase.node-test.mjs`
