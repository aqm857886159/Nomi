// 提示词里的参考小块（AssetInlineReference）真组件：图好的、图没了的、视频、音频各一行，前后都有字。
// 下面再放图没了的四种格子：@ 候选 28px、参考图 40px、选择器 48px、悬停大图 160px，和刚好放得下字的 72px。
// 用途：小块和文字要在同一行，放不下字的格子只画图标（tests/ux/asset-mention-chip-line.test.mjs）。
import React from 'react'
import { createRoot } from 'react-dom/client'
import '../../../src/styles/index.css'
import { NomiPreviewHost } from '../../../src/design/previewHost'
import AssetInlineReference from '../../../src/workbench/assets/AssetInlineReference'
import AssetTile, { AssetThumb } from '../../../src/workbench/assets/AssetTile'
import { STILL_PORTRAIT } from '../../../src/devlab/designLab/storyboard/storyboardFixtures'

const GONE = 'data:image/png;base64,AAAA'
const rows = [
  { id: 'image', kind: 'image', url: STILL_PORTRAIT },
  { id: 'gone', kind: 'image', url: GONE },
  { id: 'video', kind: 'video', url: 'data:video/mp4;base64,AAAA' },
  { id: 'audio', kind: 'audio', url: 'data:audio/mpeg;base64,AAAA' },
] as const
const gone = { id: 'gone', kind: 'image', name: '海边小镇', renderUrl: GONE, source: 'project', origin: { source: 'project', projectId: '', relativePath: '' } } as const

const locale = new URLSearchParams(window.location.search).get('locale') === 'en' ? 'en' : 'zh-CN'

createRoot(document.getElementById('root')!).render(
  <NomiPreviewHost locale={locale}>
    {rows.map((row) => (
      <div key={row.id} data-row={row.id} className="m-4 w-fit text-body text-nomi-ink">
        让 <AssetInlineReference url={row.url} kind={row.kind} index={1} /><span data-after>走进画面</span>
      </div>
    ))}
    <div data-cell="40" className="m-4 w-fit"><AssetTile asset={gone} /></div>
    {(['size-7', 'size-12', 'w-40'] as const).map((size) => (
      <div key={size} data-cell={size} className={`relative m-4 flex items-center justify-center overflow-hidden ${size}`}><AssetThumb asset={gone} /></div>
    ))}
    <div data-cell="72" className="relative m-4 flex h-24 items-center justify-center overflow-hidden" style={{ width: 72 }}><AssetThumb asset={gone} /></div>
  </NomiPreviewHost>,
)
