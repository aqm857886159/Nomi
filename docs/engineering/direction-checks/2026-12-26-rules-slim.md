# 方向检查：每次开工塞给 AI 的规矩越写越长、还互相打架

**这一处的全图在哪**：表外。规矩的家就是 `docs/engineering/rule-homes.json` 登记的那些文件，正本是 `docs/engineering/rules.json`。

### 0. 一句话根因

同一条规矩由人手抄进五六份文件（正本、CLAUDE.md、规则详解、设计卡、钩子提示、技能），抄本之间没有机器核对，改一处漏五处；正本里又混着历史案例，于是只涨不落。

### 1. 归类表：bug → 直接原因 → 类

| 现象 | 直接原因 | 类 |
|---|---|---|
| CLAUDE.md 与正本的 P0、P1、COORD、AUTO、DECIDE 各说各话 | 两份都是手写 | 手抄副本 |
| 规则详解的 RW 一节比正本少四个触发 | 正本加了，详解没跟 | 手抄副本 |
| 设计卡抄了一份界面路径、一份四类路径、一份功能分类，三份都和代码对不上 | 抄的是代码和路由表 | 手抄副本 |
| i18n 一处写「零遗留」、一处写「存量只减不增」 | 门岗改了，说明没跟 | 手抄副本 |
| R13.1 标「建议档」，却有门岗在拦 | 档位手填，不和执行点核对 | 手填的状态 |
| 性能一格指向的脚本已删、命令表说 CLAUDE.md 里有「常用命令」一节 | 引用不核对（命令表不在扫描名单里） | 失效指路 |
| 正本 43 KB 里有 10 KB 是用户原话和旧事故 | 证据和规矩放在同一个字段 | 证据混进规矩 |

### 2. 为什么这一类会一直出现

已经有字节上限，也有「只住一处」这句话（规则的增、理、删，第 5 条），两样都拦不住抄写：上限只管总量，抄两遍照样能过；「只住一处」是文字，写的人看不见另外五处。CLAUDE.md → AGENTS.md 这一对从 2026-08-25 起改成生成以后，再没漂过，说明缺的是「生成」，不是再写一句提醒。

#### 三条体验铁律（类根因必须落到其中一条或明确不适用）

不适用：这次只动写给 AI 的规矩，不碰产品界面、参数和点击。

### 3. 什么会证明这次判断错了

| 出现什么就算判断错了（含不改结构会冒出的下一个） | 谁来发现：哪条回归用例或日巡条件 |
|---|---|
| 只删字、不改成生成的话，下一次改 AUTO 或 P5 时 CLAUDE.md 和正本又会不一样 | 改 `rules.json` 任一常驻条目不重新生成，`pnpm run check:rule-aliases` 必须红 |
| 证据留在正本里，半年内又会涨回上限 | `docs/engineering/rule-homes.json` 里 `rules.json` 的上限只许往下调；案例写进 `rule-evidence.md` 不占开工的字数 |

### 4. 靶子独立性检查

- 尺子是现成的：`check:rule-aliases` 的字节上限（2026-12-20 立，不是这条线写的）。先把上限调到目标值看它红，再删到它绿。
- 「没删过头」这一半要新写：拿 `docs/fixes/` 近三周的十个旧案重放，每个案子指到一条规矩和一个真实存在的执行点，规矩没了、档位降了、执行点没了都红。案子是别人写的，对应关系由我填，验收线应当抽查对应得对不对。
- 只量字节会鼓励乱删，只量旧案会鼓励不删，两把尺子一起才成立。

### 5. 这一整块归谁（P0）

这一整块：给 AI 的规矩怎么存、怎么送到它眼前。
归谁：存在 `docs/engineering/rules.json:1`（我们唯一的正本）；送达用 Claude Code 自带的 CLAUDE.md 和钩子（https://code.claude.com/docs/en/memory ，2026-12-26 查）
我们哪里绕开了它：`CLAUDE.md:13` 起的「核心原则」和正本各手写一份；`scripts/claude-hooks/self-check.sh:81` 起每块提示都把规矩正文再写一遍，而不是给规则号和指针；`docs/engineering/design-card.md` 抄了 `scripts/pr-judgement-lib.mjs:85` 和 `docs/engineering/test-routing.json` 的清单。

