import type { TFunction } from 'i18next'

/** 他在「重拍」菜单里点的那一档。 */
export type ReshootRequest = Readonly<{ nodeId: string; number: number; name: string; variantId?: string; resolution?: string }>

/** 替他说给助手的那句话：气泡上只有人话；后面那截写明是哪张卡、哪一档，助手不用猜。 */
export function reshootLaunchMessage(request: ReshootRequest, t: TFunction): { text: string; options: { displayText: string } } {
  const said = t('agentResident.reshootShot', { shot: request.number, model: request.name })
  const target = [`node=${request.nodeId}`, request.variantId && `variantId=${request.variantId}`, request.resolution && `resolution=${request.resolution}`].filter(Boolean).join(' ')
  return { text: `${said}\n\n[${target}]`, options: { displayText: said } }
}
