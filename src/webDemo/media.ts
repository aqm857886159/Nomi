import type { Media } from './sample'

const first = new URL('../../marketing/assets/home-2026-12-07/shot-1.webp', import.meta.url).href
const second = new URL('../../marketing/assets/home-2026-12-07/shot-2.webp', import.meta.url).href
const third = new URL('../../marketing/assets/home-2026-12-07/shot-3.webp', import.meta.url).href

// Existing 480 × 270 stills only. The other takes are alternate framings of the same shot.
export async function loadMedia(): Promise<Media> {
  const stills: Media['stills'] = [first, second, third]
  const images = await Promise.all(stills.map(async url => {
    const image = new Image()
    image.src = url
    await image.decode()
    return image
  }))
  function crop(index: number, x: number, y: number, width: number, height: number) {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Image canvas unavailable')
    context.drawImage(images[index], x, y, width, height, 0, 0, width, height)
    return canvas.toDataURL('image/webp')
  }
  return {
    stills,
    references: [crop(0, 194, 15, 255, 255), crop(1, 53, 0, 270, 270), crop(0, 0, 0, 205, 270)],
    alternatives: [crop(0, 96, 45, 384, 216), crop(0, 190, 44, 272, 153)],
  }
}
