# 付费提交应先确认出站线路再记账

交接处表外。全程见 `docs/engineering/concept-owners/production.submission-dispatch-evidence.json` 和 `diagnostics.generation-error-copy.json`。

## 0. 一句话根因
应用没有可用线路时，付费请求的专用连接直到记账之后才检查线路，把本机拒发留成了可能发送。

## 1. 归类
| 现场 | 直接原因 | 类 |
| --- | --- | --- |
| 10 月 6 日未发出却占用镜头 | 从最后一个错误推断整次提交 | 遗漏派发证据 |
| 本次冷启动和首次配置失败 | 提供了 dispatcher 就跳过线路检查 | 过早记下可能派发 |

## 2. 为什么漏掉
普通请求在交给 fetch 之前就查线路。专用连接和供应商自带代理都通过同一个可选参数传入，前者仍依赖应用设置。原矩阵用测试替身替换了 appFetch，网络入口测试只测普通请求。⑫ 创作者点生成，需要据实决定能否重试。⑩ 和 ⑪ 不涉及。

## 3. 可验证的预测
不改时，JSON 和 multipart 的公网 POST 在应用没有线路时都会挂账。只改分类器又会把同一次执行中先发送、后受阻的请求误判为未发出。用 `electron/productionRun/networkNotReady.test.ts` 检查两端，12 月 24 日修前已复现两种无线路状态均为 submission_unknown、unsettled。2027-01-07 复查，预期未发出时预留全部释放，回环收到后断开或超时均只收到一笔且保留核对。

## 4. 判据独立性
用户给出两类期望。新增测试走画布提交、生产传输、账本、IPC 和中英文投影。回环服务读完请求再断开，能发现全拦或盲重发。文案检查保持原规则。网络设置未就绪时，界面只说明请求没有发出去，并提示检查网络设置后重试。

## 5. 主人
这一整块：应用路由就绪与付费派发边界，登记项 network-stack。
归谁：electron/systemProxy.ts:103 选择线路，electron/appFetch.ts:31 在交给网络之前取线路。整次派发由 electron/outboundDispatchEvidence.ts:322 裁决。
我们哪里绕开了它：原 electron/appFetch.ts:31 遇到专用连接跳过 getAppDispatcher，原 electron/systemProxy.ts:392 才检查 activeRoute。

L1 [Node fetch](https://nodejs.org/api/globals.html#custom-dispatcher) 接收 [undici 6.19.8 的 dispatcher](https://github.com/nodejs/undici/blob/v6.19.8/lib/dispatcher/dispatcher-base.js)，传输错误本身无法证明整次付费派发的状态。L2 [Axios](https://github.com/axios/axios/blob/v1.x/lib/core/dispatchRequest.js) 在调用适配器之前检查取消条件，沿用这个顺序。L3 界面沿用 [i18next](https://www.i18next.com/translation-function/context) 和共用错误表，发送之前的原因由 PreSendError 携带，只有提交账本确认后才编码。

## 6. 取舍
| 方案 | 代价和复发风险 | 结论 |
| --- | --- | --- |
| 接入现成方案 | 继续用 undici 和现有校验入口，统一普通与独立连接的就绪检查。单次 fetch 看不全多步提交，保留领域账本。按登记于 2027-01-12 评估替换代理层，要求同时覆盖系统配置、私网直连和提交前证据。 | 采用 |
| 沿原方向补错误字串 | 代理配置失败有不同原话，还可能覆盖之前的派发。 | 放弃 |
| 删专用连接 | 重现旧连接断开后分不清是否写出的风险。 | 保留连接，删除跳过检查的路径 |

## 7. 权衡
账本确认整次提交都未交接给网络时，释放预留，允许重试，不进入核对流程，也不提示可能扣费。曾经可能发出过的请求和缺少派发证据的旧记录仍需核对。
