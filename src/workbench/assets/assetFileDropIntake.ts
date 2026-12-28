/** 只接浏览器交来的文件。相对名称用于显示和排序，不能拿它拼磁盘路径。 */
export type DirEntryLike = {
  isFile: boolean
  isDirectory: boolean
  name: string
  file?: (ok: (file: File) => void, fail: (error: unknown) => void) => void
  createReader?: () => { readEntries: (ok: (entries: DirEntryLike[]) => void, fail: (error: unknown) => void) => void }
}

type DropSource = Pick<DataTransfer, 'items' | 'files'> | ArrayLike<File>
type DropFiles = { files: Array<{ file: File; relativePath: string }>; skipped: string[] }
type FolderOptions = {
  signal?: AbortSignal
  prefix?: string
  limit?: number
  take?: (entry: DirEntryLike, relativePath: string, depth: number) => 'read' | 'skip' | 'ignore'
}

// 浏览器的回调不能撤回。取消就停止等待，未能读取的条目由调用方留下名字。
async function readEntry<T>(
  begin: (ok: (value: T) => void, fail: (error: unknown) => void) => void,
  signal?: AbortSignal,
): Promise<T | undefined> {
  signal?.throwIfAborted()
  let stop: (() => void) | undefined
  try {
    return await new Promise<T>((resolve, reject) => {
      stop = () => reject(signal?.reason)
      signal?.addEventListener('abort', stop, { once: true })
      begin(resolve, reject)
    })
  } catch {
    signal?.throwIfAborted()
    return undefined
  } finally {
    if (stop) signal?.removeEventListener('abort', stop)
  }
}

function openFile(entry: DirEntryLike, signal?: AbortSignal) {
  return entry.isFile && entry.file ? readEntry<File>((ok, fail) => entry.file!(ok, fail), signal) : undefined
}

/** 松手事件结束前取完所有浏览器句柄。目录也可能出现在 files 里，不能再当普通文件收一次。 */
export async function takeDropItems(source: DropSource, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const folders: DirEntryLike[] = []
  const skipped: string[] = []
  if ('length' in source) return { folders, files: Array.from(source), skipped }
  const available = Array.from(source.files ?? [])
  const items = Array.from(source.items ?? []).filter(item => item.kind === 'file')
  if (!items.length) return { folders, files: available, skipped }
  const files: File[] = []
  const pending: DirEntryLike[] = []
  for (const [index, item] of items.entries()) {
    const paired = available.length === items.length ? available[index] : undefined
    let entry: DirEntryLike | null = null
    try {
      entry = item.webkitGetAsEntry?.() ?? null
      if (entry?.isDirectory) {
        folders.push(entry)
        continue
      }
      const file = item.getAsFile?.() ?? paired
      if (file) files.push(file)
      else if (entry) pending.push(entry)
    } catch {
      const name = entry?.name ?? paired?.name
      if (name) skipped.push(name)
    }
  }
  for (const entry of pending) {
    const file = await openFile(entry, signal)
    if (file) files.push(file)
    else skipped.push(entry.name)
  }
  return { folders, files, skipped }
}

/** 同一个 reader 按批读到空。技能在打开文件前筛掉不收的路径；媒体只取 File，不读取内容。 */
export async function collectDropFolder(root: DirEntryLike, options: FolderOptions = {}): Promise<DropFiles> {
  const files: DropFiles['files'] = []
  const skipped: string[] = []
  const { signal, limit = Infinity, take } = options

  async function visit(dir: DirEntryLike, prefix: string, depth: number): Promise<void> {
    signal?.throwIfAborted()
    let reader
    try {
      reader = dir.createReader?.()
    } catch {
      skipped.push(prefix || dir.name)
      return
    }
    if (!reader) {
      skipped.push(prefix || dir.name)
      return
    }
    let seen = 0
    while (seen < limit && files.length + skipped.length < limit) {
      const batch = await readEntry<DirEntryLike[]>((ok, fail) => reader.readEntries(ok, fail), signal)
      if (!batch) {
        skipped.push(prefix || dir.name)
        return
      }
      if (!batch.length) return
      for (const entry of batch) {
        if (++seen > limit || files.length + skipped.length >= limit) return
        const path = prefix ? `${prefix}/${entry.name}` : entry.name
        const action = take?.(entry, path, depth)
        if (action === 'ignore') continue
        if (action === 'skip') skipped.push(path)
        else if (entry.isDirectory) await visit(entry, path, depth + 1)
        else {
          const file = await openFile(entry, signal)
          if (file) files.push({ file, relativePath: path })
          else skipped.push(path)
        }
      }
    }
  }

  await visit(root, options.prefix ?? '', 1)
  signal?.throwIfAborted()
  return { files, skipped }
}

const byName = new Intl.Collator(undefined, { numeric: true })

export async function collectDroppedFiles(source: DropSource, signal?: AbortSignal): Promise<DropFiles> {
  const { folders, files: plain, skipped } = await takeDropItems(source, signal)
  const files = plain.map(file => ({ file, relativePath: file.webkitRelativePath || file.name }))
  for (const folder of folders) {
    const group = await collectDropFolder(folder, { prefix: folder.name, signal })
    for (const row of group.files) files.push(row)
    for (const name of group.skipped) skipped.push(name)
  }
  signal?.throwIfAborted()
  files.sort((a, b) => byName.compare(a.relativePath, b.relativePath))
  return { files, skipped: skipped.sort(byName.compare) }
}
