import { skillResourceUri, skillFileMimeType, type SkillSummaryFrame } from './mcpSkillResources'

export function buildSkillResources(skills: readonly SkillSummaryFrame[]): Array<Record<string, string>> {
  return skills.flatMap(skill => {
    const uri = skillResourceUri(skill)
    return uri ? [{ uri, name: skill.name, description: skill.description, mimeType: skillFileMimeType('SKILL.md') }] : []
  })
}

export function buildSkillPrompts(skills: readonly SkillSummaryFrame[]): Array<Record<string, unknown>> {
  return skills.map((skill) => ({
    name: skill.directoryName,
    title: skill.name,
    description: skill.description,
    arguments: [
      { name: 'packageVersion', description: 'Package version from prompt metadata.', required: false },
      { name: 'contentHash', description: 'Content hash from prompt metadata.', required: false },
    ],
    _meta: { packageVersion: skill.packageVersion, contentHash: skill.contentHash },
  }))
}
