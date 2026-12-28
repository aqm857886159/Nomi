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
export type DropEntryBudget = { remaining: number }
type FolderOptions = {
  signal?: AbortSignal
  prefix?: string
  budget?: DropEntryBudget
  take?: (entry: DirEntryLike, relativePath: string, depth: number) => 'read' | 'skip' | 'ignore'
}

// 一次清单对齐项目文件枚举量级，目录和读不到的项也占预算。软链每层可能返回新句柄，另限活跃 reader 深度。
export const MAX_DROP_ENTRIES = 2_000
const MAX_FOLDER_DEPTH = 32

export class DropScanLimitError extends Error {
  constructor() { super('drop_scan_limit') }
}

function finderMetadata(name: string) {
  return name === '.DS_Store' || name === '__MACOSX' || name.startsWith('._')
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

/** 在复制浏览器列表和打开首个句柄前限住整批。items 与 files 可能是同一批文件的两种表示。 */
export function dropItemCount(source: DropSource) {
  return 'length' in source ? source.length : Math.max(source.items?.length ?? 0, source.files?.length ?? 0)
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
export function collectDropFolder(root: DirEntryLike, options: FolderOptions = {}): Promise<DropFiles> {
  return collectFolders([root], { prefix: '', ...options })
}

async function collectFolders(roots: DirEntryLike[], options: FolderOptions): Promise<DropFiles> {
  const files: DropFiles['files'] = []
  const skipped: string[] = []
  const { signal, take, budget = { remaining: MAX_DROP_ENTRIES } } = options
  const visited = new WeakSet<DirEntryLike>()

  async function visit(dir: DirEntryLike, prefix: string, depth: number): Promise<void> {
    signal?.throwIfAborted()
    if (depth > MAX_FOLDER_DEPTH || visited.has(dir)) throw new DropScanLimitError()
    visited.add(dir)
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
    // 同一目录跨页重复给出同名子目录时，浏览器也可能换一份句柄。不同根同名不能合并。
    const children = new Set<string>()
    for (;;) {
      const batch = await readEntry<DirEntryLike[]>((ok, fail) => reader.readEntries(ok, fail), signal)
      if (!batch) {
        skipped.push(prefix || dir.name)
        return
      }
      if (!batch.length) return
      // 必须拿到空页才算完成。到达上限后仍读一次，区分刚好装下和丢了尾页。
      budget.remaining = Math.min(MAX_DROP_ENTRIES, budget.remaining) - batch.length
      if (budget.remaining < 0) throw new DropScanLimitError()
      for (const entry of batch) {
        signal?.throwIfAborted()
        const path = prefix ? `${prefix}/${entry.name}` : entry.name
        const action = take?.(entry, path, depth)
        if (action === 'ignore') continue
        if (action === 'skip') skipped.push(path)
        else if (entry.isDirectory) {
          if (children.has(entry.name)) throw new DropScanLimitError()
          children.add(entry.name)
          await visit(entry, path, depth + 1)
        } else {
          const file = await openFile(entry, signal)
          if (file) files.push({ file, relativePath: path })
          else skipped.push(path)
        }
      }
    }
  }

  for (const root of roots) await visit(root, options.prefix ?? root.name, 1)
  signal?.throwIfAborted()
  return { files, skipped }
}

const byName = new Intl.Collator(undefined, { numeric: true })

export async function collectDroppedFiles(source: DropSource, signal?: AbortSignal): Promise<DropFiles> {
  signal?.throwIfAborted()
  if (dropItemCount(source) > MAX_DROP_ENTRIES) throw new DropScanLimitError()
  const { folders, files: plain, skipped } = await takeDropItems(source, signal)
  const files: DropFiles['files'] = []
  for (const file of plain) {
    const relativePath = file.webkitRelativePath || file.name
    const parts = relativePath.split('/', MAX_FOLDER_DEPTH + 2)
    if (parts.length > MAX_FOLDER_DEPTH + 1) throw new DropScanLimitError()
    if (!parts.some(finderMetadata)) files.push({ file, relativePath })
  }
  const group = await collectFolders(folders.filter(folder => !finderMetadata(folder.name)), {
    signal,
    budget: { remaining: MAX_DROP_ENTRIES - folders.length - plain.length - skipped.length },
    take: entry => finderMetadata(entry.name) ? 'ignore' : 'read',
  })
  files.push(...group.files)
  skipped.push(...group.skipped)
  signal?.throwIfAborted()
  files.sort((a, b) => byName.compare(a.relativePath, b.relativePath))
  return { files, skipped: skipped.sort(byName.compare) }
}
