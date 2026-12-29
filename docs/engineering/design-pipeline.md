# 设计图流程：画 → 做 → 核

日期：2026-10-10 定；2026-12-29 收成「图就是软件」三步。适用：新界面、改布局与可见改动。样图谁批照规则 P5，样张合同变更须非作者在 PR 正文写「通过 + 提交号」（`PR Body` 把关）。

## 一、画（先写成组件，再拍图去批）

- **图就是软件**：要批的图从真组件样张页（`design-lab.html`）截；要新东西先写成生产组件、注册进样张页再拍。控件、图标、令牌与样张结构分别由 `check:controls`、`check:icon-semantics`、`check:tokens`、`check:design-lab` 把关。
- **出图依据进清单**（由 `check:board-parity` 逐条校验）：
  - `priorArt`（2026-12-27 起，R9）：一行指路 `designs/<页>/<日期-名字>@<提交号>`，对标原图住设计资料库。
  - `boundarySheet`（2026-11-13 起，R10 / R15）：会被数据撑开的地方列最大值和排法，覆盖 `max-count` / `long-text` 状态。
  - `components` / `appearsIn` / `appearsInExcluded`（2026-11-15 起，R12）：列出生产组件与全部直接引用处，同一组件每处各出一张图。
  - `functionCensus`（R6 / R13）：旧功能标明 `direct` / `menu` / `dropped` 去处；`menu` 写 `frequency` 与 `peerPlacement`，保留项写 `ifRemoved`。
  - `priorDecisions`（2026-11-15 起，R14）与 `brand`（2026-12-27 起，R18，位置只认 `src/design/brandPlaces.mts`）。

**④ 拿给用户之前，两道生人关**。生人是没看过任务书的会话或真人；画的人不能自己当。
- **盲评**：和三家以上同行的整屏同样大小混在一起、不写名字，请生人按好看、专业、想不想用排名，再说最丑那张丑在哪三处。我们排最后，就重画。
- **生人试走**：三个生人各带一件自己当天要做的事，从第一屏走到底，看一屏说一屏：以为这是干嘛的、会点哪、还想知道什么、还愿不愿意待下去。没走通就回去改。
- **怎么算过**：没排最后，三个人都走通，再由没画它的人批（生人关记录随整屏图和对标一起交）。

## 二、做（按清单和样张格落地）

- 拍板后落清单 `docs/design/boards/<日期>/<板名>.board.json`（预览与源图放同目录 `preview/`、`source/`）。
- **2026-12-31 起的板**：每个没删的元素（非 `dropped` 且非 `change=remove`）必须写 `labState: "<屏>/<格>"` 与 `component`，由 `check:board-parity` 用 `readLabStates` 核那一格真在。
- 生产组件与批准板写同一个 `data-board="<元素 id>"`，真窗断言调 `tests/ux/_boardAnchorAssert.mjs` 的 `assertBoardAnchor`。

## 三、核（合并前门岗 + 每天主干对照）

- **多出来的词拦得住**：PR 在 `src/i18n/locales/` 新增了中文 ≤ 6 字且键值皆新的界面短词，正文须写一行 `图：<哪张批过的图> → <哪几个词>`；纯修 bug 无图写 `图：没有，因为<原因>` 并由非作者在「通过」里点头（`scripts/check-pr-judgement.mjs` / `.github/workflows/pr-body.yml` 把关）。
- **板与合同门岗**：`check:board-parity` 校验清单全部规则与 PR 认领元素状态（`implemented` 或带用户原话的 `deferred` / `dropped`）；改了样张合同须非作者「通过 + 提交号」。
- **每天主干并排**：`.github/workflows/lab-daily.yml` 每天在 Linux 同机拍改前、改后两版并排对照，单格画不出来只点名那一格，没比成当天主干亮红。

## 清单格式

清单位于 `docs/design/boards/<日期>/<板名>.board.json`：

```json
{
  "board": "Main", "approvedOn": "2026-12-31", "stage": "explored",
  "priorArt": "designs/<页>/<日期-名字>@<提交号>",
  "brand": { "shows": "none", "why": "原因" },
  "boundarySheet": [{ "where": "哪里", "max": "最大值", "source": "出处", "layout": "怎么排", "board": "Main", "element": "id" }],
  "elements": [{
    "id": "group.header", "label": "分组框头", "anchor": "[data-board=\"group.header\"]",
    "component": "src/…/组件.tsx", "labState": "<屏>/<格>",
    "status": "implemented", "owner": "#123", "states": ["empty", "zh-en", "dark"]
  }],
  "functionCensus": [{ "function": "旧功能", "before": "原位置", "after": "group.header", "placement": "direct", "ifRemoved": "影响" }],
  "components": ["src/…/组件.tsx"],
  "appearsIn": [{ "place": "所在面或样张屏", "files": ["src/…/引用方.tsx"], "board": "Main", "element": "group.header" }],
  "appearsInExcluded": [{ "file": "不算一处的引用方", "reason": "原因" }],
  "priorDecisions": [{ "what": "定过什么", "source": "出处", "stillValid": "算数" }]
}
```
