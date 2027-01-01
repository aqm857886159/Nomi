// 页面上的图要写上自己的宽高，浏览器才能在图到之前先留出位置。读法只在这里。
import fs from 'node:fs'
import { imageSize } from 'image-size'

export function imageDimensions(file) {
  const { width, height } = imageSize(fs.readFileSync(file))
  return { width, height }
}
