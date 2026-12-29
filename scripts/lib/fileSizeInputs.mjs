/** 受检目录的唯一真源：保留 src / electron / scripts，只扩不缩。 */
export const SCAN_DIRS = Object.freeze(['src', 'electron', 'scripts'])

const SOURCE_RE = /\.(?:[jt]sx?|[mc][jt]s)$/
const TEST_RE = /\.(?:test|node-test)\.(?:[jt]sx?|[mc][jt]s)$/

const inDirs = (file, dirs) => dirs.some((dir) => file === dir || file.startsWith(`${dir}/`))

export function isScannedSourceFile(file) {
  return (
    inDirs(file, SCAN_DIRS) &&
    SOURCE_RE.test(file) &&
    !TEST_RE.test(file) &&
    !/\.d\.(?:ts|[mc]ts)$/.test(file) &&
    !/\.generated\.[^/]+$/.test(file) &&
    !/^src\/i18n\/(locales\/.*|resources)\.ts$/.test(file)
  )
}
