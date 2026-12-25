# 模型接入的域名与会话归属（#167）

**这一处的全图在哪**　[交接处表](seams.json)表外。域名表 → 官网注册链接、API 探测与凭据允许列表。外部助手交接单 → 会话快照 → 五步进度 → 原助手指引。读者见[根因合同](../fixes/2026-12-25-onboarding-167.root-cause.json)的 `doors`。本次由四个目录的 14 天修复次数触发。

### 0. 一句话根因

各入口自行认定接入事实，官网和 API 分别维护域名，卡片又把「任务仍有未解决的结果」当成「创作者只能看结果」。

### 1. 归类表

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| #167 备用域可能漏改 | 两份名单恰好同序 | 同一事实有两处可改 |
| #167 取消报红、无法再复制 | 取消沿用失败提示，终态停轮询后进度一直占用指引 | 展示和任务寿命混用 |
| #167 空引用误消退 | 两个空串也能匹配 | 缺失身份被当成证据 |
| REV-ONBOARDING-167-01 重试被旧取消结果替换 | 取消未撤销凭据请求，B 出队后卡片又选中 A | 用剩余待办推断当前会话 |
| 旧案 `9528a1daba` 手动停用后旧失败重现 | 用当前开关推断历史验证结果 | 任务结论取错证据 |

### 2. 为什么这一类会一直出现

实现时漏了两处边界。[原设计](../design/2026-09-11-ai-assisted-onboarding-entry.md)删掉了桥上不存在的重试动作，却把「Key 已保存」当成通用前提。旧测试查了桥的归属与链接邀请码，没查终态之后能否再复制、改一处域名两端是否都变。按铁律⑫验收，点「返回接入指引」应立即看到原助手可用的复制按钮，任务记录不变。⑩、⑪不涉及本次流程。

复审还发现，原测试每次替换唯一一条交接单，漏掉旧请求与重试共存的情况。真实抽屉会打开队首的凭据页，卸载首页。只在卡片里记住 B，返回首页时仍会丢掉它。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 复验步骤 |
|---|---|
| 调换备用域会让两端顺序分叉 | 替换共享表，对照注册链接、API 探测顺序和允许列表 |
| 已清理的任务会困住用户，空引用又会误藏原因 | 分别给已清理 ID 和两个空引用，检查失败原因及返回动作 |
| 全局隐藏进度会吞掉下一次接入 | 取消 → 返回 → 刷新同一交接单 → 换新会话，应先保留指引再显示新进度 |
| B 的凭据就绪时旧请求 A 重新接管页面 | 在凭据页取消 A，重开设置，重试 B。用磁盘队列回放 `[A] → [A, B] → [A]`，分别在凭据就绪前后返回首页，仍应显示 B 的运行进度 |

### 4. 靶子独立性检查

测试与实现同线。独立按 #167 核对基线 `5bc66f647a` 和中英文设计实验室截图，修前取消报红且无出口，修后取消中性、失败保留原因，两者均能回到 Codex 指引。全隐藏会丢真实失败和新进度。未见修对反而掉分的记录。截图用会话样例，未实连供应商。

### 5. 这一整块归谁（P0）

这一整块：供应商接入地址、外部助手会话结果和返回指引。

归谁：`electron/shared/vendorDomains.ts` 定域名与顺序。`IntegrationSessionService` 在取消或凭据就绪落盘后撤销对应的凭据请求。`useIntegrationHandoffs` 核对旧请求，只在收到新交接单时更新抽屉跟踪的外部会话。`AiAssistedOnboardingSection` 按该会话轮询，`adapterFailureIsObsolete` 判失败过时，`AiAssistedOnboardingCard` 只记本次展示。

我们哪里绕开了它：基线 `electron/vendor/vendorBaseFallback.ts:39` 与 `src/ui/onboarding/apimartConnectRoute.ts:14` 各抄一份，`AiAssistedOnboardingSection.tsx:137` 接受空 ID，`AssistedIntegrationProgress.tsx:68` 将取消和失败合并。

