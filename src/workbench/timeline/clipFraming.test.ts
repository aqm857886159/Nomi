import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CLIP_FRAMING,
  clampFramingScale,
  cleanFraming,
  clipFramingImpact,
  computeFramedRect,
  hasFramingBarsChoice,
  keepFilled,
  resolveClipFraming,
} from './clipFraming'

describe('resolveClipFraming', () => {
  const video = { type: 'video', sourceAspectRatio: 480 / 832 } as const

  it('covers a close portrait without changing the source', () => {
    const framing = resolveClipFraming(video, '9:16')
    expect(framing.fit).toBe('cover')
    const rect = computeFramedRect(framing, 1080, 1920, 480, 832)
    expect(rect.height).toBeCloseTo(1920)
    expect(rect.y).toBeCloseTo(0)
    expect(1080 / rect.width).toBeCloseTo(0.975)
    expect(resolveClipFraming(video, '3:4')).toEqual(DEFAULT_CLIP_FRAMING)
    expect(video).not.toHaveProperty('framings')
  })

  it.each([
    [0.97, 'cover'], [0.9699, 'contain'], [1 / 0.97, 'cover'], [1 / 0.9699, 'contain'],
    [1, 'contain'], [0, 'contain'], [-1, 'contain'], [NaN, 'contain'], [Infinity, 'contain'],
  ] as const)('uses the retained fraction on either axis (relative aspect %s)', (factor, fit) => {
    expect(resolveClipFraming({ ...video, sourceAspectRatio: (9 / 16) * factor }, '9:16').fit).toBe(fit)
  })

  it.each([['video', 832 / 480, '16:9'], ['image', 1376 / 768, '16:9'], ['image', 768 / 1376, '9:16']] as const)(
    'covers a close %s of ratio %s in %s too', (type, sourceAspectRatio, aspect) => {
      expect(resolveClipFraming({ type, sourceAspectRatio }, aspect).fit).toBe('cover')
    })

  it('leaves far-off and unmeasured sources alone and honors both manual modes', () => {
    expect(resolveClipFraming({ type: 'video' }, '9:16')).toEqual(DEFAULT_CLIP_FRAMING)
    expect(resolveClipFraming({ ...video, sourceAspectRatio: 16 / 9 }, '9:16')).toEqual(DEFAULT_CLIP_FRAMING)
    expect(resolveClipFraming({ ...video, sourceAspectRatio: 4 / 3 }, '16:9')).toEqual(DEFAULT_CLIP_FRAMING)
    expect(resolveClipFraming({ ...video, type: 'audio' }, '9:16')).toEqual(DEFAULT_CLIP_FRAMING)
    expect(resolveClipFraming({ ...video, framings: { '9:16': DEFAULT_CLIP_FRAMING } }, '9:16')).toEqual(DEFAULT_CLIP_FRAMING)
    const manual = { ...DEFAULT_CLIP_FRAMING, fit: 'cover' as const, scale: 1.4, offsetX: -0.1 }
    expect(resolveClipFraming({ ...video, framings: { '16:9': manual } }, '16:9')).toEqual(manual)
  })

  it('keeps one framing per aspect: a shared one covers the rest, and the untouched aspects stay automatic', () => {
    const wide = { ...DEFAULT_CLIP_FRAMING, scale: 2 }
    const shared = { ...DEFAULT_CLIP_FRAMING, fit: 'cover' as const }
    expect(resolveClipFraming({ ...video, framings: { '16:9': wide } }, '9:16').fit).toBe('cover')
    expect(resolveClipFraming({ ...video, framings: { '16:9': wide } }, '16:9')).toEqual(wide)
    expect(resolveClipFraming({ ...video, framings: { '16:9': wide, every: shared } }, '1:1')).toEqual(shared)
    expect(resolveClipFraming({ ...video, framings: { '16:9': wide, every: shared } }, '16:9')).toEqual(wide)
  })

  it('returns the default framing (contain / 1 / 0 / 0) when clip has none', () => {
    expect(resolveClipFraming({}, '16:9')).toEqual(DEFAULT_CLIP_FRAMING)
    expect(resolveClipFraming(undefined, '16:9')).toEqual(DEFAULT_CLIP_FRAMING)
  })

  it('merges partial framing onto the defaults and sanitizes non-finite values', () => {
    expect(cleanFraming({ fit: 'cover' })).toEqual({
      fit: 'cover',
      scale: 1,
      offsetX: 0,
      offsetY: 0,
    })
    expect(cleanFraming({ scale: Number.NaN, offsetX: 0.2 })).toEqual({
      fit: 'contain',
      scale: 1,
      offsetX: 0.2,
      offsetY: 0,
    })
  })

  it('clamps an out-of-range scale into the preview range', () => {
    expect(cleanFraming({ scale: 99 }).scale).toBe(4)
    expect(cleanFraming({ scale: 0.01 }).scale).toBe(0.25)
  })
})

