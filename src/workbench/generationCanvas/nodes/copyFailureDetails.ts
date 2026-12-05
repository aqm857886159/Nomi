/** 把原始错误全文放进剪贴板（「复制详情」按钮与失败卡收起后的「⋯」菜单项共用这一份）。 */
export async function copyFailureDetails(raw: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(raw)
    return true
  } catch {
    return false /* read-only env */
  }
}
