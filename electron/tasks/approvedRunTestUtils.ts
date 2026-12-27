import { admitApprovedRequest, approvedRequestDigest, stoppableAdmission, type TaskAdmission } from "../productionRun/runApprovedAdmission";

/** 只看执行器本身的测试：一张放行一次的准入，不对请求。 */
export const oneAdmission = (): TaskAdmission => admitApprovedRequest("");

/**
 * 测试里直接调 `runTask` 时的两个参数：这一份请求，和「Run 批过的就是这一份」。用法 `runTask(...approvedSend({ vendor, request }))`。
 * `onAdmitted` 在付费闸放行那一刻记一笔，拿它断言「被挡在闸前面，没走到花钱那一步」。
 */
export function approvedSend<T extends { vendor?: unknown; request?: unknown }>(payload: T, onAdmitted?: () => void): [payload: T, admission: TaskAdmission] {
  const admission = admitApprovedRequest(approvedRequestDigest(payload));
  return [payload, onAdmitted ? stoppableAdmission(new AbortController().signal, admission, onAdmitted) : admission];
}
