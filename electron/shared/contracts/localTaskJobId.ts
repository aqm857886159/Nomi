/**
 * 本机任务（主进程 electron/tasks/localTaskJobs 的 LocalTaskJobs）的任务号格式 —— 唯一出处。
 * 主进程按它发号、「取消」通道按它验号，渲染端拿到回执时按它认出「这次运行有一条能停下本机任务的路」
 * （model/taskCancelRoute 的 local-job）。三处读同一份，不各写一遍前缀。
 */
const LOCAL_TASK_JOB_ID = /^local-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

export function localTaskJobId(uuid: string): string {
  return `local-${uuid}`
}

export function isLocalTaskJobId(value: unknown): value is string {
  return typeof value === 'string' && LOCAL_TASK_JOB_ID.test(value)
}
