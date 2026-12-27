# 设计卡：新装的人第一次出视频，花钱确认卡上两档清晰度都写价

2026-12-27。样子见同目录 `CheapFirst.board.json`；动手前的依据见 `docs/engineering/direction-checks/2026-12-27-cheap-first.md`。

类别：[花钱] [长跑] [新界面] [新增功能]

### 功能分类

- [x] 新增功能
- [x] 花钱
- [x] 新界面

| 格 | 结论 | 证据 |
|---|---|---|
| ★0 先查别人 | 难在哪：付钱那一刻给两档，让人一眼看出现在是哪档、换过去多少钱，又不觉得被推着加钱。这件事不分行业，所以看的是卖东西的付款页。① 电子产品官网选容量那一步（真图指纹 6dd9c2d5f27c3bfd）· 每档右边写买下来多少，选中的描一圈边，点哪档别的都不跳 · 确认了两格都写价、选中描边。② 印名片的网店（真图指纹 bf5f87f28f3d644b）· 两选一左右并着，差别一句话说完，下面的价当场变 · 改了我们：差别从参数名改成一句「更清楚」。③ 手机钱包提现（真图指纹 5f73bef18411bcd7）· 两档在付款键正上方，字在左、价在右 · 确认了两格放在按钮行上面。④ 外卖结账选快慢（真图指纹 ccc12068eedecbcf）· 平常那档先选好 · 确认了便宜那档先选好；没学它只写「加多少」，我们写整批的数。划掉的：开源结账演示（最对题，这台机器连不上）、一家买车的配置页（打不开）、一家打车的加价弹层（反面：下完单再催）、两家同类产品（没见到把两档和价摆在一起）。选中的那档存哪：开源电商 https://github.com/medusajs/nextjs-starter-medusa/tree/main/src/modules/checkout/components/shipping · 存在订单上、合计由订单重算 · 确认了两格不存状态，读写节点那一份。出口：真图指纹 5f73bef18411bcd7 · 两档都没选时提交键是灰的，随时能退回去 · 确认了「取消」随时能点，换了没点「生成」不记 | 设计资料库 `designs/assistant/2026-12-27-cheap-first`（板清单 `priorArt`） |
| ★1 用户怎么用 | 当我刚装上、让助手做三条片子，我想先知道一共多少钱、每条说什么，以便敢点第一次「生成」。步骤：说要做什么 → 看三行各说什么 → 看两格各多少、按钮上写着「生成 3 条 · 约 2.72 积分」 → 想清楚一点就点一下 → 点「生成」 → 同一处看着三条在出 → 点哪一行去哪一张。不做：卡上不加型号菜单、不加逐条按钮、不能改张数（用户 10-22 定的）；画布自己不挪；分镜表里没点名的行照旧用原来的默认。真实任务：`tests/ux/cheap-first-card.walk.mjs` 从空资料第一次启动开始走；真花钱那一次由协调跑。怎么看出变好：第一次出视频的人不用离开这张卡就能换清晰度，并且当场看见两边的价 | `tests/ux/cheap-first-card.walk.mjs` |
| ★1b 连带界面 | 权限菜单第二档写此刻会按哪一档出、一条多少；设置里「自动」那一行印的型号和真跑的是同一个；编辑系统提示词的入口从权限菜单搬到 设置 → Agent 与协作；画布生成框多一行对白；发完那一句回执；字幕缺省用对白原话；余额不够时按钮左边写还差多少 | `src/i18n/locales/agentPanelV4.ts`（中英各一份） |
| ★1c 老用户 | 项目：打开和存回去逐字节不变，没有新标记就没有新行为。模型和默认：以前装过的（装了还没用过的也算）不变，在设置里定过的不变。卡：只在主按钮上多写一共约多少（估不出写「价未知」）。对话里那几条：和新装的人同一种行，全摊开、放不下排两列，写对白（没有就写画面，只出图写名字），原来一行大图带参数和「还有 N 个镜头」删掉——他 12-26 要的就是「镜头给它全部展开」。币种：不动，没挑过的一直是积分。用惯的「编辑系统提示词」换了地方，编辑器是同一个。退回上一版：照常打开，多出来的那一格设置旧版不读 | `electron/settings/generationModelDefaults.oldUser.test.ts`、`src/workbench/generationCanvas/store/canvasSnapshotNormalizer.oldUserProgress.test.ts`；走查老用户那一段 |
| ★2 谁说了算 | 没点名时用哪一档：只有 `electron/shared/generationAutoPolicy.ts` 会答，主进程、画布、设置页都问它。记住的那一档：`electron/shared/contracts/generationModelDefaultsContract.ts` 的一格。选中哪一格：从节点参数读，点一下写的也是节点参数，卡不存。价：`sumPricesByUnit` 求和、`sendCostFormat.ts` 的 `priceTotalsSaid` 写那一句，两格、主按钮、菜单、回执都是它；按哪种单位写只有 `nomi.sendCostUnit` 一格。每一条说什么：`electron/shared/storyboard/shotDialogue.ts` | `docs/engineering/direction-checks/2026-12-27-cheap-first.md` 第 5 节 |
| ★3 源头无错与单源演进 | 换一种做法：报价、点头、发出三步都现读节点，写的、批的、扣的没有第二份可以对不上。新人那条「推荐梯队第一名」的默认、切「直接生成」的二次确认、常驻提醒条同一份改动里删掉 | `electron/parity/newcomerSpendCard.parity.test.ts` |
| ★4 全状态 | 三条、一条、四十条；有一条超过 15 秒；混着点过型号的；助手没填对白；换档那一下新价没回来；某一条估不出（写「价未知」）；余额够、不够、读不到；提交中、排队中、生成中、好了、没出成；整批没交全（退回原来那一句）；最窄英文；深色；单位三种（一开始就是积分，用户 12-27 定） | `src/workbench/ai/v4/spendCardMoney.test.ts`、`src/workbench/ai/pointer/ShotLineRows.test.tsx`；走查截图 |
| 5 中途表 | 换了一档又取消：不记。换了一档关掉软件：没点「生成」就没记，下次还是原来那档。点了「生成」发到一半关掉：已经交出去的照常出，没交的留在确认卡上，照原来的规矩。卡开着去节点上改了清晰度：两格跟着变，几条不一样就两格都不选中。切「直接生成」时卡还开着：记住卡上此刻那一格，这一批照旧等他点 | 同一份 parity 测试里的八条点击顺序 |
| 6 外部数据与失败 | 价目来自已有的价目表和供应商价目，带参考图时供应商收得更贵，写真的那个数；拿不准的写成下限。余额读供应商已有的接口，读不到就不写那一行，不挡「生成」。估不出照实写「价未知」，不给偏低的数 | `src/workbench/ai/v4/spendCardMoney.test.ts` |
| ★7 性能 | 新操作：点一格（最坏 40 条，写 40 个节点再重问一次价）、几行的悬停和点击、打开权限菜单（问一条的价）。预算：点下去到两格选中 100ms 以内，悬停照旧 100ms；放着不动不算；在出时只有那几行的进度字变，画布不重画。面板变高变窄时量一次高度，不轮询 | 场景 `spend-rows-hover-40`、`spend-card-node-edit-refresh` |
| 8 真实条件 | 从空资料真启动、真 IPC、真落盘；供应商是本机假的。真花钱那一次、Windows：未验证 | PR 正文 |
| ★9 验收与回滚 | 回滚：revert 这个 PR；设置里多的那一格和节点上的对白旧版不读，不用清。「什么都不做」（新装的人还是推荐梯队第一名）和「全部拦下」（点了没发出去）两种版本，目标测试都是红的 | `electron/parity/newcomerSpendCard.parity.test.ts` |

## 动手前写好的反例

| 反例 | 钉在哪 |
|---|---|
| 卡上写的是一档，封进请求的是另一档 | `electron/parity/newcomerSpendCard.parity.test.ts` |
| 换了一档又取消，下次却停在换过的那档 | 同上 |
| 老用户多出两格，或默认换了型号 | `electron/catalog/freshInstallVideoTier.test.ts`；走查老用户那一段 |
| 新价没回来时，格里写着旧档的数 | `src/workbench/ai/v4/spendCardMoney.test.ts` |
| 有一条估不出，合计却写了个偏低的数 | 同上 |
| 他写的那句对白，换成不声明声音的模型就没发出去 | `src/workbench/generationCanvas/agent/storyboardDialogue.test.ts` |
| 整批没交全，却写「都发出去了」 | `src/workbench/ai/pointer/ShotLineRows.test.tsx` |
