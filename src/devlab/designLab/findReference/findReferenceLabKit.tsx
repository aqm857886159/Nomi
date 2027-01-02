import React, { type JSX } from 'react'
import { AssetLibraryContent } from '../../../workbench/assets/AssetLibraryPanel'
import StoryboardAnchorZone from '../../../workbench/creation/storyboard/anchorZone/StoryboardAnchorZone'
import type { CharacterLibraryRequest, CharacterLibraryResponse } from '../../../../electron/shared/contracts/characterLibrary'
import type { DesktopBridge } from '../../../desktop/bridge'
import { LAB_IMAGE_MODELS, NOOP, STILL_PORTRAIT } from '../storyboard/storyboardFixtures'
import { DEFAULT_REFERENCE_FILTERS } from '../../../workbench/assets/referenceFilters'
import { FindReferencePanel } from '../../../workbench/assets/FindReferencePanel'
import { buildSearchResult } from '../../../../electron/connectors/referenceSearch'
import douyin from '../../../../electron/connectors/__fixtures__/douyin-search.json'
import xhs from '../../../../electron/connectors/__fixtures__/xhs-search.json'
import tiktok from '../../../../electron/connectors/__fixtures__/tiktok-ads-search.json'
import { REFERENCE_PLATFORMS, type ReferencePlatform, type ReferenceSearchQuery } from '../../../../electron/shared/contracts/referenceSearch'

// Existing captured provider responses go through the production normalizers.
// Signed remote covers are omitted: baselines exercise layout, never the network.
const fixtures = { douyin, xhs, tiktok }

function installBridge(empty: boolean): void {
  ;(window as unknown as { nomiDesktop: unknown }).nomiDesktop = {
    connector: { tikhub: {
      keyStatus: async () => ({ status: 'ok', hasKey: true }),
      searchReferences: async ({ platform, keyword, effectiveKeyword }: ReferenceSearchQuery) => {
        const result = buildSearchResult(platform, fixtures[platform], keyword, effectiveKeyword ?? keyword)
        return {
          ...result,
          items: empty ? [] : result.items.slice(0, 3).map((item) => ({ ...item, coverUrl: '' })),
          hasMore: false,
        }
      },
      importReference: async () => ({ assetId: 'lab-reference' }),
    } },
  }
}

function SearchStage({ platform }: { platform: ReferencePlatform }): JSX.Element {
  const [filters, setFilters] = React.useState({ ...DEFAULT_REFERENCE_FILTERS, platform })
  const ref = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const input = ref.current?.querySelector('input')
    if (!input) return
    const type = (field: HTMLInputElement, word: string) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, word)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }
    type(input, '护肤精华')
    let frame = requestAnimationFrame(() => {
      const english = ref.current?.querySelector<HTMLInputElement>('[data-reference-english]')
      if (english) type(english, 'skincare serum')
      frame = requestAnimationFrame(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    })
    return () => cancelAnimationFrame(frame)
  }, [platform])
  return <div ref={ref} className="w-full">
    <FindReferencePanel projectId={'lab-reference-' + platform} filters={filters} onFiltersChange={setFilters}
      onShareLink={() => undefined} onImported={() => undefined} onNeedKey={() => undefined} />
  </div>
}

/** Real product components and real search event; this is a specimen, not a live-provider receipt. */
export function FindReferenceStage({ emptyEntry = false, allPlatforms = false, emptyResults = false }: { emptyEntry?: boolean; allPlatforms?: boolean; emptyResults?: boolean }): JSX.Element {
  React.useMemo(() => installBridge(emptyResults), [emptyResults])
  return <div data-design-lab-stage="find-reference" className="flex overflow-hidden rounded-nomi border border-nomi-line bg-nomi-paper"
    style={{ width: allPlatforms ? 1260 : 420, minHeight: allPlatforms ? 620 : 520 }}>
    {emptyEntry ? <AssetLibraryContent projectId={null} />
      : allPlatforms ? <>{REFERENCE_PLATFORMS.map((platform) => <SearchStage key={platform} platform={platform} />)}</>
      : <SearchStage platform={emptyResults ? 'tiktok' : 'douyin'} />}
  </div>
}


const characterFixture = {
  id: 'sample-character',
  name: 'Sample character',
  attribution: 'Design Lab fixture',
  tags: [],
  fingerprint: '1'.repeat(24),
}

export function CharacterLibraryStage({ preview = false }: { preview?: boolean }): JSX.Element {
  const mount = React.useRef<HTMLDivElement>(null)
  React.useMemo(() => {
    // Only the asset bridge is supplied. Placement cannot write to a project in the lab.
    const characters = async (request: CharacterLibraryRequest): Promise<CharacterLibraryResponse> => {
      switch (request.action) {
        case 'list': return preview ? { status: 'catalog', catalog: { revision: 'fixture', characters: [characterFixture] } } : { status: 'unavailable' }
        case 'preview': return { status: 'preview', src: STILL_PORTRAIT }
        default: return { status: 'cancelled' }
      }
    }
    window.nomiDesktop = { assets: { characters } } as DesktopBridge
  }, [preview])
  React.useEffect(() => {
    const stage = mount.current
    if (!preview || !stage) return
    const observer = new MutationObserver(() => {
      const tile = stage.querySelector<HTMLButtonElement>('[data-character-id="sample-character"]')
      if (!tile) return
      observer.disconnect()
      tile.click()
    })
    observer.observe(stage, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [preview])

  return (
    <div ref={mount} data-design-lab-stage="character-library" className="flex items-start gap-3 bg-nomi-paper p-3" style={{ width: 1100, minHeight: 650 }}>
      <div className="flex shrink-0 overflow-hidden rounded-nomi border border-nomi-line" style={{ width: 420, height: 600 }}>
        <AssetLibraryContent projectId="design-lab-character" initialSource="characters" className="w-full" />
      </div>
      <div className="min-w-0 flex-1">
        <StoryboardAnchorZone cards={[]} aspect="16:9" imageModelOptions={LAB_IMAGE_MODELS}
          onUpdateAnchor={NOOP} onChangeKind={NOOP} onRemoveAnchor={NOOP} onGenerateAnchor={NOOP}
          onRegenerateAnchor={NOOP} onToggleFrozenAnchor={NOOP} onAddAnchor={NOOP} />
      </div>
    </div>
  )
}
