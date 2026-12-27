import React, { type JSX } from 'react'
import ShotTableNode from '../../../workbench/generationCanvas/nodes/shotTable/ShotTableNode'
import { GENERATION_NODE_PLUGIN_BY_KIND } from '../../../workbench/generationCanvas/nodes/registry'
import { LabCanvasNodeHost } from '../labCanvasViewport'
import { useGenerationCanvasStore } from '../../../workbench/generationCanvas/store/generationCanvasStore'
import { shotTableDocumentSchema, type ShotTableFactRow } from '../../../../electron/shared/canvas/shotTable'
import { createDeconstructionShotTable } from '../../../workbench/generationCanvas/nodes/shotTable/shotTableFacts'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../../../workbench/generationCanvas/model/generationCanvasTypes'
import { ART_WATCH, shotArt } from '../generationList/generationListArt'

type Props = { deconstructing?: boolean }

const PROMPTS = ['雨夜，街口的灯映在积水中', '女孩握紧旧照片，回头望向巷口', '一束车灯穿过薄雾', '两个人隔着斑马线停下', '风吹动纸页，镜头缓缓拉远']

/** Real host store and production node（拆解表是画布上仅存的表）。密度钉在文档字段上：样张没有 React Flow 视口。表先过存盘那道格式：样品写错当场报错，不会画出一张「来源数据已删除」还算通过。 */
export function ShotTableStage({ deconstructing = false }: Props): JSX.Element {
  const [ready, setReady] = React.useState(false)
  const node = useGenerationCanvasStore(store => store.nodes.find(candidate => candidate.id === 'table-specimen'))
  React.useLayoutEffect(() => {
    const table = createDeconstructionShotTable('reference-specimen', '雨夜参考片 · 15s')
    table.updatedAt = '2026-09-10T00:00:00.000Z'
    table.view.selectedRowIds = []
    table.view.density = 'full'
    table.source.status = deconstructing ? 'running' : 'ready'
    table.source.phase = deconstructing ? 1 : undefined
    table.source.durationSeconds = 15
    table.columns.push({ columnId: 'selling-point', kind: 'custom', labelKey: '卖点', order: 6, visible: true, hint: '该镜的叙事用途' })
    table.rows = deconstructing ? [] : PROMPTS.map((prompt, i): ShotTableFactRow => ({
      rowId: `fact-${i + 1}`, order: i + 1, startSeconds: i * 3, endSeconds: (i + 1) * 3, durationSeconds: 3,
      carriedOver: i === 2, visionFailed: i === 3,
      cells: i === 3 ? { dialogue: '你还记得这里吗？' } : {
        shotSize: i === 1 ? '特写' : '全景', motion: i === 1 ? '缓慢推近' : '定机位', visual: prompt,
        dialogue: i === 2 ? '我一直在等你。' : '', onScreenText: i === 4 ? '夜风计划' : '', mood: i === 4 ? '释然' : '悬念',
        'selling-point': i === 0 ? '开场钩子' : '情绪递进',
      },
    }))
    const tableNode: GenerationCanvasNode = { id: 'table-specimen', kind: 'shot_table', title: '拆解表 · 雨夜参考片', position: { x: 0, y: 0 }, size: { width: 960, height: 420 }, status: 'idle', meta: { shotTable: shotTableDocumentSchema.parse(table) } }
    useGenerationCanvasStore.setState({ nodes: [tableNode], edges: [] })
    setReady(true)
  }, [deconstructing])
  return <div className="bg-nomi-bg p-4" style={{ width: 992, height: 452 }}><LabCanvasNodeHost width={960} height={420}>{ready && node ? <ShotTableNode node={node} selected={false} /> : null}</LabCanvasNodeHost></div>
}

/** 参考片 60 镜（竖片），新片 10 镜：每镜学原片的哪几镜、这一镜写了什么、走到哪了。覆盖几镜并一镜、自己加的一镜、没带参考、生成中、失败。 */
const FILM_SHOTS = 60
const FILM_VISUALS = ['小瓶猛地跳起来，盖子弹开', '考官按下秒表，抬眼看镜头', '演员低头，慢慢转动瓶身', '泡沫从指缝里涌出来', '镜头扫过一排空椅子']
const NEW_SHOTS: readonly { from: readonly number[]; title: string; prompt: string; seconds: number; bare?: true }[] = [
  { from: [1], title: '叮一声跳起来', prompt: '牙膏在洗手台上猛地跳起来，盖子弹开，台面的水珠跟着震起。固定机位，正面特写。', seconds: 3 },
  { from: [2], title: '考官抬眼', prompt: '考官坐在长桌后，按下秒表，抬眼直视镜头，手边摆着同一支牙膏。', seconds: 3 },
  { from: [3, 4, 5], title: '挤出一条蓝', prompt: '拇指按住管身，挤出一条蓝色膏体，稳稳落在刷毛上。微距，镜头跟着膏体走。', seconds: 4 },
  { from: [9], title: '刷起来', prompt: '演员对着镜子刷牙，泡沫一开始是蓝的。侧面中景，晨光从窗外进来。', seconds: 3 },
  { from: [17, 18], title: '泡沫变白', prompt: '嘴角的泡沫由蓝一点点变白，镜头慢慢推近。', seconds: 4 },
  { from: [23], title: '考官凑近', prompt: '考官探过身来，盯着泡沫看，眉毛抬了一下。', seconds: 2, bare: true },
  { from: [31, 32], title: '停表', prompt: '考官按停秒表，表盘特写。', seconds: 2 },
  { from: [], title: '演员自己笑了', prompt: '演员看着镜子里的自己，先忍住，再笑出声。', seconds: 3 },
  { from: [44], title: '问名字', prompt: '考官拿起牙膏翻过来看管身，抬头问这叫什么。', seconds: 3 },
  { from: [59, 60], title: '放回台面', prompt: '牙膏立回洗手台，水珠滑下来，灯光收暗到只剩它。', seconds: 3 },
]

