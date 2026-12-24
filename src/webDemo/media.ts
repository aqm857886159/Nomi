import { blobToDataUrl } from '../lib/removeBackground'
import first from '../../resources/onboarding-demo/shot-1.jpg?inline'
import second from '../../resources/onboarding-demo/shot-2.jpg?inline'
import third from '../../resources/onboarding-demo/shot-3.jpg?inline'
import type { Media } from './sample'

// Keep the sample's 480 × 270 frames and WebP assets independent of the homepage artwork.
export async function loadMedia(): Promise<Media> {
  const images = await Promise.all([first, second, third].map(async url => {
    const image = new Image()
    image.src = url
    await image.decode()
    return image
  }))
  async function crop(index: number, x: number, y: number, width: number, height: number, outWidth = width, outHeight = height) {
    const canvas = document.createElement('canvas')
    canvas.width = outWidth
    canvas.height = outHeight
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Image canvas unavailable')
    context.drawImage(images[index], x, y, width, height, 0, 0, outWidth, outHeight)
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(result => result ? resolve(result) : reject(new Error('Image encoding failed')), 'image/webp')
    })
    return blobToDataUrl(blob)
  }
  const still = (index: number) => crop(index, 0, 0, images[index].naturalWidth, images[index].naturalHeight, 480, 270)
  const [stills, references, alternatives] = await Promise.all([
    Promise.all([still(0), still(1), still(2)]),
    Promise.all([crop(0, 136, 48, 336, 336), crop(1, 320, 0, 320, 320), crop(0, 432, 0, 288, 405)]),
    Promise.all([crop(0, 48, 45, 576, 324), crop(0, 100, 54, 384, 216)]),
  ])
  return { stills, references, alternatives }
}
