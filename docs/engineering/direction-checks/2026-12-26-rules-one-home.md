# 方向检查：一条规矩只有一个家（2026-12-26）

**这一处的全图在哪**：表外。规则怎么从正本走到每个动手的人眼前，看 `scripts/gen-rules-view.mjs` 头注释（正本 → `rules.md`、`CLAUDE.md` 常驻段、`AGENTS.md`）。

### 0. 一句话根因

正本和生成的抄本是锁死的，但别的规矩文件随便谁都能把同一条再写一遍，没有任何一步认得出「这句是第二份」。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / 事 | 直接原因 | 类 |
|---|---|---|
| `d0942530b7`（12-24）改「怎么做调研」 | 正本之外手改了 7 份文字、2 份脚本、1 张名单，每份措辞不同，还是漏了几份 | 一条规矩有很多家 |
| 12-26 用户在同一件事上又纠正两次 | 动手的人读到的是没跟着改的那几份 | 同上 |
| 「一张图怎么算过」 | 出图流程 12-26 改了主干，`docs/design/page-design-process.md` 还写着拍板的必须是用组件搭的屏，`docs/design/nomi-design-flow-image2-gate.md`（9 月的旧流程）还标着「执行规范」 | 一条规矩有很多家 |
| 新做法（哪个行业做得最好都行）过不了检查 | `docs/design/peers.json` 加 R16 把第一参考锁在 11 家同行里，派工检查逼人写「同类产品：」 | 旧的那份还会拦人 |

### 2. 为什么这一类会一直出现

正本在 `rules.json`，字节上限管的是「多长」，`check:rule-aliases` 管的是「编号对不对、抄本是不是生成的」。没有一处管「正本以外又写了一遍」。所以每改一次规矩，靠人记得还有哪几处；上次漏的，这次还漏。实测现状：正本以外，和正本某条连着 10 个字以上一样的地方有 75 处、分在 38 份文件里（拿这次的检查去量 `2c447a572a` 那棵树），这还不算换了说法的。

三条体验铁律：不适用（内部规矩，不碰创作者界面）。

### 3. 什么会证明这次判断错了

| 出现什么就算判断错了 | 谁来发现 |
|---|---|
| 再改一次某条规矩，合入后又发现别处还有旧说法 | `scripts/check-rule-aliases.node-test.mjs` 里 `d0942530b7` 的回放；漏网的加进去 |
| 正常说话被判成第二份，写的人只好绕着说 | 同一份测试里的两处正常句子；一周内误伤 3 次就调低门槛或换做法 |
| 有人换了一整套新词，在别的文件里另写一套做法，检查没红 | 机器拦不住，靠评审（`d0942530b7` 那次的 28 行回放：每份文件都至少红一处，逐行算红 15 漏 13；认得出来主要靠「跨界」「标杆」两个词）。出现一次就把那套词登记进正本。「一张图怎么算过」那两份旧流程就是这种：用词全不一样，是人翻出来清掉的 |

### 4. 靶子独立性检查

- 用来验的旧提交是 12-24 别人写的，不是为这次造的。
- 两处正常句子从仓库文件里现读，不手抄。
- 「什么都不查」「全部拦下」各有一条用例，都必须红。

### 5. 这一整块归谁（P0）

这一整块：规矩写在哪、别处怎么提到它
归谁：我们唯一的主人 docs/engineering/rules.json:1，由 scripts/gen-rules-view.mjs:82 写成抄本；「一个词只许在一处定义、别处只能指过去」的做法取自 https://github.com/speced/bikeshed/blob/a60407fa5dbf1857b6d8ab89361583618b38b985/bikeshed/refs/manager.py#L418-L450
我们哪里绕开了它：调研这一条另写在 docs/engineering-rules.md:52、docs/engineering/design-card.md:19、docs/engineering/design-pipeline.md:25-33 与 93-117、docs/engineering/direction-check-template.md §5、docs/engineering/agent-orchestration-playbook.md:146-158、docs/engineering/codex/templates/fact-finding.md:10、docs/engineering/codex/templates/ui-mockup.md:6-12、docs/research/TEMPLATE.md:32、scripts/claude-hooks/self-check.sh:74-99、scripts/prior-art-lib.mjs:76、scripts/check-dispatch-brief.mjs:249、docs/design/peers.json:1（行号以 `2c447a572a` 为准）；别的规则也有同样的第二份

**难在哪**：同一句话被抄到很多份文件里，改了一份，别的还照旧说；怎么让第二份根本写不出来。

