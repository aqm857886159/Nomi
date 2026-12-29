import { expect, it, vi } from 'vitest'
import { collectDroppedFiles, type DirEntryLike } from './assetFileDropIntake'

function folder(name: string, ...pages: DirEntryLike[][]): DirEntryLike {
  return {
    name, isDirectory: true, isFile: false,
    createReader: () => ({ readEntries: (ok) => ok(pages.shift() ?? []) }),
  }
}

function media(name: string, webkitRelativePath = '') {
  return { name, webkitRelativePath, text: vi.fn(), arrayBuffer: vi.fn() } as unknown as File
}

const leaf = (file: File): DirEntryLike => ({
  name: file.name, isDirectory: false, isFile: true, file: (ok) => ok(file),
})

it('松手时取全条目，保留原文件和相对路径，翻完每一页，自然排序，坏文件不连累其他文件', async () => {
  const single = media('散件.mov')
  const second = media('镜头2.mp4')
  const bad = leaf(media('坏.mov'))
  bad.file = (_ok, fail) => fail(new Error('unreadable'))
  const sub = folder('A', [leaf(media('镜头10.mp4')), bad], [leaf(second)], [leaf(media('镜头1.mp4'))])
  const root = folder('客户', [sub], [folder('B', [leaf(media('镜头2.mp4'))])])
  const plain = vi.fn(() => single)
  const source = {
    items: [
      { kind: 'file', webkitGetAsEntry: () => root },
      { kind: 'string', getAsFile: () => single },
      { kind: 'file', webkitGetAsEntry: () => leaf(single), getAsFile: plain },
    ],
    files: [media('客户'), single],
  } as unknown as DataTransfer
  const reading = collectDroppedFiles(source)
  expect(plain).toHaveBeenCalledTimes(1)
  const { files, skipped } = await reading
  expect(files.filter(row => row.relativePath.startsWith('客户/')).map(row => row.relativePath)).toEqual([
    '客户/A/镜头1.mp4', '客户/A/镜头2.mp4', '客户/A/镜头10.mp4', '客户/B/镜头2.mp4',
  ])
  expect(files).toHaveLength(5)
  expect(files.find(row => row.relativePath === '散件.mov')?.file).toBe(single)
  expect(files.find(row => row.relativePath === '客户/A/镜头2.mp4')?.file).toBe(second)
  expect(second.text).not.toHaveBeenCalled()
  expect(second.arrayBuffer).not.toHaveBeenCalled()
  expect(skipped).toEqual(['客户/A/坏.mov'])
  const picked = [media('10.wav', '声音/10.wav'), media('2.wav', '声音/2.wav')]
  expect((await collectDroppedFiles(picked)).files.map(row => row.relativePath)).toEqual(['声音/2.wav', '声音/10.wav'])
  const plainDrop = { files: [single] } as unknown as DataTransfer
  expect((await collectDroppedFiles(plainDrop)).files[0]?.file).toBe(single)
})

it('读目录仍在等待时能立即取消，迟到的回调不继续打开文件', async () => {
  const controller = new AbortController()
  const root = folder('客户')
  const pending = new Promise<(entries: DirEntryLike[]) => void>((resolve) => {
    root.createReader = () => ({ readEntries: (ok) => resolve(ok) })
  })
  const source = { items: [{ kind: 'file', webkitGetAsEntry: () => root }] } as unknown as DataTransfer
  const reading = collectDroppedFiles(source, controller.signal)
  const done = await pending
  const reason = new Error('cancelled')
  controller.abort(reason)
  await expect(reading).rejects.toBe(reason)
  const next = vi.fn()
  done([{ ...leaf(media('late.mov')), file: next }])
  expect(next).not.toHaveBeenCalled()
})

const drag = (...folders: DirEntryLike[]) => ({
  items: folders.map(root => ({ kind: 'file', webkitGetAsEntry: () => root })),
}) as unknown as DataTransfer

it('stops a repeated subtree before reopening it and bounds fresh aliases on every level', async () => {
  const repeated = folder('shared', [leaf(media('take.mp4'))])
  const reader = vi.spyOn(repeated, 'createReader')
  await expect(collectDroppedFiles(drag(folder('A', [repeated]), folder('B', [repeated])))).rejects.toThrow()
  expect(reader).toHaveBeenCalledOnce()

  const opened = vi.fn((ok: (file: File) => void) => ok(media('too-far.mp4')))
  let fresh = folder('end', [{ ...leaf(media('too-far.mp4')), file: opened }])
  // A finite chain keeps the old implementation safe to test even when every alias is a fresh object.
  for (let n = 0; n < 32; n++) fresh = folder('alias', [fresh])
  await expect(collectDroppedFiles(drag(fresh))).rejects.toThrow()
  expect(opened).not.toHaveBeenCalled()
})

it('counts hidden entries, empty directories and every page across roots without merging same-name folders', async () => {
  const a = media('1.mp4'), b = media('1.mp4')
  const ignored = vi.fn()
  const metadata = { ...leaf(media('.DS_Store')), file: (ok: (file: File) => void) => { ignored(); ok(media('.DS_Store')) } }
  const hidden = { ...folder('__MACOSX'), createReader: ignored }
  const good = await collectDroppedFiles(drag(
    folder('shoot', [metadata, hidden], [leaf(a)]),
    folder('shoot', [leaf(media('._1.mp4')), leaf(b)]),
  ))
  expect(good).toEqual({ files: [{ file: a, relativePath: 'shoot/1.mp4' }, { file: b, relativePath: 'shoot/1.mp4' }], skipped: [] })
  expect(ignored).not.toHaveBeenCalled()
  const take = media('1.mp4', 'shoot/1.mp4')
  expect(await collectDroppedFiles([take, media('.DS_Store', 'shoot/.DS_Store'), media('1.mp4', 'shoot/__MACOSX/1.mp4'), media('._1.mp4')]))
    .toEqual({ files: [{ file: take, relativePath: 'shoot/1.mp4' }], skipped: [] })

  const padding = Array.from({ length: 1_997 }, () => metadata)
  const scan = (extra: DirEntryLike[]) => collectDroppedFiles(drag(folder('A', padding), folder('B', [folder('empty')], extra)))
  expect(await scan([])).toEqual({ files: [], skipped: [] })
  await expect(scan([leaf(media('over.mp4'))])).rejects.toThrow()
  await expect(collectDroppedFiles(Array.from({ length: 2_001 }, () => take))).rejects.toThrow()
})
