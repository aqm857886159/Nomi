import type { TFunction } from 'i18next'

/** 他在「重拍」菜单里点的那一档。 */
export type ReshootRequest = Readonly<{ nodeId: string; number: number; name: string; variantId?: string; resolution?: string }>

/** 替他说给助手的一句话：气泡上只有人话，方括号里那截写明是哪张卡、哪一档，助手不用猜。 */
export type SaidForHim = Readonly<{ text: string; options: Readonly<{ displayText: string }> }>

/** 参考图下面那颗「重出」：和重拍一样替他说一句，花不花钱照样由他在花钱条上点。 */
export function repaintLaunchMessage(picture: Readonly<{ nodeId: string; name: string }>, t: TFunction): SaidForHim {
  const said = t('agentResident.repaintPicture', { name: picture.name })
  return { text: `${said}\n\n[node=${picture.nodeId}]`, options: { displayText: said } }
}

export function reshootLaunchMessage(request: ReshootRequest, t: TFunction): SaidForHim {
  const said = t('agentResident.reshootShot', { shot: request.number, model: request.name })
  const target = [`node=${request.nodeId}`, request.variantId && `variantId=${request.variantId}`, request.resolution && `resolution=${request.resolution}`].filter(Boolean).join(' ')
  return { text: `${said}\n\n[${target}]`, options: { displayText: said } }
}
