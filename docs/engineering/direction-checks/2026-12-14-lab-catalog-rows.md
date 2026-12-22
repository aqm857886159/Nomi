# 方向检查：设计实验室的目录抄本

触发：`src/devlab/designLab/retiredModels/` 近 14 天已有 2 个 fix，这一刀是第 3 个（`scripts/fix-churn.mjs`）。Seed Audio 1.5 进了 APIMart 音频目录，取景台抄本少一行，合同测试变红。

**这一处的全图在哪**：表外。浏览器里的设计实验室读抄本，不读 electron 目录。

## 0. 一句话根因

取景台不能加载 electron，所以目录行有一份浏览器抄本；抄本不是第二套目录，漏一行测试就红。

## 1. 归类表：问题 → 直接原因 → 类

| 提交 / 问题 | 直接原因 | 类 |
|---|---|---|
| 前两次 fix | 目录变了，抄本没跟着变 | 浏览器读不到真身 |
| 本刀少了 Seed Audio 1.5 | `APIMART_AUDIO_MODELS` 末尾多了这一行，抄本停在 Lyria | 同上 |

## 2. 为什么这一类会一直出现

抄本存在是因为设计实验室跑在浏览器里，import electron 目录会把主进程拉进来。真身和抄本之间没有生成步骤，只有 `apimartLabRows.test.ts` 逐行对比。对比已经会红，所以漏行合不进去。这一次把 Seed Audio 1.5 补进抄本，不另写一份目录。

## 3. 不改结构的话，接下来会冒出什么（预测，写死）

| 预测 | 怎么验证 |
|---|---|
| 再加一个 APIMart 音频模型却不改抄本，取景台测试红 | `pnpm exec vitest run src/devlab/designLab/retiredModels/apimartLabRows.test.ts` |
| 抄本多写一个目录里没有的模型，同一条测试红 | 同上 |
| 复查日 2026-12-28：这个目录若再出现第 3 个 fix，本页预测未挡住的要升档重开 | `node scripts/fix-churn.mjs src/devlab/designLab/retiredModels/apimartLabRows.ts` |

## 4. 靶子独立性检查

- 逐行对比在这次改抄本之前就存在，不是为了放行新写的。
- 没有「修对了反而掉分」的先例。修对的标准是抄本和 `APIMART_AUDIO_MODELS` 逐行相同。
- 靶子没有写错：浏览器侧本来就该看见目录里的每一个现役模型。

## 5. 这一整块归谁（P0）

这一整块：设计实验室里的 APIMart 目录行
归谁：浏览器抄本 `src/devlab/designLab/retiredModels/apimartLabRows.ts:39`，真身是 `electron/catalog/apimartAudios.ts`
我们哪里绕开了它：新模型先写进 electron 目录，抄本要等测试红了再补一行

## 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 抄本补上 Seed Audio 1.5，测试继续逐行对 | 一行 | 下一次加模型仍会先红再补 | 有人改了测试让抄本可以少 | 是 |
| 换一种做法 | 构建时从目录生成抄本 | 生成步骤和浏览器包 | 手抄会消失 | 要把生成物送进设计实验室的打包 | |
| 删掉 | 删掉取景台的音频行 | 实验室看不见现役音频模型 | 漂移没了，取景也没了 | 实验室少一块 | |

## 7. 用户要权衡的核心

设计实验室要看见和产品目录一样的模型。浏览器加载不了 electron，抄本还得留着，漏一行就让现有测试红。

## 特征测试清单

- `src/devlab/designLab/retiredModels/apimartLabRows.test.ts`：音频行和 `APIMART_AUDIO_MODELS` 逐行一致，包含 Seed Audio 1.5。
