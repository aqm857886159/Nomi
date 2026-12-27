// 照一条片子拍自己的 · 右边对话那一半：花钱条上多说的三样、先拍好的那一镜、新旧两条你挑、片子好了。
import type { LabState } from '../../labScreen'
import { RemadeChatStage, type RemadeChatScene } from '../RemadeChatStage'

const SOURCE = 'docs/engineering/direction-checks/2026-12-27-remake-from-a-film.md'
const SHOOT_ONE = { said: ['行，先拍一镜看看', 'Fine, shoot one first'], shot: 8, replied: ['第 8 镜出好了，看看泡沫是不是从蓝变到白，牙膏还是不是你那支。', 'Shot 8 is ready. Does the foam go from blue to white, and is it still your tube?'] } as const
const PEOPLE = { said: ['行，先把人定下来', 'Fine, the characters first'], people: true, replied: ['两张图出好了。名字下面那颗能单独重出一张。', 'Both images are ready. The button by a name makes that one again.'] } as const
const FILM = { said: ['行，接着拍', 'Fine, go on'], cut: true, replied: ['片子好了，30 秒，带配音和字幕。', 'The film is ready: 30 seconds, with voices and captions.'] } as const
const REST = [1, 2, 3, 4, 5, 6, 7, 9].map((shot) => `shot-${shot}`)

const SCENES = {
  people: { canvas: {}, turns: [{ said: ['照这个给我的产品拍一条', 'Make one like this for my product'], replied: ['剧本写在拆解表里。哪镜不要就划掉。行的话，先把两个人定下来：', 'Your script is in the shot table. Drop any shot you do not want. First, the two characters:'] }], asking: ['ding', 'manny'] },
  pictures: { height: 900, canvas: { painted: true }, turns: [PEOPLE, { said: ['就这两个人', 'These two are fine'], replied: ['先只拍最难的第 8 镜：泡沫要从蓝变白。成了再拍别的。', 'I will shoot only the hardest one first: shot 8, foam turning from blue to white.'] }], asking: ['shot-8'] },
  picturesNarrow: { locale: 'en', width: 320, canvas: { painted: true }, turns: [PEOPLE] },
  askOne: { canvas: { painted: true }, turns: [{ said: ['就这两个人', 'These two are fine'], replied: ['先只拍最难的第 8 镜：泡沫要从蓝变白。成了再拍别的。', 'I will shoot only the hardest one first: shot 8, foam turning from blue to white.'] }], asking: ['shot-8'] },
  one: { canvas: { filmed: 1, bare: 9 }, turns: [SHOOT_ONE], asking: REST },
  making: { canvas: { filmed: 1, making: true }, turns: [SHOOT_ONE, { said: ['行，接着拍', 'Fine, go on'], replied: ['在拍其余 8 镜。都出齐了，我接着剪、上字幕，中间不用你点。', 'Shooting the other 8. When they land I will cut and add captions.'] }] },
  pick: { canvas: { filmed: 1, retaken: 8 }, turns: [{ said: ['泡沫一直是蓝的，没变白', 'The foam stays blue, it never turns white'], shot: 8, replied: ['第 8 镜的新一条好了。原来那条还在，你点了才换。', 'The new take of shot 8 is ready. The old one stays until you pick.'] }] },
  film: { canvas: { filmed: 9 }, film: true, filmName: '刷了几秒', turns: [FILM] },
  filmPick: { height: 900, canvas: { filmed: 9, retaken: 3 }, film: true, turns: [FILM, { said: ['第三镜换成夜里', 'Make shot 3 at night'], shot: 3, replied: ['第 3 镜的新一条好了。原来那条还在，你点了才换。', 'The new take of shot 3 is ready. The old one stays until you pick.'] }] },
  narrowDarkEn: { locale: 'en', width: 320, height: 900, canvas: { filmed: 9, retaken: 3 }, film: true, landscape: true, filmName: 'How many seconds did you really brush this morning, the thirty-second cut for social', turns: [FILM, { said: ['第三镜换成夜里', 'Make shot 3 at night'], shot: 3, replied: ['好了。', 'The new take of shot 3 is ready.'] }] },
  oneNarrow: { width: 320, height: 760, canvas: { filmed: 1, bare: 9 }, turns: [SHOOT_ONE], asking: REST },
  sixty: { canvas: { shots: 60, filmed: 1 }, turns: [SHOOT_ONE], asking: Array.from({ length: 60 }, (_, index) => `shot-${index + 1}`).filter((id) => id !== 'shot-8') },
} satisfies Record<string, RemadeChatScene>

export const REMADE_CHAT_STATES: readonly LabState[] = [
  {
    id: 'shot-table-chat-people',
    name: '照片子拍的对话 · 出两个人（还没出图，写名字头一个字）',
    source: SOURCE,
    coverage: 'shell',
    render: () => <RemadeChatStage scene={SCENES.people} />,
  },
  {
    id: 'shot-table-chat-pictures',
    name: '照片子拍的对话 · 两个人出好了放大给他认，接着问先拍哪一镜',
    source: SOURCE,
    coverage: 'shell',
    render: () => <RemadeChatStage scene={SCENES.pictures} />,
  },
  {
    id: 'shot-table-chat-pictures-narrow',
    name: '照片子拍的对话 · 两个人出好了，最窄（英文深色）',
    source: SOURCE,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <RemadeChatStage scene={SCENES.picturesNarrow} />,
  },
  {
    id: 'shot-table-chat-ask-one',
    name: '照片子拍的对话 · 先只拍最难的一镜',
    source: SOURCE,
    coverage: 'shell',
    render: () => <RemadeChatStage scene={SCENES.askOne} />,
  },
  {
    id: 'shot-table-chat-one',
    name: '照片子拍的对话 · 先拍好的那一镜，接着问其余八镜',
    source: SOURCE,
    coverage: 'shell',
    render: () => <RemadeChatStage scene={SCENES.one} />,
  },
  {
    id: 'shot-table-chat-making',
    name: '照片子拍的对话 · 其余八镜在拍',
    source: SOURCE,
    coverage: 'shell',
    render: () => <RemadeChatStage scene={SCENES.making} />,
  },
  {
    id: 'shot-table-chat-pick',
    name: '照片子拍的对话 · 重拍了一镜，新旧两条你挑',
    source: SOURCE,
    coverage: 'shell',
    render: () => <RemadeChatStage scene={SCENES.pick} />,
  },
  {
    id: 'shot-table-chat-film',
    name: '照片子拍的对话 · 片子好了',
    source: SOURCE,
    coverage: 'shell',
    render: () => <RemadeChatStage scene={SCENES.film} />,
  },
  {
    id: 'shot-table-chat-film-pick',
    name: '照片子拍的对话 · 片子好了再重拍第 3 镜，点了才换进去',
    source: SOURCE,
    coverage: 'shell',
    render: () => <RemadeChatStage scene={SCENES.filmPick} />,
  },
  {
    id: 'shot-table-chat-narrow-dark-en',
    name: '照片子拍的对话 · 最窄（英文深色）',
    source: SOURCE,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <RemadeChatStage scene={SCENES.narrowDarkEn} />,
  },
  {
    id: 'shot-table-chat-one-narrow',
    name: '照片子拍的对话 · 先拍好的那一镜，最窄',
    source: SOURCE,
    coverage: 'shell',
    render: () => <RemadeChatStage scene={SCENES.oneNarrow} />,
  },
  {
    id: 'shot-table-chat-sixty',
    name: '照片子拍的对话 · 六十镜，拍其余五十九镜',
    source: SOURCE,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <RemadeChatStage scene={SCENES.sixty} />,
  },
]
