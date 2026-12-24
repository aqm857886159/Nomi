// 提示词里的参考小块（AssetInlineReference）真组件：图好的、图没了的、视频、音频各一行，前后都有字。
// 下面再放图没了的五种格子：@ 候选 28px、参考图 40px（带「×」和不带的各一）、选择器 48px，和放得下字的 72px、160px。
// ?corners：窗口四角各一个真输入框（竖长图），正中再放图没了的：一个真输入框、一条发出去的消息、一个只读输入框。
// ?box：真的生成框（参考行 + 提示词），参考图没了。
// 用途：小块和文字要在同一行，放不下字的格子只画图标；悬停大图在哪个角都整张看得见；失效时只写真做得到的动作
// （tests/ux/asset-mention-chip-line.test.mjs）。
import React from 'react'
import { createRoot } from 'react-dom/client'
import '../../../src/styles/index.css'
import { NomiPreviewHost } from '../../../src/design/previewHost'
import AssetInlineReference from '../../../src/workbench/assets/AssetInlineReference'
import AssetTile, { AssetThumb } from '../../../src/workbench/assets/AssetTile'
import PromptEditor from '../../../src/workbench/assets/PromptEditor'
import { V4UserBubble } from '../../../src/workbench/ai/v4/AgentPanelV4Message'
import { useGenerationCanvasStore } from '../../../src/workbench/generationCanvas/store/generationCanvasStore'
import { ComposerB3Stage, type B3Scenario } from '../../../src/devlab/designLab/nodeComposerBar/nodeComposerB3LabKit'
import { mention, referencePictureUrl } from '../../../src/devlab/designLab/nodeComposerBar/referencePictures'
import { STILL_PORTRAIT } from '../../../src/devlab/designLab/storyboard/storyboardFixtures'

const GONE = 'data:image/png;base64,AAAA'
const rows = [
  { id: 'image', kind: 'image', url: STILL_PORTRAIT },
  { id: 'gone', kind: 'image', url: GONE },
  { id: 'video', kind: 'video', url: 'data:video/mp4;base64,AAAA' },
  { id: 'audio', kind: 'audio', url: 'data:audio/mpeg;base64,AAAA' },
] as const
const gone = { id: 'gone', kind: 'image', name: '海边小镇', renderUrl: GONE, source: 'project', origin: { source: 'project', projectId: '', relativePath: '' } } as const

const search = new URLSearchParams(window.location.search)
const locale = search.get('locale') === 'en' ? 'en' : 'zh-CN'

/** 和真输入框一样：装它的格子会滚，超出的都裁掉。 */
function Input({ url, editable }: { url: string; editable?: boolean }) {
  const text = React.useRef(`让 @[asset:${url}] 走进画面`)
  const [owner] = React.useState(() => ({ subscribe: () => () => {}, getSnapshot: () => text.current, write: (next: string) => { text.current = next } }))
  return <div className="h-9 w-56 overflow-y-auto border border-nomi-line text-body"><PromptEditor owner={owner} editable={editable} /></div>
}

function Corners() {
  const [tall] = React.useState(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 90, height: 400 })
    canvas.getContext('2d')!.fillRect(0, 0, 90, 400)
    return canvas.toDataURL()
  })
  return <>
    {(['left-1 top-1', 'right-1 top-1', 'left-1 bottom-1', 'right-1 bottom-1'] as const).map((at) => (
      <div key={at} data-corner={at} className={`fixed ${at}`}><Input url={tall} /></div>
    ))}
    <div className="fixed left-1/3 top-1/2 flex flex-col gap-4">
      <div data-host="input"><Input url={GONE} /></div>
      <div data-host="sent" className="flex flex-col"><V4UserBubble text={`让 @[asset:${GONE}] 走进画面`} /></div>
      <div data-host="readonly"><Input url={GONE} editable={false} /></div>
    </div>
  </>
}

const BOX: B3Scenario = { locale, kind: 'image', model: 'gpt-image', arrayRefs: ['海边小镇'], prompt: `让 ${mention('海边小镇')} 走进画面` }
/** 真生成框摆好以后，把节点里存的那张图换成打不开的地址：和盘上的文件被挪走一样，参考行和句子里指的是同一张。 */
function GenerationBox() {
  React.useEffect(() => {
    const url = referencePictureUrl('海边小镇')
    useGenerationCanvasStore.setState(({ nodes }) => ({
      nodes: JSON.parse(JSON.stringify(nodes).split(url).join(GONE).split(encodeURIComponent(url)).join(encodeURIComponent(GONE))),
    }))
  }, [])
  return <div data-host="box"><ComposerB3Stage scenario={BOX} /></div>
}

createRoot(document.getElementById('root')!).render(
  <NomiPreviewHost locale={locale}>{search.has('corners') ? <Corners /> : search.has('box') ? <GenerationBox /> : <>
    {rows.map((row) => (
      <div key={row.id} data-row={row.id} className="m-4 w-fit text-body text-nomi-ink">
        让 <AssetInlineReference url={row.url} kind={row.kind} index={1} /><span data-after>走进画面</span>
      </div>
    ))}
    <div data-cell="40" className="m-4 w-fit"><AssetTile asset={gone} /></div>
    <div data-cell="40x" className="m-4 w-fit"><AssetTile asset={gone} onRemove={() => {}} /></div>
    {(['size-7', 'size-12', 'w-40'] as const).map((size) => (
      <div key={size} data-cell={size} className={`relative m-4 flex items-center justify-center overflow-hidden ${size}`}><AssetThumb asset={gone} /></div>
    ))}
    <div data-cell="72" className="relative m-4 flex h-24 items-center justify-center overflow-hidden" style={{ width: 72 }}><AssetThumb asset={gone} /></div>
  </>}</NomiPreviewHost>,
)
