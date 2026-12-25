import equal from 'fast-deep-equal'

/** 存盘文件里的任意 JSON 对象。 */
export type SavedRecord = Record<string, unknown>

/** 可带着「文件原样」在内存里走动的一行；写回时把 unseen 剥掉，只留在原位。 */
export type SavedItem = object & { unseen?: SavedRecord }

/** 文件里的一行。before：这一版读成的样子（读不懂 / 不显示就是 null）；key：读成的那份在内存里的编号。 */
export type SavedRow<T> = { raw: unknown; before: T | null; key: string }

/** 该是列表 / 对象却不是的字段（空串 = 根节点本身）：由项目读取那一层隔离，不当成新版内容。 */
export type SavedFormMalformed = { field: string; raw: unknown }

export const asSavedRecord = (value: unknown): SavedRecord | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as SavedRecord : null

export const asSavedArray = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : []

export const trimmedText = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : ''

/** 文件里有、读成的那份里没有或对不上的内容。空值、写成字符串的数、首尾空格、收进范围的数都不算。 */
export function unseenIn(raw: unknown, read: unknown): unknown[] {
  const [file, known] = [asSavedRecord(raw), asSavedRecord(read)]
  if (file && known) {
    return Object.entries(file).flatMap(([key, value]) =>
      unseenIn(value, known[key]).map((part) => [key, part]),
    )
  }
  const text = typeof raw === 'string' ? raw.trim() : raw
  const empty = text === null || text === undefined || text === '' ||
    (typeof text === 'object' && Object.keys(text).length === 0)
  return empty || equal(text, read) || (typeof read === 'number' && Number.isFinite(Number(text))) ? [] : [raw]
}

/** 递归收集对象里所有字符串 id，用于让这一版新分配的编号避开看不到的内容占着的号。 */
export const idsIn = (value: unknown): string[] =>
  typeof value !== 'object' || !value
    ? []
    : Object.entries(value).flatMap(([key, entry]) =>
        key === 'id' && typeof entry === 'string' ? [entry] : idsIn(entry),
      )

/** 这一版认不出的全部内容排好序连成一串；空串 = 没有。内容不变它就不变，与位置无关。 */
export const formatUnrecognized = (unseen: readonly unknown[]): string =>
  [...new Set(unseen.map((part) => JSON.stringify(part)))].sort().join('\n')

/** 读一个列表只走这里：带着认不出的内容的，文件原样都在这一步挂上，读法自己不用记得。 */
export const readRows = <T extends SavedItem>(
  list: unknown[],
  read: (raw: unknown) => T | null,
  keyOf: (item: T) => string,
): SavedRow<T>[] => list.map((raw) => {
  const item = read(raw)
  const before = item && unseenIn(raw, item).length > 0 ? { ...item, unseen: raw as SavedRecord } : item
  return { raw, before, key: before ? keyOf(before) : '' }
})

/** 三方合并：没改过的照文件原样，改过的写现在的，去掉的去掉，文件里不认识的字段留在原位。force：没改过的也写现在的。 */
export function patchSaved(raw: unknown, before: unknown, now: unknown, force = false): unknown {
  if (!force && equal(before, now)) return raw
  const [file, next, was = {}] = [asSavedRecord(raw), asSavedRecord(now), asSavedRecord(before) ?? undefined]
  if (!file || !next) return now
  const kept = Object.entries(file).flatMap(([key, value]) => {
    if (key in next) return [[key, patchSaved(value, was[key], next[key], force)]]
    return key in was ? [] : [[key, value]]
  })
  const added = Object.entries(next).filter(([key, value]) => !(key in file) && (force || !equal(was[key], value)))
  return Object.fromEntries([...kept, ...added])
}

/** 改过的一行。写完读回来要正好是现在这样；对不上（淡出随长度收放）就把认得的字段全写成现在的。 */
export function writeSavedItem<T extends object>(raw: unknown, item: T, read: (raw: unknown) => T | null): unknown {
  const known = (value: object): SavedRecord => {
    const { unseen: _unseen, ...rest } = value as { unseen?: SavedRecord } & SavedRecord
    return rest
  }
  const [before, now] = [known(read(raw) ?? {}), known(item)]
  const merged = patchSaved(raw, before, now)
  return equal(known(read(merged) ?? {}), now) ? merged : patchSaved(raw, before, now, true)
}

/**
 * 按文件里的行次序写回：读不懂的整行原样，删掉的不写，新加的接在后面。
 * 每样东西照自己身上的原样写，行只管它排第几个：编号、接缝换了也不会丢；删了又在原处新建的，不捡回旧内容。
 */
export function writeRows<T extends object>(
  rows: SavedRow<T>[],
  items: readonly T[],
  read: (raw: unknown) => T | null,
  keyOf: (item: T) => string,
): unknown[] {
  const unseenOf = (item: T): SavedRecord | undefined => (item as { unseen?: SavedRecord }).unseen
  const added = [...items]
  const write = (item: T, raw: unknown = unseenOf(item)) => raw ? writeSavedItem(raw, item, read) : item
  const written = rows.flatMap(({ raw, before, key }) => {
    if (!before) return [raw]
    const own = added.findIndex((item) => keyOf(item) === key)
    const at = own < 0 ? added.findIndex((item) => {
      const unseen = unseenOf(item)
      return Boolean(unseen && equal(unseen, raw))
    }) : own
    return at < 0 ? [] : added.splice(at, 1).map((item) => write(item, unseenOf(item) ?? (unseenOf(before) ? undefined : raw)))
  })
  return [...written, ...added.map((item) => write(item))]
}

/** 文件里那个字段不是列表，这一版又没往里放东西：照原样。 */
export const orMalformed = (written: unknown[], saved: unknown, empty = written.length === 0): unknown[] =>
  empty && saved && !Array.isArray(saved) ? saved as unknown[] : written