**选了谁、凭什么**：

- **网页标准的写作工具 Bikeshed**。一个词只能在一处定义，别处只能链接过去；重复定义直接是致命错误，文档出不来（上面那段源码）。W3C 的 CSS 工作组用它写规范（[他们公开的构建日志](https://drafts.csswg.org/bikeshed/cssom-1/)）。借来的做法：正本里加粗的词就归那条规则，别处出现又不是指路就红。
- **Python 官方文档（Sphinx）**。标签重复会报 `duplicate label %s, other instance in %s`，连「另一份在哪」一起说（[源码](https://github.com/sphinx-doc/sphinx/blob/456bf308c6fdf530a7f3e03098462470381bca93/sphinx/domains/std/__init__.py#L834-L840)）；Python 把警告当失败（[Doc/Makefile 第 17 行](https://github.com/python/cpython/blob/571fa87af0afe84df9719bc8ef54fa5a3a7dcd8c/Doc/Makefile#L17)）。借来的做法：红的时候必须说得出正本在哪。
- **Kubernetes**。别处确实需要的抄本全由正本生成，云端重新生成一遍，有一个字不同就红，并告诉你跑哪条命令（[verify-generated-docs.sh](https://github.com/kubernetes/kubernetes/blob/83ac48fc3a61a6e5a05246f1b1f73147d353c33c/hack/verify-generated-docs.sh#L28)）。借来的做法：指路里带的规则题目由正本同步。

**划掉的**：

- GitLab 手册：以「单一来源」出名，打开原文，它明写单一来源[不代表内容不能在多处重复](https://docs.gitlab.com/development/documentation/styleguide/)，也没有机器拦。
- 现成的查重工具（jscpd 一类）：能找出两处一样，说不出哪一份是正本，也认不出换了说法的第二份。
- S1000D（飞机维修手册标准）：只看到厂商介绍，没读到规范原文，不拿来当依据。
- 英国议会法律起草指引：要求改法律就改原文、不在别处另写一条修正，道理一样，但靠人把关，没有机器拦。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 把散在各处的调研规矩这次全改对 | 小 | 会。下次改别的规矩照样漏 | 就是 12-24 那次 | |
| 换一种做法 | 正本之外只许指路；照抄 10 个字以上、或用了某条规则加粗的词，当场红，报出正本在哪。细则另有一份文件的（出图流程），把它独有的词登记在正本那条的 `details` 里，同样只许那一份用 | 现存第二份一次清完；每条规则要挑一个自己独有的词 | 照抄和半抄出不来；换一整套新词另写一套还可能漏 | 挑了常用字会误伤，所以词要先在现行文件里查过没有正常用法 | 推荐 |
| 换一种做法（更严） | 规矩文件里只许三种内容：正本、生成段、指路 | 接模型的字段表、测试档位表这类执行细则全得塞进正本，常驻要读的字反而变多 | 不会 | 正本变成大杂烩，每个人开工都要多读 | |
| 删掉 | 删掉 R16 的 11 家名单、`peers.json`、R9 与 R11 的字段检查 | 2026-12-27 以前的板不再查先例这一栏 | 这几处的第二份没了；别的规则管不到 | 单做它不够，和推荐项一起做 | 一起做 |

### 7. 用户要权衡的核心

用户 12-26 已经拍板：参考看谁把这件事做得最好，不限同行；规矩散在十来处要从底层修。这份照做，没有新的要他定。

## 特征测试清单（动结构前先锁住）

`scripts/check-rule-aliases.node-test.mjs`、`scripts/check-board-parity.node-test.mjs`、`scripts/check-dispatch-brief.node-test.mjs`、`scripts/self-check-hook.node-test.mjs`、`scripts/prior-art-lib.node-test.mjs`。

## 补：合并验收打回以后（派工检查的只读放宽）

我们哪里绕开了它：`scripts/check-dispatch-brief.mjs` 判只读时只认「改」在前、路径在后（`改[^\n。]{0,20}(src|electron|scripts|tests)/`），「在某个路径里修改按钮」整个绕过去；派工词自带范围和停点时只按文件名认任务书，没按命名写的真任务书整份不查。

为什么自己的测试没抓到：反例只照放宽的那一头写（「只改 `路径`」一种语序、只有一份按命名写的任务书），用例和判据是同一个人顺着同一种写法想出来的，没有拿真派出去过的任务书整批回放。现在两种语序、分行、只说开 PR 各有反例，并回放了本机全部调研和实现任务书。
