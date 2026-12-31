// 屏「指到的东西」· 助手的回话：说到哪一镜、哪一处、哪一秒，就是输入框里那一种标签。
// 这一问一答是预先放好的（照这五张图写的，杯子确实换了三只），没有模型在答，也没有改任何东西。
import React from 'react'
import { encodeMention } from '../../../../../electron/shared/storyboard/promptMentions'
import type { LabState } from '../../labScreen'
import { labAssistantItem, labUserItem } from '../../v4/agentPanelV4LabHost'
import { PointedThingsStage, type LabTalk } from '../pointedThingsLabKit'

const SOURCE = '协调 2026-12-31：回话里能点的和输入框里带编号的是同一种标签'
const CUP = '?v=lab-coffee-3-v1&box=0.565,0.58,0.145,0.16'

const zh: LabTalk = (clipOf) => [
  labUserItem('ask', '五镜里的杯子接得上吗'),
  labAssistantItem('answer', [
    '接不上，后半段换了三只杯子：', '',
    `- [镜 03](nomi:canvas/lab-coffee-3${CUP}) 是桌上那只浅灰陶杯`,
    '- [镜 04](nomi:canvas/lab-coffee-4) 换成了深灰大杯',
    `- [镜 05](nomi:clip/${clipOf(5)}) 又换成黑的，杯底一圈橙光`, '',
    // 两行都带标签的一段：上一行的标签不许贴到下一行的。
    '观众会在 [0:09](nomi:time/9) 看出来：前一秒还是陶杯。你之前问过的 [镜 06](nomi:canvas/lab-coffee-6) 已经不在画布上了，这次没有算它。',
  ].join('\n')),
]
const en: LabTalk = (clipOf) => [
  labUserItem('ask', 'Does the cup match across the five shots?'),
  labAssistantItem('answer', [
    'No. The second half goes through three different cups:', '',
    `- [Shot 03](nomi:canvas/lab-coffee-3${CUP}) has the pale stoneware cup on the desk`,
    '- [Shot 04](nomi:canvas/lab-coffee-4) switches to a large dark grey mug',
    `- [Shot 05](nomi:clip/${clipOf(5)}) switches again, to a black one with an orange ring`, '',
    'Viewers will notice at [0:09](nomi:time/9), one second after the stoneware cup. [Shot 06](nomi:canvas/lab-coffee-6), which you asked about earlier, is no longer on the canvas, so I left it out.',
  ].join('\n')),
]

// 他圈过镜 06、点过镜 05，发出去以后镜 06 删了：那句话里认得出圈的是哪一镜。
const GONE = 'nomi:canvas/lab-coffee-6?v=lab-coffee-6-v1&box=0.4,0.3,0.2,0.3&n=1'
const HERE = 'nomi:canvas/lab-coffee-5?n=2'
const zhDeleted: LabTalk = () => [
  labUserItem('ask', `${encodeMention(GONE)} 这只杯子换成 ${encodeMention(HERE)} 那只`, { [GONE]: { name: '镜 06 · 杯子收进托盘' }, [HERE]: { name: '镜 05', resultId: 'lab-coffee-5-v1' } }),
  labAssistantItem('answer', '[镜 06](nomi:canvas/lab-coffee-6) 这一镜我没动：现在找不到它。要换的话，先告诉我换到哪一镜上。'),
]
const enDeleted: LabTalk = () => [
  labUserItem('ask', `Swap ${encodeMention(GONE)} this cup for the one in ${encodeMention(HERE)}`, { [GONE]: { name: 'Shot 06 · Cup back on the tray' }, [HERE]: { name: 'Shot 05', resultId: 'lab-coffee-5-v1' } }),
  labAssistantItem('answer', 'I left [Shot 06](nomi:canvas/lab-coffee-6) alone because I can’t find it. Tell me which shot the cup should go into.'),
]

export const REPLY_STATES: readonly LabState[] = [
  {
    id: 'pt-02-reply',
    name: '助手的回话里也是它（这一问一答是预先放好的）',
    source: SOURCE,
    coverage: 'shell',
    capture: 'viewport',
    render: () => <PointedThingsStage talk={zh} />,
  },
  {
    id: 'pt-02-reply-en',
    name: '助手的回话里也是它（这一问一答是预先放好的）· 英文',
    source: SOURCE,
    coverage: 'shell',
    capture: 'viewport',
    render: () => <PointedThingsStage locale="en" talk={en} />,
  },
  {
    id: 'pt-02-deleted',
    name: '他圈过的那一镜后来删了（这一问一答是预先放好的）',
    source: SOURCE,
    coverage: 'shell',
    capture: 'viewport',
    render: () => <PointedThingsStage talk={zhDeleted} />,
  },
  {
    id: 'pt-02-deleted-en',
    name: '他圈过的那一镜后来删了（这一问一答是预先放好的）· 英文',
    source: SOURCE,
    coverage: 'shell',
    capture: 'viewport',
    render: () => <PointedThingsStage locale="en" talk={enDeleted} />,
  },
]
