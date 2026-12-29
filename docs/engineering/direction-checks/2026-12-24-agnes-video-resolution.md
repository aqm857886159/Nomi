# 方向检查：Agnes Video 2.5 的分辨率、比例与报价

**全图**：表外。档案 → 画布及分镜的共享参数控件 → 发送前的档案参数归一化 → 请求模板与 guard → 最终报文 → 官方价目快照。延续 [首尾帧报价复盘](2026-12-20-first-frame-price-keys.md) 与 [价格归属复盘](2026-12-15-price-single-owner.md)。

### 0. 一句话根因

模型档案与 wire guard 分别维护分辨率清单，官方能力变化后两份声明没有共同主人，且该型号的官方报价没有进入最终报文报价路径。

### 1. 归类表

| 现象 | 直接原因 | 类 |
|---|---|---|
| 960P 仍可选、1080P 和 1K 不可选 | 旧枚举同时存在于档案与 guard | 参数域重复 |
| 1K 固定方形 | 无联动约束 | 参数组合未声明 |
| 存量 960P 显示与发送可能不同 | 渲染直接用 meta，发送已有默认归一化 | 显示与发出不一致 |
| 发送键没有 Agnes 2.5 的档位价 | 缺快照与线上 seconds/size 的报价投影 | 官方价目未接入 |

### 2. 为什么会复发

铁律 ⑪ 要求同档案的能力在各入口一致，铁律 ⑫ 要求所见规格等于发送规格。旧声明分别由手写清单控制。报价普查只覆盖已有快照供应商，故缺整家时无法捕捉本型号。单独修其中一扇门会继续留下重复声明。

### 3. 预测与量具

| 预测（2027-01-07 复查） | 量具 |
|---|---|
| 只改档案会让 1080P / 1K 仍在 wire guard 被拒 | electron/catalog/agnes.test.ts：每档均可生成 offline wire，960P 与越界值非合法能力 |
| 旧节点显示错误档或者升级到高价 | composerHeadlineSummary.test.ts、ParameterControlBody.autoTier.test.tsx、priceSnapshotCoverage.test.ts：旧值应显示 960P → 720P、选中 720P，最终请求与 8 秒报价为 720P / USD 0.20 |
| 报价表新增一档而渲染仍默认档 | priceSnapshotCoverage.test.ts：真实映射逐档约价，引用视频未知时只给粗估，Flash 仍未纳入快照 |

目标是上述断言全绿且档案与 guard 不再分别存 size 枚举；任一失守重开。

### 4. 靶子独立性

官方 [Agnes Video 2.5](https://agnes-ai.com/zh-Hans/docs/agnes-video-25) 的视频尺寸与画幅、计费规则段，核对日 2026-12-24，确定四档、1K 固定方形、2K 宽高各为 720P 两倍及按秒单价。修改生产逻辑前已有 12 条目标测试失败、99 条通过。保留合法档位、Flash 单档、非法显式报文拒绝三个反面对照，不能靠全拒或全回默认通过目标。

### 5. 这一整块归谁（P0）

这一整块：厂商给定的生成参数域、交易前显示与最终请求报价。
归谁：electron/shared/videoCapabilities/agnesVideo25.ts:5（共同档位控制）、electron/shared/videoCapabilities/crossFieldConstraints.ts:35（约束）、electron/shared/videoCapabilities/resolveModelParams.ts:31（存量下拉归一化）、electron/ai/onboarding/vendorPriceRequest.ts:341（最终报文读价）与 electron/catalog/priceSnapshot.json（公开价）。
我们哪里绕开了它：原 wire guard 重写了档位白名单，composer 直接印存值，Agnes 2.5 未接入上述快照及最终报文投影。

自写登记 `send-cost-public-estimate` 保留，因为通用金额运算库不拥有供应商线上参数、输入媒体计费与按供应商限定单位的报价语义。已有 [Dinero.js add](https://www.dinerojs.com/docs/api/mutations/add) 可在金额已知时相加，无法取代此处的最终报文解析。OpenAI Videos 兼容协议采用 seconds/size；Agnes 官方文档规定其特有分辨率域。继续复用 Nomi 已有参数控件与约束渲染（ParameterPanelGroup / constrainParameterControls），无须新增 UI 组件或计费引擎。待所有接入供应商声明可机器读取的参数计费语义且能按同一请求形状返回可靠报价时复查该登记；本次复查日见 §3。

### 6. 三条路

| 路径 | 代价 | 结论 |
|---|---|---|
| 分别同步两份枚举、局部改 UI | 继续人工对账 | 拒绝 |
| 共享档案控制、现有归一化、最终报文报价 | 移除第二清单，按已核价目启用该型号；未纳入快照的其他 Agnes 型号保持原行为 | 采用 |
| 删除该型号或屏蔽新增档 | 创作者失去官方能力 | 拒绝 |

### 7. 用户权衡

旧工程仍能按低档生成并看到回退，新增能力可选且按真实档位估价；本次只做离线报文与价格验证，实际付费生成和结算未验证。
