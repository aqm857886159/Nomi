# 文档从这里找

要改代码，先看 [`ARCHITECTURE-NOW.md`](ARCHITECTURE-NOW.md)：剪辑、助手、画布、花钱、存盘、模型六块，每块写了归谁、从哪进、别碰什么、怎么验。看完就能动手，下面的用到再点。

| 我要找 | 去这里 |
|---|---|
| 怎么跑起来、哪条命令查什么 | [`engineering/commands.md`](engineering/commands.md) |
| 某条规则的细节 | [`engineering/rules.md`](engineering/rules.md)，更细的在 [`engineering-rules.md`](engineering-rules.md) |
| 这个坑有没有人踩过 | [`lessons/INDEX.md`](lessons/INDEX.md)，拿现象或文件名搜，不用通读 |
| 同一样东西的几个叫法 | [`GLOSSARY.md`](GLOSSARY.md) |
| 画界面从哪开始、怎么算过 | [`engineering/design-pipeline.md`](engineering/design-pipeline.md) |
| 颜色、字号、组件、文案怎么用 | [`design/nomi-design-system.md`](design/nomi-design-system.md) |
| 点过头的样张 | [`../designs/`](../designs/)，按页面分；2026-10-08 那四份见 [`design/2026-10-08-approved-designs.md`](design/2026-10-08-approved-designs.md) |
| 走一遍软件、写走查 | [`engineering/acceptance-walkthrough-doctrine.md`](engineering/acceptance-walkthrough-doctrine.md) |
| 推分支、审查、合并、状态怎么说 | [`engineering/delivery-and-review.md`](engineering/delivery-and-review.md) |
| 派助手、接力、收货 | [`engineering/agent-orchestration-playbook.md`](engineering/agent-orchestration-playbook.md) |
| 接一个新模型、供应商官方文档地址 | [`integrations/provider-api-docs.md`](integrations/provider-api-docs.md) |
| 外部助手怎么连 Nomi、怎么写技能包 | [`integrate-with-your-agent.md`](integrate-with-your-agent.md)、[`skill-pack-format.md`](skill-pack-format.md) |
| 发一个版本 | [`release-process.md`](release-process.md)，各版改了什么在 [`release-notes/`](release-notes/) |
| 给用户看的说明 | [`quickstart.md`](quickstart.md)、[`user-guide.md`](user-guide.md) |

待办、竞品和用户原话在维护者的私有仓，不在这里。谁正在改同一个文件，跑 `node scripts/open-work.mjs <路径>` 当场看。

`plan/`、`audit/`、`research/`、`evidence/`、`fixes/` 是当时的记录，说的是那一天的样子；和代码对不上时以代码为准。
