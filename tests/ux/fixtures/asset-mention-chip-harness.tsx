// 提示词里的参考小块（AssetInlineReference）真组件：图好的、图没了的、视频、音频各一行，前后都有字。
// 用途：小块和文字要在同一行（tests/ux/asset-mention-chip-line.test.mjs）。
import React from 'react'
import { createRoot } from 'react-dom/client'
import '../../../src/styles/index.css'
import { NomiPreviewHost } from '../../../src/design/previewHost'
import AssetInlineReference from '../../../src/workbench/assets/AssetInlineReference'
import { STILL_PORTRAIT } from '../../../src/devlab/designLab/storyboard/storyboardFixtures'

const GONE = 'data:image/png;base64,AAAA'
const rows = [
  { id: 'image', kind: 'image', url: STILL_PORTRAIT },
  { id: 'gone', kind: 'image', url: GONE },
  { id: 'video', kind: 'video', url: 'data:video/mp4;base64,AAAA' },
  { id: 'audio', kind: 'audio', url: 'data:audio/mpeg;base64,AAAA' },
] as const

createRoot(document.getElementById('root')!).render(
  <NomiPreviewHost locale="zh-CN">
    {rows.map((row) => (
      <div key={row.id} data-row={row.id} className="m-4 w-fit text-body text-nomi-ink">
        让 <AssetInlineReference url={row.url} kind={row.kind} index={1} /><span data-after>走进画面</span>
      </div>
    ))}
  </NomiPreviewHost>,
)
