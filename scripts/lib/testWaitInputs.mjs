// One definition for the draft selector and the full CI scanner. Git paths
// use forward slashes even when the hook is running on Windows.
export function isWaitTestPath(file) {
  const rel = file.replaceAll('\\', '/')
  return /^(?:src|electron|evals|scripts|tests)\//.test(rel)
    && !/(^|\/)(?:node_modules|dist|dist-electron)(?:\/|$)/.test(rel)
    && /\.(?:[cm]?[jt]sx?)$/.test(rel)
    && (rel.startsWith('tests/') || /\.(?:test|spec|node-test|walk|e2e)\./.test(rel.split('/').at(-1)) || rel.includes('sweep'))
}
