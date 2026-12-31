// 照一条片子拍的那几镜，花钱条上多说的三样：按钮写清是第几镜；有一镜没带产品图，当场能带上；先拍一镜时说清不满意只重拍它。
// 只认画布上照着拆解表拍的卡（`learnedFrom`）和给它们画的图，别的花钱条一个字不变。钱照旧只由按钮那一下花。
import type { PricedItem } from '../../../../electron/shared/contracts/vendorPriceTotals'
import { shotLearnedFrom } from '../../../../electron/shared/canvas/remake'
import { resolveMentionReference } from '../../generationCanvas/model/canvasReferenceConnection'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { givenPictures, selectRemadeShots } from '../../generationCanvas/nodes/shotTable/remadeShots'
import { isPaintedReference } from '../../generationCanvas/spend/filmCost'
import { priceInWords } from '../../generationCanvas/spend/sendCostFormat'
import type { SendCostUnit } from '../../generationCanvas/spend/sendCostUnitStore'
import type { SpendCardNotice } from './agentPanelSpendCard'
import { sentResolutionOfNode } from '../../generationCanvas/nodes/nodeModelRecord'

type Translate = (key: string, options?: Record<string, unknown>) => string

/** 这一批和那条新片的关系。全是可以写成 JSON 的事实：钩子靠它压成一个字符串订阅。 */
export type FilmOffer = Readonly<{
  /** 这一批里属于这条新片的镜：第几镜、拍没拍过、这一次换没换型号或清晰度。 */
  shots: Readonly<Record<string, Readonly<{ number: number; again: boolean; switched: boolean }>>>
  /** 这一批里给这条新片画的图（人物、静帧）。 */
  pictures: readonly string[]
  /** 整条新片还没拍的镜（不算划掉的）。 */
  left: readonly string[]
  /** 已经有镜在拍或拍过了。 */
  started: boolean
  /** 这一批里别的镜都带着参考、就它没带的；`open` = 现在这个型号还放得下。 */
  bare: readonly Readonly<{ nodeId: string; number: number; open: boolean }>[]
  /** 他自己给的、别的镜带得最多的那几张图：没带的那一镜补的就是它们。 */
  given: readonly string[]
}>

/** 说得出「第 3、5、9 镜」的最多几镜；再多就只说有几镜。 */
const NAMED_SHOTS = 5

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {})

/** 这一次的型号、档位、清晰度和拍出现在这一条时的是不是一回事；说不准就算换了（那句「再花约」不写）。 */
function switchedModel(node: GenerationCanvasNode): boolean {
  const made = record(node.result?.provenance?.params?.extras)
  const [was, now] = [record(made.archetype), record(node.meta?.archetype)]
  return !was.id || was.id !== now.id || was.variantId !== now.variantId || made.resolution !== (sentResolutionOfNode(node) ?? node.meta?.resolution)
}

export function selectFilmOffer(ids: readonly string[], nodes: readonly GenerationCanvasNode[], edges: readonly GenerationCanvasEdge[]): FilmOffer | null {
  const tables = new Set(nodes.flatMap((node) => shotLearnedFrom(node.meta)?.tableNodeId ?? []))
  const asked = new Set(ids)
  for (const tableId of tables) {
    const film = selectRemadeShots(tableId, [], nodes, edges).filter((shot) => !shot.dropped)
    const mine = film.filter((shot) => asked.has(shot.node.id))
    const drawn = new Set(film.flatMap((shot) => shot.pictures))
    const pictures = nodes.filter((node) => asked.has(node.id) && drawn.has(node.id) && isPaintedReference(node)).map((node) => node.id)
    if (!mine.length && !pictures.length) continue
    const carried = film.flatMap(givenPictures).flatMap((reference) => reference.sourceNodeId ?? [])
    const times = new Map([...new Set(carried)].map((id) => [id, carried.filter((other) => other === id).length]))
    const most = Math.max(0, ...times.values())
    return {
      shots: Object.fromEntries(mine.map((shot) => [shot.node.id, { number: shot.number, again: Boolean(shot.node.result), switched: Boolean(shot.node.result) && switchedModel(shot.node) }])),
      pictures,
      left: film.filter((shot) => shot.unshot).map((shot) => shot.node.id),
      started: film.some((shot) => !shot.unshot),
      bare: mine.filter((shot) => shot.bare).map((shot) => ({ nodeId: shot.node.id, number: shot.number, open: resolveMentionReference(shot.node, nodes, edges, 'image').ok })),
      given: [...times].filter(([, count]) => count === most).map(([id]) => id),
    }
  }
  return null
}

/** 按钮上那句：按下去拍的是第几镜、还是其余几镜。这一批里混着别的卡就不接管，照原来的写。 */
export function filmConfirmLabel(film: FilmOffer, ids: readonly string[], t: Translate): string | undefined {
  if (!ids.length) return undefined
  if (ids.every((id) => film.pictures.includes(id))) return ids.length === 1 ? t('shotTable.remade.makePicture') : t('shotTable.remade.makePictures', { count: ids.length })
  const shots = ids.flatMap((id) => film.shots[id] ?? [])
  if (shots.length !== ids.length) return undefined
  const again = shots.filter((shot) => shot.again).length
  if (shots.length === 1) return t(again ? 'shotTable.remade.reshootShot' : 'shotTable.remade.shootShot', { shot: shots[0]!.number })
  if (again === shots.length) return t('shotTable.remade.reshootShots', { count: shots.length })
  const theRest = film.started && !again && film.left.every((id) => ids.includes(id))
  return t(theRest ? 'shotTable.remade.shootRest' : 'shotTable.remade.shootShots', { count: shots.length })
}

/** 参数下面那两种话：谁没带产品图（能补就给「带上」），和只拍这一镜时「不满意只重拍它」要再花多少。 */
export function filmNotices(film: FilmOffer, sendable: readonly Readonly<{ nodeId: string; price: PricedItem }>[], t: Translate, options: Readonly<{ locale: string; unit: SendCostUnit }>): SpendCardNotice[] {
  const notices: SpendCardNotice[] = []
  const bare = film.bare.filter((shot) => sendable.some((item) => item.nodeId === shot.nodeId))
  if (bare.length) {
    const shots = bare.length > NAMED_SHOTS
      ? t('shotTable.remade.someShots', { count: bare.length })
      : t('shotTable.remade.from', { count: bare.length, shots: bare.map((shot) => shot.number).join(t('shotTable.remade.listJoiner')) })
    const targets = bare.filter((shot) => shot.open).map((shot) => shot.nodeId)
    notices.push({
      tone: 'danger', text: t(film.given.length ? 'shotTable.remade.productLeftOut' : 'shotTable.remade.referenceLeftOut', { count: bare.length, shots }),
      ...(targets.length && film.given.length ? { act: { label: t('shotTable.remade.carryProduct'), targets, sources: film.given } } : {}),
    })
  }
  const only = sendable.length === 1 ? sendable[0] : undefined
  const shot = only && film.shots[only.nodeId]
  if (only && shot && !(shot.again && shot.switched)) {
    const price = priceInWords([only.price], options.locale, options.unit, t)
    notices.push({ tone: 'neutral', text: price ? t('shotTable.remade.onlyThisAgain', { price }) : t('shotTable.remade.onlyThisAgainUnpriced') })
  }
  return notices
}
