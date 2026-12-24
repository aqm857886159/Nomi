// NomiMarkdown 真组件画三种代码块：长提示词、JSON、只有一行。用途见 tests/ux/markdown-code-block-skin.test.mjs。
import React from 'react'
import { createRoot } from 'react-dom/client'
import '../../../src/styles/index.css'
import { NomiPreviewHost } from '../../../src/design/previewHost'
import { NomiMarkdown } from '../../../src/workbench/common/NomiMarkdown'

const text = [
  '```', '清晨的老相机店，暖金色的光从橱窗斜照进来，空气里飘着细小的灰尘，货架上摆满胶片相机和镜头，柜台上一只小鹿摆件，电影感构图。', '```', '',
  '```json', '{ "aspect_ratio": "16:9", "style": "cinematic" }', '```', '',
  '```js', 'const seed = 42', '```',
].join('\n')

createRoot(document.getElementById('root')!).render(
  <NomiPreviewHost locale="zh-CN"><div className="w-96 p-4"><NomiMarkdown compact profile="agent-v4">{text}</NomiMarkdown></div></NomiPreviewHost>,
)
