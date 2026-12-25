# 方向检查：改写栏写作技能筛选与老用户兼容（#171）

**这一处的全图在哪**：表外（创作区选中改写条 ↔ 技能清单 schema 投影）。

### 0. 一句话根因

改写栏以前只按 `origin === 'user'` 判断能不能直接替换原文，既放不进适合的内置编剧技能，又没有给用户一个显式开关；改成一律要求 `rewrite-in-place: true` 时又误伤了没写这个字段的老用户自建技能。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `#171` 首版（`5ca208fc8c`） | `isWritingSkill` 把 `origin === 'user'` 一并改成必须显式 `rewrite-in-place: true` | 向后兼容漏判（默认值破坏老用户） |
| `#171` 复审修复（`70a9bce472`） | schema 用 `.strict()` 拦掉了未知的扩展字段 | 协议演进过严 |
| `#171` 测试文案门岗 | `AiRewriteBar.test.tsx:65` 直接硬编码 `编剧技能` / `Writing skills` | 测试抄字典字面量 |

### 2. 为什么这一类会一直出现

「老用户未声明字段」和「显式声明 false」在过滤函数里被折叠成同一个分支；同时内置技能和用户自建技能的默认准入策略不同（内置技能必须显式声明 `rewrite-in-place: true`，老用户自建缺省须保持可见）。

#### 三条体验铁律

| 铁律 | 适用情况 |
|---|---|
| ⑩ 说的=摆的 | 不适用（不涉及生成参数草稿） |
| ⑪ 能选到 | 适用：内置可就地改写技能通过 `SKILL.md` frontmatter 自动投递进改写栏，不硬编码名单；老用户未声明字段的自建技能保持可选 |
| ⑫ 点了=以为的 | 适用：菜单触发器与无障碍标签通过 i18n 字典取值（`AiRewriteBar.tsx`），各技能菜单项标题来自技能自身元数据（`skillDisplay.ts`）；测试不再抄写触发器字典字面量 |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 老用户升级后原有自建写作技能在改写栏消失 | `aiRewrite.test.ts` 与 `AiRewriteBar.test.tsx` 断言 `origin: 'user'` 且 `rewriteInPlace: undefined` 仍可见 |
| 测试在改文案后误报或漏报 | `node scripts/check-test-copy-literals.mjs` |

### 4. 靶子独立性检查

- 复审（`REV-WRITING-SKILLS-171-01/02`）由只读独立线完成；兼容要求直接来自协调单 `#82`。
- 无「修对掉分」先例。

### 5. 这一整块归谁（P0）

这一整块：创作区就地改写栏的写作技能准入规则与清单投影。
归谁：唯一主人：`src/workbench/creation/aiRewrite/rewritePrompt.ts:39`（`isWritingSkill`）与 `electron/skills/skillManifestSchema.ts:136`（`rewrite-in-place` 字段校验）。
我们哪里绕开了它：`src/workbench/creation/aiRewrite/rewritePrompt.ts:40` 之前用单一 `skill.rewriteInPlace !== true` 丢掉了 `origin === 'user' && rewriteInPlace === undefined` 的既有语义。

**成熟实现对照**　L1（向后兼容的可选布尔开关：仅显式 `false` 关闭既有用户配置，新增内置项默认关闭、显式开启；不把具体外部标准误写成「按来源区分缺省值」的来源）；L2（内部约定：根据协调单 `#82` 的明确要求，保护未声明字段的老用户自建技能）；L3（现有 `WorkbenchMenu` + 触发器 i18n 键 `creationAi.rewrite.writingSkills` + `skillDisplay.ts` 技能标题）。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `isWritingSkill` 区分内置（须 `=== true`）与用户自建（`undefined` 保留、`false` 退出），测试改为读取 `i18n.t` | 3 行代码 + 测试 | 不会（单一判断函数覆盖所有入口） | 低 | 推荐 |
| 换一种做法 | 迁移改写老用户本地 `SKILL.md` 文件自动补字段 | 触碰用户文件，风险高 | 仍需兼容未迁移文件 | 高 | 否 |
| 删掉 | 删掉 `rewrite-in-place` 开关回到按 `origin === 'user'` | 内置编剧技能无法进改写栏 | 回到需求缺口 | 中 | 否 |

### 7. 用户要权衡的核心

在「不让不适合的内置分析技能混进改写栏」和「不让老用户原有自建技能升级后消失」之间，按来源区分缺省值即可两头兼顾。

## 特征测试清单

- `src/workbench/creation/aiRewrite/aiRewrite.test.ts`（`isWritingSkill` 覆盖 `builtin`/`user` × `undefined`/`false`/`true`）
- `src/workbench/creation/aiRewrite/AiRewriteBar.test.tsx`（中英文菜单保留老用户自建技能、隐藏显式 `false`、读取 i18n 键）
- `electron/skills/skillIpc.test.ts`、`electron/skills/skillManifestSchema.test.ts`
