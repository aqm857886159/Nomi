// 夜跑问题单上「机器写的评论」的身份：只有 scripts/nightly-walk-summary.mjs 会在评论末尾写这个隐藏标记（HTML 注释，页面上看不见）。
// 读评论的一方（scripts/daily-radar-session.mjs）只认带标记的评论，不按正文里有没有「新增红项」这几个字认——
// 人写的说明评论引用了这几个字也不会被当成机器评论（12-15 #1121 那条说明评论把开场雷达整段弄成「读不懂」）。
// 标记从 2026-11-09（c25901ec9）起就随每条机器评论写出，当作发送回执去重；这里只是把它收成写读两边共用的一份。
const PREFIX = '<!-- nightly-notification:'

/** 机器评论末尾的隐藏标记；id = 评论正文的 sha256，同时是「这条已经发出去了」的回执。 */
export const nightlyCommentMark = (id) => `${PREFIX}${id} -->`

/** 这条评论是不是夜跑汇总脚本写的。 */
export const isNightlyMachineComment = (body) => typeof body === 'string' && body.includes(PREFIX)
