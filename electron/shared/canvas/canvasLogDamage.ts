// 0.25.0 / 0.25.1 把画布写进日志时换过字，重开时又当画布存回了项目文件。这里只管认出那几个占位字。
// 0.30.0 起连同 electron/workspace/canvasLogDamageRepair.ts、src/workbench/project/lostTextNotice.ts 一起删。

const LOST_TEXT = '«redacted»'
/** 补不回来的地址改写到这个不存在的文件夹里：到处都按「本地文件没了」照常处理，两张丢了的也不会被当成同一张。 */
const LOST_FOLDER = 'assets/lost-by-0.25'

export function someString(value: unknown, match: (text: string) => boolean): boolean {
  if (typeof value === 'string') return match(value)
  if (!value || typeof value !== 'object') return false
  for (const item of Array.isArray(value) ? value : Object.values(value)) if (someString(item, match)) return true
  return false
}

/** 整个值就是一个被换掉的地址。 */
export const isMaskedAddress = (value: unknown): boolean => value === '<path>' || value === '<blob>'

/** 任何一处还夹着被换掉的地址。创作者自己写的 `<path>` 也会算进来，所以只能用来决定「多看一眼」，不能用来提醒。 */
export const hasMaskedAddress = (value: unknown): boolean => someString(value, (text) => /<path>|<blob>/.test(text))

/** 有电话、邮箱、网址参数被换掉。这个写法没人会自己打，可以拿来提醒。 */
export const hasLostText = (value: unknown): boolean => someString(value, (text) => text.includes(LOST_TEXT))

export const lostFilePath = (name: string): string => `${LOST_FOLDER}/${name}`

/** 补过一遍、确定找不回来的地址。 */
export const isLostAddress = (value: unknown): boolean => typeof value === 'string' && value.includes(`/${LOST_FOLDER}/`)

/** 画布上还有不知道指向哪个文件的地址：这时候清扫旧文件，可能删掉它还在用的那张。 */
export const hasUnknownAddress = (value: unknown): boolean => hasMaskedAddress(value) || someString(value, isLostAddress)
