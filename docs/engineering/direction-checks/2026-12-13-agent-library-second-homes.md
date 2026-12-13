# 方向检查：技能可见性 / 内容语言 / 旧地址去向——收了主人，副本没删（#1896 第 3 轮前）

**这一处的全图在哪**：表外。三个概念的主人：可见性 `electron/skills/`（`isCreatorVisibleSkill`）；内容语言 `detectContentLanguage`；旧地址去向 `marketing/_redirects` + `scripts/build-marketing-site.mjs`（孤儿页删除）。

### 0. 一句话根因

#1896 把「哪些技能对创作者可见」「一条内容是什么语言」「下线页面跳去哪」各收成一个主人，但测试、站点检查和检索结果的标签里各还有一份自己另算的副本（列目录、手抄映射、按检索轨假设语言），第 2 轮修主人、没删副本，于是 CI 和评审里一条条冒出来。

### 1. 归类表：bug → 直接原因 → 类

| bug（评审第 2 轮增量） | 直接原因 | 类 |
|---|---|---|
| E2E (3) 红：MCP 走查报缺 52 项（8 个广告配方 + 44 个 effect-*） | `tests/ux/mcp-skills-integration.e2e.mjs:32-38` 用「skills/ 下全部目录」当应列出集合 | 可见性的副本（测试里另算） |
| 英文查「light」返回纯中文片段并标成 en | `skillSearchTransportAdapters.ts:68-70` 只看标题就放行；`:195,244` 把 language 写成检索轨 | 语言的副本（按轨假设，不按内容量） |
| 中文查不到中文标题的英文正文条目（第 1 轮） | 硬按正文语言过滤 | 同上（硬过滤，两头都会错） |
| 301 校验放在技能包测试、手抄 17 条映射 | `electron/skills/builtinSkills.test.ts:225-287` | 去向的副本（另一个家 + 手抄） |
| Contracts 红：共享边界未登记 | 新增 `isSearchableOnLanguageTrack` 没进概念 write_api | 新主人没登记（门岗已拦住） |
| E2E (1) 红（real-user-journeys 8 过 1 失败） | 未查清 | 待定位 |

### 2. 为什么这一类会一直出现

任务书的「调用方表」只要求列生产代码的调用方；测试、站点脚本、结果标签里「自己再算一遍同一件事」的地方不在清单上，所以收主人时它们没被看见。语言这一块更进一步：「检索时按语言分轨」本身就要求有准入规则，准入规则不管怎么写，都会在混合语言条目上判错一头（第 1 轮漏收、第 2 轮误收）。

三条体验铁律：⑪「能选到」适用——Agent 在 MCP 与 `<available_skills>` 能看到什么、站点上能看到什么，必须由同一谓词算出；手抄清单即失败。⑩ ⑫ 不适用（不涉及草稿参数与点击目标）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 再加一类技能（比如新的效果分组）时，MCP 走查或站点页又和 `<available_skills>` 不一致 | `git grep -n "readdirSync.*skills\|skills/\*" tests/ scripts/` 找出另算集合的地方 |
| 改检索准入口径后，另一种混合条目（英文标题 + 中文摘要 + 英文正文）又判错一头 | 对 `skills/` 与提示词库全量统计「标题 / 摘要 / 正文」语言组合，逐组合跑一次检索 |
| 再下线一批技能时，手抄的 301 映射漏改，测试仍绿、线上 404 | 在 `_redirects` 删一行，看现有检查红不红（现在不会红） |

### 4. 靶子独立性检查

评审线独立于实现线；E2E 与 Contracts 是仓库已有门岗，不是本线写的。`skillSearchTransportAdapters.test.ts:56` 的 `every(item.language === "zh-CN")` 是本线写的靶子，且恒真（language 被写成检索轨）——靶子本身错，先修靶子：语言断言改为对片段实测。

### 5. 这一整块归谁（P0）

这一整块：创作者可见的技能 / 提示词集合，以及每一条内容的语言与下线后的去向。
归谁：我们唯一的主人——可见性 `electron/skills/` 的 `isCreatorVisibleSkill`（#1896 新增）；内容语言 `detectContentLanguage`（electron/capabilityCore/skillSearchTransportAdapters.ts:48，#1896 已在用）；下线去向 `marketing/_redirects`（Cloudflare Workers 静态资源 `_redirects` 规范，https://developers.cloudflare.com/workers/static-assets/redirects/ ；线上已验证 /handbook.html → 301 /quickstart）+ `scripts/build-marketing-site.mjs:63-86` 的孤儿页删除。
我们哪里绕开了它：`tests/ux/mcp-skills-integration.e2e.mjs:32-38,81`（列目录）；`electron/capabilityCore/skillSearchTransportAdapters.ts:68-70,195,244`（按轨准入与写死 language）；`electron/skills/builtinSkills.test.ts:225-287`（手抄 301 映射）。

### 6. 三条路对比表 + 推荐

| 路 | 做法 | 依赖结果的一方多付 / 少付 |
|---|---|---|
| 沿原方向修 | 逐条补：改准入口径、补测试清单、补映射 | 下一种混合条目、下一批下线仍会漏；每次多一轮评审 |
| 换做法（推荐） | ① 可见集合只由 `isCreatorVisibleSkill` 算，MCP 走查引用它；② 检索不再按语言过滤：全库按相关度排，同语言条目加权靠前，每条的 language 由 `detectContentLanguage(片段)` 实测；③ 301 校验搬进站点构建：删孤儿页时要求 `_redirects` 里有这条且目标页存在，从 `_redirects` 读，不手抄 | Agent 偶尔拿到另一语言的条目（它本来就会按用户语言改写）；少掉准入规则这一整类判错 |
| 删掉 | 删掉 search_library | 创作者让 Agent「找一条提示词」时 Agent 只能靠猜；用户 12-12 明确要 Agent 能调用库，不选 |

推荐「换做法」：没有准入规则就没有准入判错；语言是量出来的不是假设的；可见集合与 301 都只有一个家。

### 7. 落地与量具

- 第 3 轮任务书按上表三点 + 定位修好 E2E (1) + 新主人登记 concept-owners；同提交删 `builtinSkills.test.ts:225-287`、删 `isSearchableOnLanguageTrack`。
- 旧案：把 `tests/ux/mcp-skills-integration.e2e.mjs` 改回列目录必红；把 language 改回写死检索轨，「light」用例必红；删掉 _redirects 一条下线地址后，`ROOT_CAUSE_BASE_REF=<基线> node scripts/build-marketing-site.mjs --check` 红；生成模式在删页那一刻红。
- 正例：正常创作者技能四处可见；中文查「烛光」第一条仍是中文条目；`_redirects` 完整时站点构建绿。
- 复查日：#1896 合入后下一次技能上下线时，跑第 3 节三条预测的验证命令。
