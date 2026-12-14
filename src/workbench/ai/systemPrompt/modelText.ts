/**
 * 「模型面文本」标签：`modelText\`…${x}…\`` 的结果和不带标签的模板串逐字节相同（`${x}` 同样走字符串化）；
 * 唯一作用是在源码里声明「这句话的读者是模型，不是创作者」。
 * 门岗 check-i18n-visible-text 按这个结构（标签调用）放过其中的中文，不按文件名列例外；
 * 创作者会读到的句子不许用它，必须住 src/i18n/locales 走 t()。
 */
export function modelText(strings: TemplateStringsArray, ...values: unknown[]): string {
  let out = strings[0]
  for (let index = 0; index < values.length; index += 1) out += `${values[index]}${strings[index + 1]}`
  return out
}
