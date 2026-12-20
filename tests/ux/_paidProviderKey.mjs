// 测试拿真供应商密钥的唯一入口（付费轨的取密钥口）。无依赖、可被任何测试脚本导入。
//
// 为什么存在：本机 shell 常带着真密钥（~/.zshenv 读秘密文件），派出去的每条线、每个批跑都继承。
// 免费走查若直接读 process.env.XXX_API_KEY，就会在没人点头的批跑里真调第三方计费接口
// （2026-12-17 一次 44 条批跑里 pr619-reference-task 读到 TIKHUB_API_KEY，真调了一次 TikHub）。
// 所以：tests/ux 里除 *.paid.mjs 和本文件、_paidEnvKey.mjs 外，不许读名字带 KEY / TOKEN / SECRET 的 process.env（eslint.config.mjs 的
// walk-provider-key 规则）；要真密钥只能来这里，而这里只在「这一场被明确点头花钱」时才给：
//   · NOMI_SPEND_OK=1（逐次令牌，协调 / 本人发起时才设；不写进任何登录脚本）；
//   · 不在 CI；
//   · 不是演练（演练档永远不碰真密钥）。
// 任一不满足返回 ''——调用方原有的「没有 key 就跳过 / 用夹具」分支照走，免费路径因此结构上拿不到真密钥。
export const SPEND_OPT_IN_ENV = 'NOMI_SPEND_OK'
export const REHEARSAL_ENV = 'NOMI_PAID_REHEARSAL'

/** 这一场有没有被点头花钱：只有三条同时满足才算。 */
export function paidSpendOpenedBy(env = process.env) {
  return env[SPEND_OPT_IN_ENV] === '1' && !env.CI && !String(env[REHEARSAL_ENV] ?? '').trim()
}

/** 真供应商密钥（trim 后）；没点头花钱或没设 = ''。variable 是环境变量名，例如 'TIKHUB_API_KEY'。 */
export function paidProviderKey(variable, env = process.env) {
  if (!paidSpendOpenedBy(env)) return ''
  const value = env[variable]
  return typeof value === 'string' ? value.trim() : ''
}

/** 缺密钥时给人看的一句话：说清是没点头还是没设（不回显任何密钥值）。 */
export function paidProviderKeyHint(variable, env = process.env) {
  return paidSpendOpenedBy(env)
    ? `没有设 ${variable}`
    : `这是花钱的跑法：先设 ${SPEND_OPT_IN_ENV}=1（逐次令牌，不在 CI、不带演练开关）并给 ${variable}，一分钱没花`
}