/** 远看的小卡按 30% 画布缩放的样子摆，尺寸用画布上拆解表的默认大小。 */
const FAR = { zoom: 0.3, ...GENERATION_NODE_PLUGIN_BY_KIND.shot_table.defaultSize }

/** 照参考片拍的新片：`filmed` = 拍到一半（出片 / 生成中 / 失败都在）；没有它 = 刚写完还没拍；`far` = 画布缩小了看。 */
export function RemadeShotTableStage({ filmed = false, far = false }: { filmed?: boolean; far?: boolean }): JSX.Element {
  const [ready, setReady] = React.useState(false)
  const node = useGenerationCanvasStore(store => store.nodes.find(candidate => candidate.id === 'table-specimen'))
  React.useLayoutEffect(() => {
    const art = (seed: number, tone: string) => shotArt(seed, '9:16', tone)
    const table = createDeconstructionShotTable('reference-specimen', '参考片')
    table.updatedAt = '2026-12-27T00:00:00.000Z'
    table.view.density = far ? 'card' : 'full'
    table.source.status = 'ready'
    table.rows = Array.from({ length: FILM_SHOTS }, (_, i): ShotTableFactRow => ({
      rowId: `fact-${i + 1}`, order: i + 1, startSeconds: i * 2.5, endSeconds: (i + 1) * 2.5, durationSeconds: 2.5,
      carriedOver: false, visionFailed: i === 22,
      ...(i === 22 ? { failureReason: '读图服务超时' } : {}),
      cells: i === 22 ? {} : { shotSize: i % 3 ? '近景' : '特写', motion: i % 4 ? '定机位' : '缓慢推近', visual: FILM_VISUALS[i % FILM_VISUALS.length], dialogue: '', onScreenText: '', mood: '好笑' },
    }))
    const at = (index: number) => ({ x: index * 320, y: 600 })
    const product: GenerationCanvasNode = { id: 'product', kind: 'asset', title: '产品正面', position: { x: -400, y: 0 }, status: 'success', result: { id: 'product-r', type: 'image', url: ART_WATCH, createdAt: 1 } }
    const shots = NEW_SHOTS.map((shot, i): GenerationCanvasNode => {
      const done = filmed && i !== 6 && i !== 7
      return {
        id: `new-${i + 1}`, kind: 'video', title: shot.title, prompt: shot.prompt, position: at(i), shotIndex: i + 1, categoryId: 'shots',
        status: done ? 'success' : filmed ? (i === 6 ? 'running' : 'error') : 'idle',
        ...(filmed && i === 7 ? { error: '供应商忙，没拍成' } : {}),
        meta: { modelKey: 'seedance-2', modelVendor: 'apimart', aspect_ratio: '9:16', duration: shot.seconds, learnedFrom: { tableNodeId: 'table-specimen', rowIds: shot.from.map(n => `fact-${n}`) } },
        ...(done ? { result: { id: `new-${i + 1}-r`, type: 'video' as const, url: '/fixtures/node-label-video.mp4', thumbnailUrl: art(i + 70, '#3f86c9|#dfeefa'), createdAt: 1 } } : {}),
      }
    })
    const edges = shots.flatMap((shot, i): GenerationCanvasEdge[] => NEW_SHOTS[i].bare ? [] : [{ id: `ref-${shot.id}`, source: 'product', target: shot.id, mode: 'reference' }])
    const film: GenerationCanvasNode = { id: 'reference-specimen', kind: 'asset', title: '参考片', position: { x: -800, y: 0 }, size: { width: 180, height: 320 }, status: 'success', meta: { aspect_ratio: '9:16' }, result: { id: 'film-r', type: 'video', url: '/fixtures/node-label-video.mp4', createdAt: 1 } }
    const tableNode: GenerationCanvasNode = { id: 'table-specimen', kind: 'shot_table', title: '参考片', position: { x: 0, y: 0 }, size: { width: 960, height: 640 }, status: 'idle', meta: { shotTable: shotTableDocumentSchema.parse(table) } }
    useGenerationCanvasStore.setState({ nodes: [tableNode, film, product, ...shots], edges, isReady: true })
    setReady(true)
  }, [filmed, far])
  if (far) return <div className="bg-nomi-bg p-4" style={{ width: FAR.width * FAR.zoom + 32, height: FAR.height * FAR.zoom + 32 }}>
    <div style={{ transform: `scale(${FAR.zoom})`, transformOrigin: 'top left' }}><LabCanvasNodeHost width={FAR.width} height={FAR.height}>{ready && node ? <ShotTableNode node={node} selected={false} /> : null}</LabCanvasNodeHost></div>
  </div>
  return <div className="bg-nomi-bg p-4" style={{ width: 992, height: 672 }}><LabCanvasNodeHost width={960} height={640}>{ready && node ? <ShotTableNode node={node} selected={false} /> : null}</LabCanvasNodeHost></div>
}
