# 方向检查：升级 Markdown 库，回复显示坏了没人看见（类根因复盘）

触发：`src/workbench/ai/v4/` 14 天内第 21 个 fix（模板触发条件 1）。这一刀改的是 `src/workbench/common/NomiMarkdown.tsx`，`ai/v4` 里只跟着换了一个参数。

**这一处的全图在哪**：表外（`docs/engineering/seams.json` 没有「第三方排版库和我们的皮肤怎么对上」这一处）。全图：模型写的字 → `NomiMarkdown` → Streamdown（补收尾 → 切块 → 排版 → 代码块外壳）→ 我们的一层皮肤 → 屏幕。

## 0. 一句话根因

我们的皮肤和「写完没有」都是照着库的旧样子写的，库升级时没有一条在 PR 上跑的检查去量最后显示成什么样，所以升级绿着合入，坏的是用户看到的字和按钮。

## 1. 归类表：问题 → 直接原因 → 类

| 提交 / 问题 | 直接原因 | 类 |
|---|---|---|
| `84261d2fc9` 把 Streamdown 从 2.6.0 升到 2.8.3，代码块复制键从离角 5 像素变成右 13、上 9 | 库把装按钮的盒子从「跟着滚动」换成绝对定位、右上各 8 像素；我们给旧盒子写的外边距叠了上去 | 皮肤依赖库的内部结构，升级时没人量 |
| 同一次升级后，中文加粗里带引号或括号时，句末多出 `**`，写完也不消失 | 库给没写完的字补收尾符号那一步（remend 1.5 起）改按英文规则认星号，和官方中文插件的规则对不上；我们对写完的话也一直开着这一步 | 写完的话仍走「没写完」的处理 |
| `d26d508d16` 代码块多一层框、提示词用了等宽字 | 库自带的卡片样式没有盖干净 | 同第一行 |

同目录近 14 天的其他 fix 是等待行、错误条、花钱卡、面板拖动，和排版库无关，不归这一类。

## 2. 为什么这一类会一直出现

- 量复制键位置的只有一条走查，夜跑才跑，PR 上看不到。那条走查当时又先坏在截图上，把真红盖住了。
- 有一条单测就叫「中文邻接强调和删除线不露标记」，但它只查加粗在不在，没查字有没有多。名字说的和量的不是一件事。
- 界面里只有一个「正在写」的开关，没有「写完了」。所以补收尾这一步没法按「写完没有」来关，只能一直开着。

体验铁律 ⑩ ⑪ ⑫：不适用。这里不涉及意图参数、模型档案入口或点击预期，是显示和原文不一致。

## 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 库再改一次代码块外壳，复制键又会偏，夜跑才知道 | `npx vitest run tests/ux/markdown-code-block-skin.test.mjs`：升级 PR 自己就红 |
| 补收尾的规则再变，写完的中文又会多字或少字 | `npx vitest run src/workbench/common/NomiMarkdown.test.tsx`：18 种中文写法，写完必须一字不差 |
| 上游修好后，钉住的旧版本没人记得放开 | `docs/engineering/concept-owners/delivery.dependency-overrides.json` 写明删除条件；放开后同一组 18 种写法守着 |

复查日 2027-01-24：看 vercel/streamdown#872 有没有发版，发了就删掉锁定。

## 4. 靶子独立性检查

- 复制键的定稿位置取自获批样张（右上各 4 像素，加 1 像素框线），不是从现在的实现抄来的。
- 「写完必须一字不差」拿的是原文去掉标记后的字，和库的实现无关。
- 旧案能拦：放回旧皮肤，位置那条红；放回升级后的补收尾，15 条红。正例不误伤：正文里真的 `2**3`、没写完的 `[待定` 原样保留，写到一半的加粗照样补收尾。

## 5. 这一整块归谁（P0）

这一整块：把模型写的 Markdown 排成界面上的字，包括边写边显示和代码块外壳
归谁：Streamdown 2.8.3，代码块外壳 https://github.com/vercel/streamdown/blob/streamdown%402.8.3/packages/streamdown/lib/code-block/index.tsx#L82-L98 ，补收尾开关是它自己的 `parseIncompleteMarkdown`；我们的唯一宿主是 src/workbench/common/NomiMarkdown.tsx:184
我们哪里绕开了它：src/workbench/common/NomiMarkdown.tsx:207（修前写死 `parseIncompleteMarkdown={true}`，写完的话也去补收尾）；src/workbench/common/NomiMarkdown.tsx:211（修前给它的按钮盒子另加外边距和高度，而不是改它自己的 `top` / `right`）

**成熟实现对照**

- assistant-ui 同样用 Streamdown，回复写完就关掉补收尾：https://github.com/assistant-ui/assistant-ui/blob/0a8963776303d310b7af01ccfbfca4c60330b0b4/packages/react-streamdown/src/primitives/StreamdownText.tsx#L331-L336 。这次照这个做法。
- Vercel 自家的 AI Elements 不改代码块外壳，直接用库的样子：https://github.com/vercel/ai-elements/blob/3f8282d135ca36a51120a3400c9ff5e12bc1dc51/packages/elements/src/message.tsx#L326-L337 。我们的定稿只要一层框、不要语言标题行，所以还留一层皮肤，但只改它给出的定位值。

## 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 把外边距再改几个数字，星号在显示前自己删掉 | 几行 | 会。下次升级又偏；自己删星号会误删正文里真的星号 | 高 | 否 |
| 换一种做法 | 皮肤只改库自己的 `top` / `right`；写完的话关掉补收尾，用库现成的开关；补收尾那个包钉回 1.4.0，等上游发版；PR 上量真实显示 | 多一条锁定，要记得删 | 写完的话不会再坏，那一步已经不经过它；外壳再变，升级 PR 自己红 | 低。写的过程中有四种少见写法会多闪几步，和已发布版本一样；其中加粗里套链接约 26 步，新版只要 2 步 | **是** |
| 删掉 | 去掉皮肤，直接用库自带的卡片 | 代码最少 | 不会 | 用户看得到的回退：两层框、多一行语言名，和定稿不符 | 否 |

## 7. 用户要权衡的核心

多留一条要记得删的版本锁定，换写的过程中不闪星号；写完的话不靠这条锁定也是对的。

## 特征测试清单（动结构前先锁住）

- `tests/ux/markdown-code-block-skin.test.mjs`：复制键大小、位置、一层框、没有语言标题行。
- `src/workbench/common/NomiMarkdown.test.tsx`：18 种中文写法；没写完才补收尾；被停下时有收尾、没有光标。
- `src/workbench/ai/v4/agentPanelV4MarkdownKernel.test.ts`：原来那条「不露标记」补上看得到的全文。
- `tests/ux/agent-code-block.walk.mjs`：真窗口，夜跑。
