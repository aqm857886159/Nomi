import React, { type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { phraseSplit } from '../../electron/shared/phraseBoundaries.mjs'

const CJK = /[㐀-鿿]/

/**
 * 中文只在词边界断行的文字：提示卡、空态说明、错误提示这类「一句话折成几行」的文字用它包一层。
 *
 * 做法：词边界处放 <wbr>（不是字符，复制出来不带任何多余字符），容器 `word-break: keep-all`（CJK 只在 <wbr> / 标点 / 空格处断），
 * 再由根上的 `text-wrap: balance` 在这些断点里求均衡。边界来自 `electron/shared/phraseBoundaries.mjs`（BudouX ∩ ICU 词典），
 * 官网生成与换行量具用的是同一份，所以这里放行的断点与量具认的词边界不会分叉。
 *
 * 只收字符串（要切的是字）；英文界面原样输出。**不要**包可编辑区（textarea / contenteditable / pre / code）：
 * 那里要的是用户打的原字，量具也不查它们。运行时只在文字变了才重新切（useMemo）。
 */
export function PhraseText({ children }: { children: string }): ReactElement {
  const { i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const parts = React.useMemo(() => (zh && CJK.test(children) ? phraseSplit(children) : null), [zh, children])
  if (!parts || parts.length < 2) return React.createElement(React.Fragment, null, children)
  // 没有 JSX：这是纯文字切分件，不是界面；切分结果顺序固定，没有别的身份，按下标当 key。
  return React.createElement(
    'span',
    { 'data-phrase-text': '', className: 'break-keep [overflow-wrap:break-word]' },
    ...parts.map((part, index) => React.createElement(React.Fragment, { key: index }, index > 0 ? React.createElement('wbr') : null, part)),
  )
}