L1 用 [WHATWG URL](https://url.spec.whatwg.org/#dom-url-hostname) 换主机名并保留邀请参数。L2 参考 [TanStack Query 的观察者重置](https://github.com/TanStack/query/blob/main/packages/query-core/src/mutationObserver.ts#L164-L185)，只退出结果展示。L3 直接用 [React 19.3.1 的 key](https://react.dev/learn/preserving-and-resetting-state#resetting-a-form-with-a-key) 按会话隔离展示。可信域名和同连接下逐模型验证的证据由 Nomi 定义，通用库无法推断。

### 6. 三条路对比与推荐

| 选项 | 做什么 | 代价 | 复发处 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 同步改两表，单改取消色 | 每次双改 | 下次换域、任务清理 | 指引仍被占用 | 否 |
| 换一种做法 | 共享表派生地址，抽屉持有会话，卡片复用指引 | 首次看到凭据请求时核对会话 | 另起名单或绕过身份才会复发 | 已有旧请求需读会话判断 | 是 |
| 删掉 | 只删终态展示，老会话直接回指引 | 无需迁移 | 域名仍可分叉 | 丢失失败原因 | 否 |

### 7. 用户要权衡的核心

保留一次查看原因的机会，创作者可自行返回指引，重试仍由助手执行。

**特征测试清单**　`electron/vendor/vendorBaseFallback.test.ts` 及 `src/ui/onboarding/` 下的 `ApimartConnectPage.test.tsx`、`AiAssistedOnboardingSection.test.tsx`、`adapterTaskVisibility.test.ts`、`assistedProgressProjection.test.ts`、`assistedOnboardingOwnership.test.ts`。

用 `63053edc0d` 的上述六份测试回放父提交 `5bc66f647a`，只补测试导入所需的 `electron/shared/vendorDomains.ts`，实测 8 项失败、67 项通过。不补该模块时两套测试无法加载，另四套共 6 项失败、26 项通过。

复审修复后，上述六份测试 78 项通过。`electron/integrationCertification/` 下的 `integrationSession*.test.ts` 和 `comfyuiIntegrationSession.test.ts` 共 61 项通过。2027-01-01 复跑，域名顺序偏差、误消退、无法返回、取消后残留凭据请求、旧会话顶替重试均须为零，否则重开。

### 8. Round 3 · REV-ONBOARDING-167-02

创作者在同一抽屉取消 A、改接另一家 B 时，只能把新输入交给 B，保存后应直接看到 B 的实时进度。基线 `4bb3a0f233` 的隔离桌面上，B 继承了 A 的输入，返回又见 A。渲染回归还在 B 的发现请求头里读到了 A 的合成标记。上轮验收重开了抽屉，且会话查询总在下一次刷新前结束，漏了这两种时序。

类根因是把表单、返回栈和进度都绑在了交接列表的刷新周期上。沿用上文的 React 身份边界，分别按以下事实决定寿命。

- 表单归接入目标。抽屉按会话、已有连接或预设给向导设 key，切换即销毁旧输入。迟到的保存回调只能关闭自己的页。
- 凭据页归有效待办。新交接从首页打开，队列撤单时统一剪掉过期页。发现结果随会话显示，撤单后仍能读到空清单或失败原因。
- 进度归外部会话。按首次观察顺序选择已确认未取消的会话。后来的列表只能撤掉待办，不能丢弃在途确认，也不能让晚到的旧结果顶替新进度。

2027-01-01 复跑 `AiAssistedOnboardingSection.test.tsx` 与 `modelSettingsNavigation.test.ts`。核对⑫，B 的发现必须成功带上自己的凭据，保存后首页显示 B 运行中。跨域串用、回到旧表单、延迟查询丢失和取消会话抢占均须为零，否则重开。
