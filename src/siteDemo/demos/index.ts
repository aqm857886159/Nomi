// 演示清单：一条演示 = 一份脚本。入口按 ?demo=<id> 挑；不给就是首页的画布导览。
import type { DemoScript } from '../kit/player'
import { canvasTour } from './canvasTour'
import { listView } from './listView'

export const DEMOS: Record<string, DemoScript> = { [canvasTour.id]: canvasTour, [listView.id]: listView }
export const DEFAULT_DEMO = canvasTour.id
