import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (relative: string): string => fs.readFileSync(path.join(process.cwd(), relative), 'utf8')

describe('project card double-click and recency commit boundary (#250)', () => {
  it('ProjectLibraryPage never records project recency on click before opening succeeds', () => {
    const library = read('src/workbench/library/ProjectLibraryPage.tsx')
    expect(library).not.toContain('markLibraryUsed')
  })

  it('NomiStudioApp latches duplicate openProject clicks for the same project without blocking hydrateProject superseding', () => {
    const app = read('src/workbench/NomiStudioApp.tsx')

    // Ref is declared beside the hydration lifecycle refs.
    expect(app).toContain('const openingProjectIdRef = React.useRef<string | null>(null)')

    // openProject ignores a duplicate click while the same project is already opening,
    // before touching workspace mode or starting a second hydrateProject call.
    const openProjectBlock = app.slice(
      app.indexOf('const openProject = React.useCallback('),
      app.indexOf('useProjectNotificationTarget('),
    )
    const guardIndex = openProjectBlock.indexOf('if (openingProjectIdRef.current === projectId) return')
    const hydrateCallIndex = openProjectBlock.indexOf('hydrateProject(projectId, { workspaceMode })')
    expect(guardIndex).toBeGreaterThan(-1)
    expect(hydrateCallIndex).toBeGreaterThan(guardIndex)
    // 切页在 hydrateProject 里、拿到条子以后（projectExit.contract.test 守着），这里不许先切。
    expect(openProjectBlock).not.toContain('setWorkspaceMode(')

    // Notifications and external switches call hydrateProject directly, so they can still supersede.
    expect(app).toContain('useProjectNotificationTarget({ activeProjectId: activeProjectIdRef, isHydrating: hydratingProjectRef, hydrateProject })')

    const hydrateBlock = app.slice(
      app.indexOf('const hydrateProject = React.useCallback('),
      app.indexOf('[ensureProjectPersistenceService, navigate, projectSurface'),
    )
    expect(hydrateBlock).not.toContain('if (openingProjectIdRef.current === projectId) return')
  })

  it('NomiStudioApp marks project recency only after surfaceEpoch.assertCurrent() and clears the latch only for the matching sequence', () => {
    const app = read('src/workbench/NomiStudioApp.tsx')
    const hydrateBlock = app.slice(
      app.indexOf('const hydrateProject = React.useCallback('),
      app.indexOf('[ensureProjectPersistenceService, navigate, projectSurface'),
    )

    // Tracks the in-flight project id synchronously with hydrationSequence.
    const seqIndex = hydrateBlock.indexOf('const hydrationSequence = ++hydrationSequenceRef.current')
    const hydratingIndex = hydrateBlock.indexOf('hydratingProjectRef.current = true')
    const openingIdIndex = hydrateBlock.indexOf('openingProjectIdRef.current = projectId')
    expect(seqIndex).toBeGreaterThan(-1)
    expect(hydratingIndex).toBeGreaterThan(seqIndex)
    expect(openingIdIndex).toBeGreaterThan(hydratingIndex)

    // Records recency strictly after commitCanvasRead + agent lane open + surfaceEpoch.assertCurrent(),
    // and never on superseded/aborted/failed opens (markLibraryUsed appears exactly once in hydrateProject).
    const markToken = "markLibraryUsed('project', hydrated.id)"
    const markIndex = hydrateBlock.indexOf(markToken)
    const lastAssertBeforeStudio = hydrateBlock.lastIndexOf('surfaceEpoch.assertCurrent()', hydrateBlock.indexOf("setView('studio')"))
    const setStudioIndex = hydrateBlock.indexOf("setView('studio')")
    expect(markIndex).toBeGreaterThan(-1)
    expect(hydrateBlock.indexOf(markToken, markIndex + 1)).toBe(-1)
    expect(hydrateBlock.indexOf('markLibraryUsed(')).toBe(markIndex)
    expect(lastAssertBeforeStudio).toBeGreaterThan(-1)
    expect(markIndex).toBeGreaterThan(lastAssertBeforeStudio)
    expect(setStudioIndex).toBeGreaterThan(markIndex)

    // finally clears both refs only when this invocation is still the active hydration sequence.
    const finallyBlock = hydrateBlock.slice(hydrateBlock.indexOf('} finally {'))
    const sequenceGuard = finallyBlock.indexOf('if (hydrationSequenceRef.current === hydrationSequence)')
    const clearHydrating = finallyBlock.indexOf('hydratingProjectRef.current = false')
    const clearOpeningId = finallyBlock.indexOf('openingProjectIdRef.current = null')
    expect(sequenceGuard).toBeGreaterThan(-1)
    expect(clearHydrating).toBeGreaterThan(sequenceGuard)
    expect(clearOpeningId).toBeGreaterThan(sequenceGuard)
    expect(finallyBlock.slice(sequenceGuard, finallyBlock.indexOf('}', sequenceGuard) + 1)).toContain('openingProjectIdRef.current = null')
  })
})
