// 「是不是在等他、几件」全面板只在这里算：消息流的读秒行、介入槽、顶栏 Nomi 入口读同一份。
export type V4Waiting = Readonly<{ waiting: boolean; count: number }>

export function waitingOnCreator(asks: Readonly<{
  /** 等他批的工具调用；同一批几条算几件。 */
  tool: Readonly<{ pendingCount: number }> | null | undefined
  /** 花钱那张卡占着介入槽（读不出报价时那张说明卡也算，他看得见、要他处理）。 */
  spendCard: unknown
  /** 助手替他开好的「改一块」那一问。 */
  areaAsk: boolean
}>): V4Waiting {
  const count = (asks.tool?.pendingCount ?? 0) + (asks.spendCard ? 1 : 0) + (asks.areaAsk ? 1 : 0)
  return { waiting: count > 0, count }
}
