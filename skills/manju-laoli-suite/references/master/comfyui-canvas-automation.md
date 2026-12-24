# 闭源模型与 Canvas 工作流自动化对接引擎 (Cloud Models & Canvas Workflow Engine)

本引擎专门面向 Seedance 2.6 / 2.5 / 2.0 等闭源云端视频模型及 Canvas 协作画布，提供提示词解耦注入、资产图映射与批量任务调度规范，实现“AI 自动完成参数装配，导演仅在关键节点审核确认”。

---

## 一、 闭源云端模型三层对接架构

```text
[分镜动力学与解耦提示词组]
       │
       ├──> 1. 资产图/4 View 资产板绑定 (@asset_name -> 平台参考图输入)
       ├──> 2. 提示词解耦投喂 (主体层 + 环境层 + 镜头动态层)
       └──> 3. 平台参数契约 (生成时长随模型契约: Seedance 2.0 ≤15s, 运镜强度, 提示词相关性, 风格预设)
       │
       ▼
[Seedance 2.0 / Canvas 画布 API]
```

---

## 二、 Canvas / 云端任务参数契约（声明式字段）

> 原仓此处为带占位密钥的 Python 请求示例；入仓版已剥离全部鉴权头与外部 HTTP 调用，仅保留载荷字段规范供分镜装配与参数校验参考（实际模型调用与密钥管理由 Nomi 宿主统一负责）。

| 字段 | 含义 | 默认/示例 |
| --- | --- | --- |
| `model` | 目标视频模型标识 | 以 Nomi 中所选模型为准（示例：`seedance-2.0`） |
| `prompt` | 正向分镜提示词（主体 + 环境 + 运镜解耦） | 来自 `positive_prompt` |
| `negative_prompt` | 负向约束词 | `blurry, low quality, distorted anatomy, text artifacts` |
| `duration` | 目标时长（秒） | 以所选模型契约为准（示例：`15`） |
| `aspect_ratio` | 画幅比例 | 以用户指定为准（详见 `aspect-ratio-adaptation.md`） |
| `ref_images` | 绑定的角色/场景参考图清单 | `[]` |
| `camera_motion` | 主运镜方式 | `dynamic_follow` |
| `motion_intensity` | 运动强度 | `high` |

---

## 三、 平台生成批次与资产前置预估规范

每组输出提示词与分镜时，系统将自动汇总闭源平台任务资产清单：
- **视频生成任务组数**：如标准 3 分钟剧本输出 14 组视频单元（每组 12s~15s）；
- **前置参考图需求**：角色资产 4 View 板（CHR-）+ 场景氛围参考图（SCN-）；
- **任务轮次预估**：按闭源平台标准生成批次统计，辅助团队高效规划生成批次与点数预算。
