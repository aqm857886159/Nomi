import { createHash } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import type { Plugin } from 'vite'

// @imgly/background-removal 1.7.0 bundles ndarray 1.0.19 inside its ESM entry.
// Only this reviewed generator can run at build time. Never execute the rest of the package here.
const REVIEWED = '1bac0a7afd5d6a32bca8032f5e14f292e9b800fee3f2e9931fe79ee70bd9a7fd'
const REVIEW = 'Recheck @imgly/background-removal ndarray generation and the packaged cutout worker before upgrading.'

export function precompileImglyViews(input: string): string {
  const source = input.replace(/\r\n/g, '\n')
  if (createHash('sha256').update(source).digest('hex') !== REVIEWED) throw new Error(REVIEW)
  const start = source.indexOf('    function compileConstructor(')
  const end = source.indexOf('    function arrayDType(')
  const iota = source.slice(source.indexOf('    function iota('), source.indexOf('    module.exports = iota;'))
  // Keep upstream's parameter names, function body and call-site bindings. Return the source
  // instead of compiling it dynamically. The original cache, stride logic and order() remain intact.
  let sites = 0
  const generator = source.slice(start, end).replace(
    /var procedure = new Function\(([^\n]+)\);\s*return procedure\(([^\n]*)\);/g,
    (_match, args: string, bindings: string) => {
      sites++
      return 'return [' + args + ', ' + JSON.stringify(bindings) + '];'
    },
  )
  if (sites !== 3 || !iota || start < 0 || end <= start) throw new Error(REVIEW)
  // PNG pixels and masks are uint8, ONNX tensors float32. ndarray fills its cache starting at rank -1.
  const shapes = ['uint8', 'float32'].flatMap(type => [-1, 0, 1, 2, 3, 4].map(rank => [type, rank] as const))
  const factories: string[][] = runInNewContext(
    [iota, generator, JSON.stringify(shapes) + '.map(([type, rank]) => compileConstructor(type, rank))'].join('\n'),
    Object.create(null), { contextCodeGeneration: { strings: false, wasm: false } },
  )
  const cases = factories.map((parts, index) => {
    const bindings = parts.pop()
    const body = parts.pop()
    if (bindings === undefined || !body) throw new Error(REVIEW)
    return 'case "' + shapes[index].join(':') + '": return (function(' + parts.join(',') + '){\n' + body + '\n})(' + bindings + ');'
  })
  const compiled = [
    'function compileConstructor(dtype, dimension) {',
    '  switch (dtype + ":" + dimension) {', ...cases, '  }',
    '  throw new RangeError("Unsupported cutout tensor type or rank");',
    '}',
  ].join('\n')
  // The embedded lodash root fallback is unreachable in a worker. Keep its global lookup CSP-safe too.
  const result = (source.slice(0, start) + compiled + '\n' + source.slice(end)).replace('Function("return this")()', 'globalThis')
  if (/\b(?:Function|eval)\s*\(/.test(result)) throw new Error(REVIEW)
  return result
}

export function imglyWorkerViews(): Plugin {
  let cutout = false
  let transformed = false
  return {
    name: 'nomi-imgly-worker-views',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0].replace(/\\/g, '/')
      if (file.endsWith('/src/lib/removeBackground.worker.ts')) cutout = true
      if (!cutout || !file.endsWith('/node_modules/@imgly/background-removal/dist/index.mjs')) return null
      const result = precompileImglyViews(code)
      transformed = true
      return { code: result, map: null }
    },
    buildEnd(error) {
      if (!error && cutout && !transformed) this.error(REVIEW)
    },
  }
}
