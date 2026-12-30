// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sample from '../../../docs/release-notes/v0.25.1.showcase.json'
import { releaseShowcaseSchema } from '../../../electron/shared/releaseShowcase'
import { EMPTY_UPDATE_MEMORY, withReleaseShowcase } from '../../../electron/shared/updateReminder'
import i18n from '../../i18n'
import { NomiColorSchemeProvider } from '../../theme/NomiColorSchemeProvider'
import { SettingsDialog } from '../../workbench/settings/SettingsDialog'
import { WhatsNewDialog, WhatsNewDialogCard } from './WhatsNewDialog'
import { openWhatsNew, resetUpdateStoreForTests, useUpdateStore } from './updateStore'

let root: Root
// Keep the media, optional actions and card count under test when the release author replaces the preview.
const preview = releaseShowcaseSchema.parse({
  ...sample,
  hero: { ...sample.hero, action: undefined, media: { kind: 'image', src: 'v0.24.0/{locale}/canvas-shell.png', aspectRatio: '16/10', alt: sample.hero.media.alt } },
  highlights: [
    { ...sample.highlights[0], action: { kind: 'open-canvas', target: 'generation', label: { zh: '立即体验', en: 'Try it now' } } },
    sample.highlights[1],
  ],
})
const close = vi.fn()
const openCanvas = vi.fn()
const press = async (key: string) => {
  await act(async () => {
    const target = document.activeElement === document.body ? document.querySelector('[role="dialog"]') : document.activeElement
    target?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  })
}
const click = async (button: HTMLElement) => act(async () => { button.click() })
const button = (text: string) => Array.from(document.querySelectorAll('button')).find((node) => node.textContent === text)!
const mount = async (content: React.ReactNode) => act(async () => {
  root.render(<MantineProvider env="test">{content}</MantineProvider>)
})
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }))
  HTMLElement.prototype.scrollIntoView = vi.fn()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  root = createRoot(document.body.appendChild(document.createElement('div')))
  await i18n.changeLanguage('en')
  resetUpdateStoreForTests()
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  resetUpdateStoreForTests()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('What’s New', () => {
  it.each(['Escape', 'outside'])('returns from About replay to the same settings window on %s', async (dismiss) => {
    vi.stubGlobal('nomiDesktop', { update: {
      appInfo: async () => ({ version: sample.version, platform: 'win32', arch: 'x64' }),
      onEvent: () => () => undefined,
      snapshot: async () => ({ state: useUpdateStore.getState().updater, memory: useUpdateStore.getState().memory }),
    } })
    function Shell() {
      const [settings, setSettings] = React.useState(true)
      return (
        <NomiColorSchemeProvider>
          {settings && <SettingsDialog initialTab="about" onClose={() => setSettings(false)} />}
          <WhatsNewDialog openCanvas={openCanvas} />
        </NomiColorSchemeProvider>
      )
    }
    // Mantine's test environment disables portals, hiding regressions behind the isolated app root.
    await act(async () => {
      root.render(<MantineProvider theme={{ respectReducedMotion: true }}><Shell /></MantineProvider>)
    })
    const about = button(i18n.t('updateReminder.showcase.title'))
    const settings = about.closest('[role="dialog"]')
    expect(settings).toBeTruthy()
    // jsdom's click() does not focus the invoking button.
    about.focus()
    expect(document.activeElement).toBe(about)
    await click(about)
    const replay = document.querySelector<HTMLElement>('[data-testid="whats-new-dialog"]')!
    const settingsPortal = settings?.closest('[data-portal]')
    expect(settingsPortal).toBeTruthy()
    expect(replay.closest('[data-portal]')).toBe(settingsPortal)
    expect(replay.textContent).toContain(sample.version)
    replay.focus()
    expect(document.activeElement).toBe(replay)
    if (dismiss === 'Escape') {
      await press('Escape')
    } else {
      await click(replay.closest('.mantine-Modal-root')!.querySelector<HTMLElement>('.mantine-Modal-overlay')!)
    }
    expect(document.querySelector('[data-testid="whats-new-dialog"]')).toBeNull()
    expect(document.querySelector('[role="dialog"]')).toBe(settings)
    expect(about.isConnected).toBe(true)
    await vi.waitFor(() => expect(document.activeElement).toBe(about))
    expect(settings?.querySelector('[data-settings-tab-id="about"]')?.getAttribute('aria-current')).toBe('page')
    await press('Escape')
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('retains skipped versions, consumes first launch once and reopens independently from About', async () => {
    const notes = withReleaseShowcase([], sample.version, { ...sample, preview: undefined })
    useUpdateStore.setState({ memory: { ...EMPTY_UPDATE_MEMORY, updatedCard: {
      fromVersion: '0.23.0', toVersion: sample.version, notes,
    } } })
    await mount(<WhatsNewDialog openCanvas={openCanvas} />)
    expect(document.body.textContent).toContain('0.23.0')
    expect(document.body.textContent).toContain(sample.hero.en.headline)
    await click(button(i18n.t('updateReminder.showcase.start')))
    expect(useUpdateStore.getState().memory.updatedCard).toBeNull()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    await act(async () => openWhatsNew(sample.version))
    expect(document.body.textContent).toContain(i18n.t('updateReminder.showcase.title'))
    await press('Escape')
    expect(document.querySelector('[data-testid="whats-new-dialog"]')).toBeNull()
  })

  it('arrows move between cards, zoom uses one modal, Escape backs out and Try opens the canvas', async () => {
    const navigation = { openCanvas, leaveSettings: vi.fn() }
    await mount(<WhatsNewDialogCard showcase={preview} localMedia navigation={navigation} onClose={close} />)
    const cards = document.querySelectorAll('article')
    await press('ArrowRight')
    expect(cards[0].contains(document.activeElement)).toBe(true)
    await press('ArrowRight')
    expect(cards[1].contains(document.activeElement)).toBe(true)
    await press('ArrowLeft')
    const trigger = document.activeElement as HTMLButtonElement
    await click(trigger)
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1)
    expect(document.querySelector('header')?.textContent).toContain(preview.highlights[0].media.alt.en)
    await press('ArrowRight')
    expect(document.querySelector('header')?.textContent).toContain(preview.highlights[1].media.alt.en)
    await click(document.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.t('updateReminder.showcase.next')}"]`)!)
    expect(document.querySelector('header')?.textContent).toContain(preview.hero.media.alt.en)
    await click(document.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.t('updateReminder.showcase.previous')}"]`)!)
    await press('ArrowLeft')
    expect(document.querySelector('header')?.textContent).toContain(preview.highlights[0].media.alt.en)
    await press('Escape')
    expect(document.activeElement).toBe(trigger)
    expect(close).not.toHaveBeenCalled()
    expect(navigation.leaveSettings).not.toHaveBeenCalled()
    await click(button(preview.highlights[0].action!.label.en))
    expect(navigation.leaveSettings).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
    expect(openCanvas).toHaveBeenCalledOnce()
  })

  it('omits the missing hero in the gallery, restores the clicked trigger and closes on a second Escape', async () => {
    const showcase = { ...preview, hero: { ...preview.hero, media: undefined } }
    await mount(<WhatsNewDialogCard showcase={showcase} navigation={{ openCanvas }} onClose={close} />)
    expect(document.querySelector('[data-showcase-media="hero"]')).toBeNull()
    const trigger = document.querySelector<HTMLButtonElement>('article button')!
    await click(trigger)
    await press('ArrowLeft')
    expect(document.querySelector('header')?.textContent).toContain(preview.highlights[1].media.alt.en)
    await press('Escape')
    expect(document.activeElement).toBe(trigger)
    await press('Escape')
    expect(close).toHaveBeenCalledOnce()
  })

  it('crossfades only after playback starts, keeps a paused frame and suspends the gallery during zoom', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    const media = { ...preview.hero.media, kind: 'video', src: 'v0.25.1/demo.mp4', poster: preview.hero.media.src }
    const showcase = releaseShowcaseSchema.parse({ ...preview, hero: { ...preview.hero, media } })
    await mount(<WhatsNewDialogCard showcase={showcase} localMedia navigation={{ openCanvas }} onClose={close} />)
    const hero = document.querySelector('[data-showcase-media="hero"]')!
    const video = hero.querySelector('video')!
    expect(video.autoplay && video.muted && video.loop).toBe(true)
    expect(video.classList.contains('opacity-0')).toBe(true)
    expect(hero.querySelector('img')?.classList.contains('object-cover')).toBe(true)
    await act(async () => { video.dispatchEvent(new Event('playing')) })
    expect(video.classList.contains('opacity-100')).toBe(true)
    await act(async () => { video.dispatchEvent(new Event('pause')) })
    expect(video.classList.contains('opacity-100')).toBe(true)
    await click(hero.querySelector('button')!)
    expect(video.autoplay).toBe(false)
    expect(document.querySelector('[data-showcase-zoom] video')).toBeTruthy()
    const lightbox = document.querySelector('[data-showcase-zoom]')!
    lightbox.querySelector('button')!.focus()
    await press('ArrowRight')
    expect(lightbox.contains(document.activeElement)).toBe(true)
    await press('ArrowLeft')
    expect(document.querySelector('header')?.textContent).toContain(media.alt.en)
    await press('Escape')
    expect(video.autoplay).toBe(true)
  })

  it('routes library users to the project picker without choosing a project for them', async () => {
    const chooseProject = vi.fn()
    await mount(<WhatsNewDialogCard showcase={preview} navigation={{ chooseProject }} onClose={close} />)
    await click(button(i18n.t('updateReminder.showcase.chooseProject')))
    expect(close).toHaveBeenCalledOnce()
    expect(chooseProject).toHaveBeenCalledOnce()
  })

  it('dispatches settings and handbook routes and restricts external actions to safe links', async () => {
    const settings = vi.fn()
    const docs = vi.fn()
    window.addEventListener('nomi-open-settings', settings, { once: true })
    window.addEventListener('nomi-open-handbook', docs, { once: true })
    const label = { zh: '打开', en: 'Open' }
    const showcase = releaseShowcaseSchema.parse({
      ...preview,
      hero: { ...preview.hero, action: { kind: 'open-settings', target: 'models', label } },
      highlights: [
        { ...preview.highlights[0], action: { kind: 'open-docs', target: 'handbook', label } },
        { ...preview.highlights[1], action: { kind: 'open-url', target: 'https://nomiaqm.com/', label } },
      ],
    })
    await mount(<WhatsNewDialogCard showcase={showcase} navigation={{ openCanvas }} onClose={close} />)
    const link = document.querySelector<HTMLAnchorElement>('[data-showcase-action="open-url"]')!
    expect(link.href).toBe('https://nomiaqm.com/')
    expect(link.rel).toContain('noreferrer')
    await click(document.querySelector<HTMLElement>('[data-showcase-action="open-settings"]')!)
    expect(settings.mock.calls[0][0].detail).toEqual({ tab: 'models' })
    await click(document.querySelector<HTMLElement>('[data-showcase-action="open-docs"]')!)
    expect(docs).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledTimes(2)
  })

  it('keeps localized text and gratitude when an offline image fails', async () => {
    await i18n.changeLanguage('zh-CN')
    const showcase = { ...preview, telemetryFixes: { zh: ['保留裁剪点'], en: ['Keep trim points'] } }
    await mount(<WhatsNewDialogCard showcase={showcase} navigation={{ openCanvas }} onClose={close} />)
    const img = document.querySelector('img')!
    expect(img.src).toContain('/zh-CN/')
    await act(async () => { img.dispatchEvent(new Event('error')) })
    expect(img.isConnected).toBe(false)
    expect(document.body.textContent).toContain(i18n.t('updateReminder.showcase.unavailable'))
    expect(document.body.textContent).toContain(preview.hero.zh.headline)
    expect(document.body.textContent).toContain(i18n.t('updateReminder.updated.telemetryFixesTitle'))
    expect(document.body.textContent).toContain('保留裁剪点')
    expect(document.body.textContent).not.toContain('Keep trim points')
  })

  it('shows the description when the poster fails without starting the clip', async () => {
    const media = { ...preview.hero.media, kind: 'video', src: 'v0.25.1/demo.mp4', poster: preview.hero.media.src }
    const showcase = releaseShowcaseSchema.parse({ ...sample, hero: { ...sample.hero, media } })
    await mount(<WhatsNewDialogCard showcase={showcase} localMedia navigation={{ openCanvas }} onClose={close} />)
    const poster = document.querySelector('img')!
    await act(async () => { poster.dispatchEvent(new Event('error')) })
    expect(poster.isConnected).toBe(false)
    expect(document.body.textContent).toContain(media.alt.en)
    expect(document.querySelector('video')!.play).not.toHaveBeenCalled()
    await click(document.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.t('updateReminder.showcase.play')}"]`)!)
    expect(document.querySelector('video')!.play).toHaveBeenCalledOnce()
  })

  it('reduced motion starts on the poster, plays on request and recovers a broken clip', async () => {
    const media = { ...sample.hero.media, kind: 'video', src: 'v0.25.1/demo.mp4', poster: preview.hero.media.src }
    const showcase = releaseShowcaseSchema.parse({ ...sample, hero: { ...sample.hero, media } })
    await mount(<WhatsNewDialogCard showcase={showcase} localMedia navigation={{ openCanvas }} onClose={close} />)
    const video = document.querySelector('video')!
    expect(video.autoplay).toBe(false)
    expect(video.muted && video.loop && video.playsInline).toBe(true)
    expect(video.poster).toContain('canvas-shell.png')
    expect(video.play).not.toHaveBeenCalled()
    await click(document.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.t('updateReminder.showcase.play')}"]`)!)
    expect(video.play).toHaveBeenCalledOnce()
    await act(async () => { video.dispatchEvent(new Event('error')) })
    expect(video.isConnected).toBe(false)
    expect(document.querySelector('[data-showcase-media="hero"] video')).toBeNull()
    expect(document.querySelector('img')?.src).toContain('canvas-shell.png')
  })
})
