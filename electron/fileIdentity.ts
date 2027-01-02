import fs from 'node:fs';

/**
 * 「还是不是同一个文件」的唯一判断。只吃 `{ bigint: true }` 的 stat：
 * - Windows 的 ino 是 64 位文件 ID，超过 2^53，用 Number 取会丢低位，相邻两个文件会被当成同一个；
 * - 旧 libuv（<1.51，Node 22.x 常见）在 Windows 上按路径 lstat/stat 的 dev 恒为 0，按句柄 fstat 才是真卷号，
 *   两边 dev 永远对不上；新 libuv（Electron 43 / Node 24）已一致。所以 dev 只在两边都报了非 0 时才比，
 *   ino 永远比。dev 为 0 既不能当「同卷」也不能当「不同卷」的证据，换文件仍由 ino 拦。
 * 来源：libuv/libuv#4698 与 affaan-m/ECC#3041（同一差异）。
 * docs/fixes/2026-10-06-windows-legacy-file-identity.root-cause.json
 */
export function sameFileIdentity(left: fs.BigIntStats, right: Pick<fs.BigIntStats, 'dev' | 'ino'> | undefined): boolean {
  if (!right || left.ino !== right.ino) return false;
  return left.dev === 0n || right.dev === 0n || left.dev === right.dev;
}

/** ino 为 0 = 这个文件系统不给文件编号，sameFileIdentity 会把两个不同的文件认成一个；要靠身份做事的先拒。 */
export function hasFileIdentity(stat: Pick<fs.BigIntStats, 'ino'>): boolean {
  return stat.ino !== 0n;
}

/** 移动前挡跨卷。dev 缺值（见上）不当不同，漏过的真跨卷由 rename 的 EXDEV 兜住。 */
export function mayShareVolume(left: Pick<fs.BigIntStats, 'dev'>, right: Pick<fs.BigIntStats, 'dev'>): boolean {
  return left.dev === 0n || right.dev === 0n || left.dev === right.dev;
}

/** 同一位置的文件是否换过，原子替换即使保留大小和修改时间也要认出来。 */
export function fileVersionStamp(stat: fs.BigIntStats): string {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

/** 不跟随末段链接，只有路径不存在才返回 undefined。 */
export function lstatIfPresent(path: string): fs.BigIntStats | undefined {
  return fs.lstatSync(path, { bigint: true, throwIfNoEntry: false });
}

/** 跟随末段链接认目标实体（整目录链接用），只有路径不存在才返回 undefined。 */
export function statIfPresent(path: string): fs.BigIntStats | undefined {
  return fs.statSync(path, { bigint: true, throwIfNoEntry: false });
}

/** 异步跟随末段链接认目标实体，只有路径不存在才返回 undefined。 */
export async function statIfPresentAsync(path: string): Promise<fs.BigIntStats | undefined> {
  try {
    return await fs.promises.stat(path, { bigint: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/** 异步事务使用相同的“不跟随末段且只忽略不存在”约定。 */
export async function lstatIfPresentAsync(path: string): Promise<fs.BigIntStats | undefined> {
  try {
    return await fs.promises.lstat(path, { bigint: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/** 从已知根往下逐段验，缺目录允许，没有理由跟随链接。 */
export function assertPlainDirectories(...paths: string[]): void {
  for (const path of paths) {
    const entry = lstatIfPresent(path);
    if (entry && !entry.isDirectory()) throw new Error('Expected a directory without links');
  }
}

export function sameFileAtPath(left: fs.BigIntStats, right: fs.BigIntStats | undefined): boolean {
  return !!right && sameFileIdentity(left, right) && !right.isSymbolicLink();
}

/** 父目录由调用方核实。只读已验过身份的普通文件，链接数默认必须是 1。 */
export function readRegularFile(path: string, links = 1): { bytes: Buffer; identity: fs.BigIntStats } | undefined {
  function fail(): never { throw new Error('File identity or content changed'); }
  const linked = lstatIfPresent(path);
  if (!linked) return;
  if (!linked.isFile() || linked.isSymbolicLink() || linked.nlink !== BigInt(links)) fail();
  const fd = fs.openSync(path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    if (!sameFileAtPath(linked, opened) || !opened.isFile() || opened.nlink !== BigInt(links)) fail();
    const bytes = fs.readFileSync(fd);
    const after = fs.fstatSync(fd, { bigint: true });
    if (!sameFileAtPath(opened, after) || after.nlink !== BigInt(links) || after.size !== opened.size
      || after.mtimeMs !== opened.mtimeMs || !sameFileAtPath(after, lstatIfPresent(path))) fail();
    return { bytes, identity: after };
  } finally { fs.closeSync(fd); }
}
