import React, { type ReactElement } from 'react'
import i18n from 'i18next'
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
function PhraseString({ children }: { children: string }): ReactElement {
  // 读单例而不用钩子：宿主（设置行、复选框、Markdown…）一大批测试把 react-i18next 换成只有 t 的桩；语言一变，文字（children）本身就跟着变，重新渲染照样发生。
  const zh = (i18n.language ?? '').startsWith('zh')
  const parts = React.useMemo(() => (zh && CJK.test(children) ? phraseSplit(children) : null), [zh, children])
  if (!parts || parts.length < 2) return React.createElement(React.Fragment, null, children)
  // 没有 JSX：这是纯文字切分件，不是界面；切分结果顺序固定，没有别的身份，按下标当 key。
  return React.createElement(
    'span',
    { 'data-phrase-text': '', className: 'break-keep [overflow-wrap:break-word]' },
    ...parts.map((part, index) => React.createElement(React.Fragment, { key: index }, index > 0 ? React.createElement('wbr') : null, part)),
  )
}

/** 只往这些纯行内样式元素里钻（加粗、斜体…）；代码、链接、图片、组件一律原样，不碰。 */
const INLINE_TEXT_TAGS = new Set(['strong', 'em', 'b', 'i', 'del', 'span'])

function phraseNode(node: React.ReactNode, key?: React.Key): React.ReactNode {
  if (typeof node === 'string') return React.createElement(PhraseString, { key, children: node })
  if (Array.isArray(node)) return node.map((child, index) => phraseNode(child, index))
  if (React.isValidElement<{ children?: React.ReactNode }>(node) && typeof node.type === 'string' && INLINE_TEXT_TAGS.has(node.type)) {
    return React.cloneElement(node, undefined, phraseNode(node.props.children))
  }
  return node
}

/**
 * 设计系统宿主（空态说明、设置行说明、对话框正文、Markdown 段落…）和零散调用点共用的入口：字符串走切分，行内样式元素里的字符串也切，
 * 其它节点（组件、代码、链接、数字）原样放行——宿主可以直接包 `{subtitle}` 这种 ReactNode 槽，调用方不用知道它。
 */
export function PhraseText({ children }: { children?: React.ReactNode }): ReactElement {
  return React.createElement(React.Fragment, null, phraseNode(children))
}
