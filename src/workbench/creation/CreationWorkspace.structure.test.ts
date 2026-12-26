import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const stripComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const read = (file: string): string => stripComments(readFileSync(resolve(process.cwd(), file), 'utf8'))

describe('Creation workspace script entry', () => {
  it('keeps the script editor as the creation source of truth', () => {
    const source = read('src/workbench/creation/CreationWorkspace.tsx')
    expect(source).toContain('<WorkbenchEditor assistantOpen={Boolean(agentDockRef && !aiCollapsed)} />')
    expect(source).not.toContain('StoryboardPlanCard')
    expect(source).toContain('data-creation-surface="source"')
    expect(source).not.toContain('setWorkspaceMode(\'storyboard\')')
    // 资源树归 WorkbenchShell（跨 creation/storyboard 常驻），创作区不再自带一棵。
    expect(source).not.toContain('DocumentListSidebar')
  })
})
