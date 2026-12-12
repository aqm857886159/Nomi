/**
 * 项目身份的唯一解析处：只认**显式**项目——MCP 路是已校验的 lease，应用内 Surface 端口是
 * coordinator 按已验证 binding 下发的 projectId。没有「回退到 GUI 当前项目」这一支：
 * 需要当前项目的调用者必须在动作起点经 withProjectAction 签发，再把它显式传进来。
 */
export function requireCapabilityProjectId(explicitProjectId: unknown, missingProjectMessage: string): string {
  const projectId = typeof explicitProjectId === 'string' ? explicitProjectId.trim() : ''
  if (!projectId) throw new Error(missingProjectMessage)
  return projectId
}
