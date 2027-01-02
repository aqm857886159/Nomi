import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import test from 'node:test'

function readGlb(file) {
  const bytes = fs.readFileSync(file)
  if (bytes.toString('ascii', 0, 4) !== 'glTF' || bytes.readUInt32LE(4) !== 2) throw new Error(`bad GLB header: ${file}`)
  const jsonLength = bytes.readUInt32LE(12)
  if (bytes.toString('ascii', 16, 20) !== 'JSON') throw new Error(`missing GLB JSON chunk: ${file}`)
  return { bytes, json: JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8').replace(/\0+$/, '')) }
}

function checkUalAsset({ root = process.cwd(), asset = 'src/assets/director/ual/ual-mannequin.glb', manifest = 'src/assets/director/ual/ual-mannequin.manifest.json', rig = 'src/assets/director/ual/ual-rig.json' } = {}) {
  const { bytes, json } = readGlb(`${root}/${asset}`)
  const manifestData = JSON.parse(fs.readFileSync(`${root}/${manifest}`, 'utf8'))
  const rigData = JSON.parse(fs.readFileSync(`${root}/${rig}`, 'utf8'))
  const nodes = new Set((json.nodes ?? []).map((node) => node.name).filter(Boolean))
  const animations = new Set((json.animations ?? []).map((animation) => animation.name))
  const expectedBones = Object.values(rigData.semanticBones).concat(Object.values(rigData.childBones))
  const missingBones = [...new Set(expectedBones)].filter((bone) => !nodes.has(bone))
  const missingActions = manifestData.actions.map((action) => action.id).filter((id) => !animations.has(id))
  const hash = crypto.createHash('sha256').update(bytes).digest('hex')
  return {
    missingBones,
    missingActions,
    animationCount: animations.size,
    pass: bytes.length === manifestData.outputBytes && hash === manifestData.outputSha256 && manifestData.actions.length === 45 && animations.size === 45 && missingBones.length === 0 && missingActions.length === 0 && (json.images ?? []).length === 0 && (json.textures ?? []).length === 0 && (json.materials ?? []).map((material) => material.name).includes('UAL_WhiteModel'),
  }
}

test('UAL native GLB has all 45 actions and semantic bones', () => {
  const result = checkUalAsset()
  assert.equal(result.pass, true)
  assert.equal(result.missingBones.length, 0)
  assert.equal(result.missingActions.length, 0)
  assert.equal(result.animationCount, 45)
})
