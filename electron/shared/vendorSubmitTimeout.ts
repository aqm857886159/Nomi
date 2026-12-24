// 付费提交（出图 / 出片 / 配音的那一下「写」）单次最多等多久。
// 同步出图的服务商要画几分钟才回话，120 秒就掐 = 图还在画、卡上已经说失败。查询与小请求不用它。
// 两边同读：主进程的请求定时器（vendorHttp）与渲染层「提交中」那一格的时限（generationPhaseDeadline），
// 后者绝不能比前者先放弃。
export const VENDOR_SUBMIT_TIMEOUT_MS = 10 * 60_000;
// 包在付费提交外面、到点就掐断或不再等结果的总时限（脚本执行器、制作流程等渲染层）一律用它：比提交多留 5 分钟轮询与落地。
export const PAID_SUBMIT_OUTER_TIMEOUT_MS = VENDOR_SUBMIT_TIMEOUT_MS + 5 * 60_000;
