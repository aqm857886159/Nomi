// one-home-verify 规则测试夹具

// ruleid: one-home-hand-written-gate-list
export const PRE_PUSH_GATES = ['check:a']

// ok: one-home-hand-written-gate-list
export const OTHER_GATES = ['check:a']

// ruleid: one-home-dead-criteria
export function evaluateOwnership() { return true }

// ok: one-home-dead-criteria
export function evaluateOther() { return true }