describe('clampFramingScale', () => {
  it('clamps to the [0.25, 4] preview range and falls back to 1 for garbage', () => {
    expect(clampFramingScale(2)).toBe(2)
    expect(clampFramingScale(10)).toBe(4)
    expect(clampFramingScale(0)).toBe(0.25)
    expect(clampFramingScale(Number.NaN)).toBe(1)
  })
})

describe('computeFramedRect', () => {
  // 100x100 square into a 320x180 (16:9) frame
  it('contain: fits inside, centered, with letterbox bars', () => {
    const rect = computeFramedRect({ fit: 'contain', scale: 1, offsetX: 0, offsetY: 0 }, 320, 180, 100, 100)
    // factor = min(320/100, 180/100) = 1.8 -> 180x180 centered
    expect(rect).toEqual({ x: 70, y: 0, width: 180, height: 180 })
  })

  it('cover: fills the frame, centered, cropping the overflow', () => {
    const rect = computeFramedRect({ fit: 'cover', scale: 1, offsetX: 0, offsetY: 0 }, 320, 180, 100, 100)
    // factor = max(320/100, 180/100) = 3.2 -> 320x320 centered (top/bottom cropped)
    expect(rect).toEqual({ x: 0, y: -70, width: 320, height: 320 })
  })

  it('scale multiplies on top of the base fit, about the center', () => {
    const rect = computeFramedRect({ fit: 'contain', scale: 0.5, offsetX: 0, offsetY: 0 }, 320, 180, 100, 100)
    // 180*0.5 = 90 -> 90x90 centered
    expect(rect).toEqual({ x: 115, y: 45, width: 90, height: 90 })
  })

  it('offset is a fraction of the frame dimensions applied after centering', () => {
    const rect = computeFramedRect({ fit: 'contain', scale: 0.5, offsetX: 0.25, offsetY: -0.1 }, 320, 180, 100, 100)
    // base centered (115, 45); +0.25*320 = +80 x; -0.1*180 = -18 y
    expect(rect).toEqual({ x: 195, y: 27, width: 90, height: 90 })
  })

  it('returns an empty rect when the source has no dimensions', () => {
    expect(computeFramedRect(DEFAULT_CLIP_FRAMING, 320, 180, 0, 100)).toEqual({ x: 0, y: 0, width: 0, height: 0 })
  })
})

