export const zhPreviewSource = {
  aria: '片库',
  collapse: '收起片库',
  railLabel: '片库',
  expand: '展开片库',
  tabs: {
    shots: '镜头',
    captions: '字幕',
  },
  shots: {
    emptyTitle: '画布还没有出片的镜头',
    emptyDescription: '去「生成」页生成镜头，这里就能直接拖进成片。',
    itemHint: '{{name}} · 拖到轨道放这里，点击加到片尾',
    versions_one: '{{count}} 版', versions_other: '{{count}} 版',
  },
  captions: {
    emptyTitle: '片子里还没有字',
    emptyDescription: '在画面右下的「文字」里加一句，或者让 Nomi 来加。',
  },
} as const

type TranslationShape<T> = {
  [K in keyof T]: T[K] extends string ? string : TranslationShape<T[K]>
}

export const enPreviewSource = {
  aria: 'Clip library',
  collapse: 'Collapse clip library',
  railLabel: 'Clips',
  expand: 'Expand clip library',
  tabs: {
    shots: 'Shots',
    captions: 'Captions',
  },
  shots: {
    emptyTitle: 'No finished shots on the canvas yet',
    emptyDescription: 'Generate shots on the Generate page and they show up here.',
    itemHint: '{{name}} · drag onto a track, or click to append',
    versions_one: '{{count}} take', versions_other: '{{count}} takes',
  },
  captions: {
    emptyTitle: 'No text in this film yet',
    emptyDescription: 'Add a line from “Text” under the picture, or ask Nomi.',
  },
} satisfies TranslationShape<typeof zhPreviewSource>
