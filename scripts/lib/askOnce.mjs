// 门岗里几百个文件各自对着同一份大文本（整份 src/ 拼起来有几十 MB）问同一批问题：每个问题只算一次，答案共用。
// 2026-12-23：check:walkthroughs 28 秒处理器时间里约 25 秒是同一批属性名被 422 份走查反复找出来的。

const answersByText = new Map()

/** `question` 要把「问什么」写全；同一份文本上同一个 question 只调一次 ask。 */
export function askOnce(text, question, ask) {
  let answers = answersByText.get(text)
  if (!answers) answersByText.set(text, answers = new Map())
  if (!answers.has(question)) answers.set(question, ask())
  return answers.get(question)
}

export function includesOnce(text, needle) {
  return askOnce(text, `includes ${needle}`, () => text.includes(needle))
}
