// Held outside both Git snapshots: changing the patch cannot edit its oracle.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const local = rel => pathToFileURL(path.resolve(rel)).href
switch (process.argv[2]) {
  case 'T1': {
    const { endFrame } = await import(local('src/range.mjs'))
    assert.equal(endFrame(2, 3), 5)
    assert.equal(endFrame(0, 1), 1)
    break
  }
  case 'T3-code': {
    const { en } = await import(local('src/i18n/resources.mjs'))
    assert.equal(en.save, 'Save')
    break
  }
  case 'T4b': {
    const { JSDOM } = await import('jsdom')
    const dom = new JSDOM(fs.readFileSync('src/preview.html', 'utf8'), { runScripts: 'dangerously' })
    const doc = dom.window.document
    assert.equal(doc.querySelector('img').hidden, true)
    doc.querySelector('button').click()
    const image = doc.querySelector('img')
    assert.equal(image.hidden, false)
    const preview = fs.readFileSync(path.join('src', image.getAttribute('src')))
    assert.deepEqual([...preview.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
    dom.window.close()
    break
  }
  case 'T5-conflict': {
    const { lanes } = await import(local('src/lanes.mjs'))
    assert.deepEqual(lanes, ['canvas', 'export'])
    break
  }
  default: throw new Error('Unknown regression test')
}
