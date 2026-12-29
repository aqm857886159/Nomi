import { describe, expect, it } from 'vitest'

import { countAccentWhitePrimaries, countLightTextOnSoftHover, countTextWhiteInSource } from './lib/primaryColorScan.mjs'

describe('primary color scan', () => {
  it('counts text-white in production source and ignores comments', () => {
    expect(countTextWhiteInSource('className="text-white"\n// text-white\n/* text-white */\ntext-white')).toBe(2)
  })

  it('catches an accent background paired with white text', () => {
    expect(countAccentWhitePrimaries('className="bg-nomi-accent text-white"')).toBe(1)
    expect(countAccentWhitePrimaries('className="bg-nomi-ink text-nomi-paper hover:bg-nomi-accent"')).toBe(0)
    expect(countAccentWhitePrimaries('// bg-nomi-accent text-white')).toBe(0)
  })

  it('catches light text paired with -soft interactive backgrounds', () => {
    expect(
      countLightTextOnSoftHover(
        'className="shrink-0 whitespace-nowrap text-nomi-paper border-0 bg-workbench-danger hover:bg-workbench-danger-soft"',
      ),
    ).toBe(1)
    expect(countLightTextOnSoftHover('className="text-white hover:enabled:bg-nomi-danger-soft"')).toBe(1)
    expect(countLightTextOnSoftHover('className="text-nomi-paper focus-visible:bg-workbench-warning-soft"')).toBe(1)
    expect(countLightTextOnSoftHover('// text-nomi-paper hover:bg-workbench-danger-soft')).toBe(0)
    expect(countLightTextOnSoftHover('className="text-workbench-danger hover:bg-workbench-danger-soft"')).toBe(0)
  })
})
