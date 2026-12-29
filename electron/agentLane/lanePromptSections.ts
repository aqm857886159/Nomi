// Agent lane · 系统提示词的唯一拼接点。
//
// **这里不收工具**：一个工具的事只写在它自己的说明里（进请求的工具表，每次都带），身份里只写跨工具的规则。
// 以前这里还照 pi 的样子渲染 `Available tools` 菜单和 `Guidelines`，于是每个工具的第一句话模型都读两遍；
// 拿不到工具，就拼不出第二遍。pi 给了自己的身份（`customPrompt`）时也不渲染那两段。
//
// `skillSection` 是 `<available_skills>` 那一段（`laneSkillIndex.mts` 用 pi 的 `formatSkillsForPrompt`
// 渲染的原文），没有技能时是空串。**必填**：可选意味着某条装配路径能忘了传，而症状是模型看不见任何技能、
// 不报错，只会每次从零编一遍。
export function composeLaneSystemPrompt(identityPrompt: string, skillSection: string): string {
  return `${[identityPrompt.trimEnd(), skillSection.trim()].filter(Boolean).join("\n\n")}\n`;
}
