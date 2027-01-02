import type {
  CharacterCard, CharacterImages, CharacterLibraryResponse,
} from '../../../electron/shared/contracts/characterLibrary'
import { CHARACTER_IMAGES } from '../../../electron/shared/contracts/characterLibrary'
import { getDesktopBridge } from '../../desktop/bridge'
import { parseNomiLocalAssetUrl } from '../../media/nomiLocalAssetUrl'
import { selectActiveStoryboardDesign } from '../creation/storyboard/activeStoryboardDesign'
import { withProjectAction } from '../project/projectCanvasReadSurface'
import { useWorkbenchStore } from '../workbenchStore'
import { addLibraryCharacter, type CharacterAnchorStatus } from './characterLibraryAnchor'

export type CharacterPlacementStatus = Exclude<CharacterLibraryResponse['status'], 'catalog' | 'preview' | 'imported'>
  | CharacterAnchorStatus | 'no-storyboard'

export async function placeLibraryCharacter(revision: string, character: CharacterCard, labels: CharacterImages<string>): Promise<CharacterPlacementStatus> {
  const library = getDesktopBridge()?.assets?.characters
  if (!library) return 'unavailable'
  return withProjectAction<Promise<CharacterPlacementStatus>>(async project => {
    const state = useWorkbenchStore.getState()
    const documentId = state.activeDocumentId
    const target = selectActiveStoryboardDesign(state)
    if (!documentId) return 'no-storyboard'
    const result = await library({ action: 'import', revision, id: character.id, projectBinding: project.binding })
    if (result.status === 'catalog' || result.status === 'preview') return 'failed'
    if (result.status !== 'imported') return result.status
    project.assertCurrent()
    const urls = CHARACTER_IMAGES.map(role => result.images[role])
    if (new Set(urls).size !== CHARACTER_IMAGES.length || !urls.every(url => {
      const asset = parseNomiLocalAssetUrl(url)
      return asset?.projectId === project.binding.projectId && asset.relativePath.startsWith('assets/imported/')
    })) return 'failed'
    const latest = useWorkbenchStore.getState()
    if (latest.activeDocumentId !== documentId || selectActiveStoryboardDesign(latest)?.id !== target?.id) return 'cancelled'
    const design = target ?? latest.addStoryboardDesign({ initiator: 'user', documentId })
    if (!design) return 'no-storyboard'
    const outcome: { status: CharacterPlacementStatus } = { status: 'failed' }
    const landed = latest.editStoryboardPlan({ documentId, designId: design.id }, plan => {
      const next = addLibraryCharacter(plan, character, result.images, labels)
      outcome.status = next.status
      return next.plan
    })
    if (outcome.status === 'already-added' || outcome.status === 'already-edited') return outcome.status
    return landed ? outcome.status : 'failed'
  }, async () => 'no-storyboard')
}
