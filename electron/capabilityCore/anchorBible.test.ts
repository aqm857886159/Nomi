import { describe, expect, it } from 'vitest'

import { ANCHOR_META_KEYS } from './anchorBible'

describe('anchorBible 纯判据（冻结门 + 身份轴基准的单一真相源）', () => {
  it('键名常量钉死（防漂移：GUI 写这些、headless 读这些，只能有一份）', () => {
    expect(ANCHOR_META_KEYS).toEqual({
      referenceSheet: 'referenceSheet',
      staticFeatures: 'staticFeatures',
      dynamicFeatures: 'dynamicFeatures',
      frozen: 'frozen',
      anchorKind: 'anchorKind',
    })
  })

})
