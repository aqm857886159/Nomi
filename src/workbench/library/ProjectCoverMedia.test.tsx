import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProjectCoverMedia } from './ProjectCoverMedia'

describe('项目卡片显示完整画面', () => {
  it.each([
    { tag: 'img', image: 'poster.jpg', video: 'other.mp4' },
    { tag: 'video', image: undefined, video: 'opening.mp4' },
  ])('单个 $tag 前景与同帧虚化背景', ({ tag, image, video }) => {
    const html = renderToStaticMarkup(<ProjectCoverMedia image={image} video={video} />)
    expect(html.match(/<(img|video)\b/g)).toEqual([`<${tag}`])
    expect(html).toMatch(/<canvas[^>]+blur-md/)
    expect(html).toMatch(/<(img|video)[^>]+object-contain/)
    expect(html).toContain(image ?? `${video}#t=0.1`)
  })

  it('空项目保留占位，不请求媒体', () => {
    const html = renderToStaticMarkup(<ProjectCoverMedia />)
    expect(html).toContain('<svg')
    expect(html).not.toMatch(/<(img|video|canvas)\b/)
  })
})