describe('铺满的画面往外拖', () => {
  const wide = { type: 'image', sourceAspectRatio: 4 / 3 } as const
  const drag = (clip: { type: 'image'; sourceAspectRatio?: number }, framing: Parameters<typeof keepFilled>[2]) => keepFilled(clip, '9:16', framing)
  const cover = (scale: number, offsetX: number, offsetY: number) => ({ fit: 'cover' as const, scale, offsetX, offsetY })

  it.each([
    ['横照片', 4000, 3000, 1], ['竖照片', 3000, 4000, 1], ['比片子还长的截图', 1000, 3000, 1], ['放大一倍', 4000, 3000, 2],
  ])('%s：四个方向拖过头都停在照片自己的边上，画面里没有黑的一格', (_name, width, height, scale) => {
    for (const [x, y] of [[9, 9], [-9, -9], [9, -9], [-9, 9]]) {
      const rect = computeFramedRect(drag({ type: 'image', sourceAspectRatio: width / height }, cover(scale, x, y)), 1080, 1920, width, height)
      expect(rect.x).toBeLessThanOrEqual(1e-6)
      expect(rect.y).toBeLessThanOrEqual(1e-6)
      expect(rect.x + rect.width).toBeGreaterThanOrEqual(1080 - 1e-6)
      expect(rect.y + rect.height).toBeGreaterThanOrEqual(1920 - 1e-6)
    }
  })

  it('没拖过头的照手的位置走，一点不改', () => {
    expect(drag(wide, cover(1, 0.3, 0))).toEqual(cover(1, 0.3, 0))
  })

  it('留着黑边的、缩小到盖不满的、不知道原片形状的，照样随便挪', () => {
    expect(drag(wide, { fit: 'contain', scale: 1, offsetX: 3, offsetY: 3 })).toMatchObject({ offsetX: 3, offsetY: 3 })
    expect(drag(wide, cover(0.5, 0, 3))).toMatchObject({ offsetY: 3 })
    expect(drag({ type: 'image' }, cover(1, 3, 3))).toMatchObject({ offsetX: 3, offsetY: 3 })
  })
})

describe('clipFramingImpact', () => {
  it('detects top/bottom bars, left/right bars, significant crop, and clean close fits via computeFramedRect', () => {
    const landscape = { type: 'video', sourceAspectRatio: 16 / 9 } as const
    const portrait = { type: 'video', sourceAspectRatio: 9 / 16 } as const
    const tb = clipFramingImpact(landscape, '9:16')
    expect(tb).toMatchObject({ kind: 'bars', edges: 'top-bottom' })
    expect(tb?.kind === 'bars' ? tb.barRatio : 0).toBeCloseTo(1 - (9 / 16) / (16 / 9), 2)
    expect(clipFramingImpact(portrait, '16:9')).toMatchObject({ kind: 'bars', edges: 'left-right' })
    expect(clipFramingImpact({ ...landscape, framings: { '9:16': { fit: 'cover', scale: 1, offsetX: 0, offsetY: 0 } } }, '9:16'))
      .toMatchObject({ kind: 'crop' })
    expect(clipFramingImpact({ type: 'video', sourceAspectRatio: 480 / 832 }, '9:16')).toBeUndefined()
    expect(clipFramingImpact({ type: 'video' }, '9:16')).toBeUndefined()
    expect(clipFramingImpact({ type: 'video' }, '9:16', 16 / 9)).toMatchObject({ kind: 'bars', edges: 'top-bottom' })
    expect(clipFramingImpact({ type: 'audio', sourceAspectRatio: 16 / 9 }, '9:16')).toBeUndefined()
  })
})

describe('hasFramingBarsChoice', () => {
  it('shows unknown sources and hides identical aspect ratios', () => {
    expect(hasFramingBarsChoice({ type: 'video' }, '16:9')).toBe(true)
    expect(hasFramingBarsChoice({
      type: 'video', sourceAspectRatio: 16 / 9,
    }, '16:9')).toBe(false)
  })

  it.each([
    [0.97, false],
    [0.9699, true],
    [1 / 0.97, false],
    [1 / 0.9699, true],
  ] as const)('uses the automatic crop boundary at %f', (sourceAspectRatio, visible) => {
    const clip = {
      type: 'video' as const,
      sourceAspectRatio,
      framings: { every: { ...DEFAULT_CLIP_FRAMING, fit: 'cover' as const } },
    }
    expect(hasFramingBarsChoice(clip, '1:1')).toBe(visible)
  })

  it('preserves the choice for an explicitly contained close-fit clip', () => {
    const clip = { type: 'video' as const, sourceAspectRatio: 480 / 832 }
    expect(hasFramingBarsChoice(clip, '9:16')).toBe(false)
    expect(hasFramingBarsChoice({
      ...clip,
      framings: { every: DEFAULT_CLIP_FRAMING },
    }, '9:16')).toBe(true)
  })
})
