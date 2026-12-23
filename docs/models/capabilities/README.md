# 模型能力表

一个模型一张表：供应商文档页里写到的每一种方式、每一类输入、每个参数和它的档位，一行一条，带文档原文。每行只有四种去处：

- **露出**：档案里声明，界面上有控件（默认就是这一种）。
- **替创作者定**：我们固定传一个值、或固定不发，不给选；写清固定成什么、为什么不给选，并带 `source:`（`产品已定·出处` 或 `出处未找到`）。
- **不露出**：原因只能是五类之一，写在 `reason:` 里：`管道`（回调、鉴权、模型名这类接口管道）、`同一件事`（和另一个已露出的参数是同一件事）、`文档废弃`（文档自己标了废弃 / 不建议）、`模型无效`（文档写明这个模型不支持、实测无效，或明写只有一个合法值）、`现在做不到`（要另一种计费、额外资质或另一个渠道；必须带 `condition:` 写清什么条件下能露出，表里单独成组）。「用不上」「先不做」「价值低」不算原因。
- **待定**：要新的控件、结果形状或任务流程才能露出；`pending:` 写清缺什么。
- **待用户判**：只剩「价值低 / 别人也不用」这类理由、没有结构性原因的行；`why:` 写理由，由协调带给用户，不自己决定。

最后一列用反引号里的记号写「落到档案哪里」，合同测试 `electron/shared/modelArchetypes/capabilityTables.contract.test.ts` 双向读：

- 表里标「露出 / 替创作者定」的记号，档案里必须真有；
- 档案里的每个方式、参数、输入槽、固定参数、`requiresAnyOf`、`slotEmpty` 约束，表里必须有一行认领；
- 标「不露出」的 `absent:` 记号，档案里必须真没有。
- 官方夹具 `tests/fixtures/vendor-official/apimart/<模型>.json` 的 `requestFields`（接模型时从文档抄的请求字段：名字 + 原文 + 出处 + 抓取日），每个字段表里都要有一行认领：落点记号里出现这个字段名，或「项」里写出它（如 `model`）。

记号：

| 记号 | 含义 |
| - | - |
| `mode:t2v` | 有这个方式 |
| `prompt:t2v=required` | 该方式提示词必填 / `optional` 可选 |
| `param:t2v+i2v/duration=3..20@5` | 这些方式（`*` = 全部）有这个参数；`a..b` 数值范围，`a,b,c` 选项，`bool` 开关；`@x` 默认值；不写等号只核存在 |
| `slot:ref/image_ref:10:image_urls` | 输入槽：方式 / 种类:上限[:字段名] |
| `fixed:edit/size=adaptive` | 方式钉死的固定参数 |
| `combine:first=image_with_roles` | 方式把槽合并进这个角色数组 |
| `total:ref=15` | 方式的参考总数上限 |
| `constrain:edit/output_format:background=transparent=>png` | 选了某值时另一个参数只剩这些选项 |
| `requires:ref/audio_ref=image_ref\|video_ref` | 这个输入槽不能单独用，至少还要其中一个槽（档案 `requiresAnyOf`；表格里的 `\|` 要转义） |
| `when:ref/audio_setting=origin:slotEmpty:video_ref` | 这个槽没放东西时这些值不能选（档案 `optionConstraints` 的 `when: { slotEmpty }`；多个值用逗号） |
| `sample:ttl=72` / `sample:draft=480p` / `sample:final=1080p` | 档案的样片规格（`sampleMode`）：有效期小时、样片清晰度、成片可选清晰度（多档用逗号）；档案声明了就必须有一行「露出」认领 |
| `auto:t2v+i2v/duration=-1` | 这些方式的这个数字参数有「自动」档（档案 `autoValue`），选中发这个值；文档原文写了「交给模型自选」的值才记 |
| `absent:key` / `absent:mode/key` | 档案里（这个方式里）没有这个参数 / 输入字段 |
| `reason:管道` | 不露出的原因（五类之一） |
| `condition:…` | 「现在做不到」什么条件下能露出 |
| `source:…` | 「替创作者定」的出处 |
| `why:…` | 「待用户判」的理由 |
| `pending:…` | 待定的原因 |

表头两行 `- archetype:` 与 `- vendor:` 决定读哪个档案、按哪家供应商分层。
