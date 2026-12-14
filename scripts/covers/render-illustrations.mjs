// The SVG is editable artwork. App previews and website derivatives share its rasterized PNG.
import fs from 'node:fs'
import path from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { writeFileAtomicSync } from '../lib/atomicFile.mjs'

export async function renderIllustration(assets, checkOnly) {
  const source = path.join(assets, 'cover.svg')
  const image = await loadImage(fs.readFileSync(source))
  if (image.width !== 1280 || image.height !== 720) throw new Error(`${source}: expected a 1280×720 SVG`)
  const canvas = createCanvas(image.width, image.height)
  canvas.getContext('2d').drawImage(image, 0, 0)
  const png = canvas.toBuffer('image/png')
  const target = path.join(assets, 'cover.png')
  if (!fs.existsSync(target) || !fs.readFileSync(target).equals(png)) {
    if (checkOnly) throw new Error(`${target}: run node scripts/covers/generate-covers.mjs`)
    writeFileAtomicSync(target, png)
  }
}

export async function renderIllustrations(skillsDir, checkOnly) {
  let count = 0
  for (const name of fs.readdirSync(skillsDir).sort()) {
    const assets = path.join(skillsDir, name, 'assets')
    if (!fs.existsSync(path.join(assets, 'cover.svg')) && !name.startsWith('curated-')) continue
    await renderIllustration(assets, checkOnly)
    count++
  }
  console.log(`${checkOnly ? 'Verified' : 'Rendered'} ${count} local skill illustrations.`)
}