**成熟实现对照（必填）**

- **L1 送达机制**：Claude Code 官方文档说每个 CLAUDE.md 以 200 行以内为目标，两条指令矛盾时模型可能随便挑一条，只管一部分代码的内容放进带 `paths` 的规则文件；块级 HTML 注释不进上下文。零例外的事放钩子（https://code.claude.com/docs/en/best-practices ）。改了我们的决定：生成段用注释做起止标记；按路径加载（`.claude/rules/` 带 `paths`）这次不接：压短后常驻正文里没有只管一块代码的句子，按文件触发的提醒只剩接模型一条，已由 `scripts/claude-hooks/model-doc-check.sh` 在改文件那一刻给出，再写一份就是两个家；要接就用它替掉那个钩子，先真起会话验过加载再删，另开一单。
- **L2 同类取舍**：OpenAI 的 harness engineering（https://openai.com/index/harness-engineering/ ）把 AGENTS.md 当目录，约一百行，细节放 `docs/`，用检查和 CI 核文档有没有烂。Vercel 的实测（https://vercel.com/blog/agents-md-outperforms-skills-in-our-agent-evals ）：把 8 KB 的压缩索引放进 AGENTS.md 通过率 100%，靠模型自己想起来去读技能只有 53%，加了明确指示也只有 79%。改了我们的决定：钱、真实复现、停下问用户这类规矩仍留在常驻正文，只把细节换成指针；触发才查的规矩在 CLAUDE.md 留一行目录。
- **L3 开源代码**：Ruler（https://github.com/intellectronica/ruler ，MIT，约 3000 星，2026-12-09 仍在更新）做的就是「一份正本分发给各家 AI」，说明方向对。没有直接接：它把整份 Markdown 拼起来发出去，不认「常驻 / 触发才查」这种档位，也不核执行点存不存在；它自己标着 Beta。我们已有的 `scripts/gen-agents-md.mjs`、`scripts/gen-rules-view.mjs` 只差把常驻条目写进 CLAUDE.md 这一段，扩它比多一个依赖省。哪天换：要多支持第三家 AI 的规则文件时，先回来看它。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 各文件手工删字、对齐说法 | 最省事 | 会，下一次改规矩就从漏改的那份抄本出现 | 低 | |
| 换一种做法 | CLAUDE.md 的规则正文由 `rules.json` 的常驻条目生成（扩 `gen-rules-view.mjs`）；其他文件只留规则号加指针；旧案例搬到 `rule-evidence.md`；档位与执行点、引用由 `check:rule-aliases` 核 | 常驻条目要重写成一份短文；改一次规矩要跑一次生成 | CLAUDE.md、AGENTS.md、规则表三份之间不会了；设计卡、技能的正文仍是人写的，靠字节上限和引用检查 | 中：压短时可能丢意思，用逐句归因表和旧案重放兜 | 推荐 |
| 删掉 | 删掉 CLAUDE.md 的规则正文，只留一行「去读 rules.json」 | 常驻规矩变成要模型自己想起来去读，按 Vercel 的数会掉到一半左右 | 抄本没了，但规矩送不到眼前 | 高 | |

### 7. 用户要权衡的核心

开工读得短一点，换来细节要多翻一次文件；所以只有「没想起来就会花错钱、丢东西、停错地方」的句子留在开工那一页，其余给指针。

## 特征测试清单（动结构前先锁住）

- `scripts/check-rule-aliases.node-test.mjs`：字节上限、引用解析、视图一致。
- `scripts/gen-agents-md.node-test.mjs`：CLAUDE.md 与 AGENTS.md 逐字节一致。
- `scripts/self-check-hook.node-test.mjs`：哪句话触发哪块提示。改前另量了 21 句话各触发哪些块，改后逐句对照。
- `scripts/edit-time-reminder.node-test.mjs`：改规则时的提醒指向「规则的增、理、删」。
