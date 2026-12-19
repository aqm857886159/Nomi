/**
 * ComfyUI 按 prompt 取消的结局 —— 主进程（comfyuiProgressSocket.cancelComfyuiPrompt）、preload、渲染层（runner/localTaskControl）共用这一份。
 *
 * 2026-12-18 之前三处各写各的字面量：主进程回 `legacy`，渲染层却在判 `'queue-only'`，字符串对不上也照样编过，
 * 「这版 ComfyUI 只能移除排队任务」那句从来出不来。现在只有这一个类型，哪一处再写错名字 typecheck 就红。
 *   · targeted          新服定向取消，确实取消了；
 *   · nothing-to-cancel 新服说这个 id 已结束或不认识，没什么可取消；
 *   · legacy            旧服（没有 jobs 接口）：发了定向打断 + 删排队项，至少一条受理——运行中的未必停得下；
 *   · failed            都没成。
 * `ok` 跟着 `mode` 走，写不出「failed 却 ok」这种两头不一致的结局。
 */
export type ComfyuiCancelResult =
  | Readonly<{ ok: true; mode: 'targeted' | 'nothing-to-cancel' | 'legacy' }>
  | Readonly<{ ok: false; mode: 'failed' }>
