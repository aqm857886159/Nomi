import assert from 'node:assert/strict'
import { expect } from './_assert.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'

export async function expectCssColor(locator, property, value) {
  const colors = await locator.evaluate((element, { property, value }) => {
    const probe = document.createElement('div'); probe.style.setProperty(property, value); element.append(probe)
    const expected = getComputedStyle(probe).getPropertyValue(property), actual = getComputedStyle(element).getPropertyValue(property)
    probe.remove()
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1
    const context = canvas.getContext('2d')
    const rgba = color => { context.clearRect(0, 0, 1, 1); context.fillStyle = color; context.fillRect(0, 0, 1, 1); return Array.from(context.getImageData(0, 0, 1, 1).data) }
    return { actual: rgba(actual), expected: rgba(expected) }
  }, { property, value })
  assert.deepEqual(colors.actual, colors.expected, `${property}: ${value}`)
}

export function expectToken(locator, property, token) { return expectCssColor(locator, property, `var(--${token})`) }

// A media-load alert cannot stand in for a generation failure.
export async function expectFirstFailure(stage, locale, reason) {
  const name = uiTextWith(locale, 'generationCommon.error.failedAria', { reason })
  const alert = stage.getByRole('alert', { name, exact: true })
  await expect(alert).toBeVisible()
  await expect(alert).toHaveAttribute('data-model-access-entry', 'failure-recovery')
  await expectCssColor(alert, 'background-color', 'color-mix(in oklch,var(--workbench-danger) 5%,var(--nomi-paper))')
  return alert
}

// The canvas and list share the same strip outside the preview.
export async function expectRetainedResult(surface, before, failed) {
  assert.ok(before.result?.id && before.result.url)
  assert.equal(failed.id, before.id)
  assert.equal(failed.status, 'error')
  assert.equal(failed.result?.id, before.result.id)
  assert.ok(failed.result.url === before.result.url, 'Regeneration replaced the previous media')
  await expect(surface).toHaveAttribute('data-node-id', before.id)
  const stripSelector = '[data-node-below-failure-strip="true"]'
  const strip = surface.locator(stripSelector)
  await expect(strip).toBeVisible()
  // A hidden generic frame follows the painted card. Playwright's :has(+ ...)
  // cannot reliably locate that sibling. Stay in this node, outside version chips.
  const cardBody = surface.locator(':scope > .generation-canvas-v2-node__preview.hidden')
    .locator('xpath=preceding-sibling::*[1]')
  const preview = surface.locator('.generation-canvas-v2-node__preview:not(.hidden), [data-list-detail-preview]').or(cardBody)
  await expect(preview).toBeVisible()
  await expect(preview.locator('[data-node-media-state="ready"]')).toBeVisible()
  await expect(preview.locator('img')).toBeVisible()
  const below = await preview.evaluate((frame, selector) => {
    const row = frame.closest('[data-node-id]').querySelector(selector)
    return row.getBoundingClientRect().top >= frame.getBoundingClientRect().bottom
  }, stripSelector)
  assert.ok(below, 'Failure message covers the previous media')
  return strip
}

export async function expectRetainedFailure(surface, before, failed, locale, reason = uiText(locale, 'generationCommon.observability.error.quota.reason')) {
  const strip = await expectRetainedResult(surface, before, failed)
  await expect(strip).toHaveAttribute('role', 'status')
  const message = strip.getByText(reason, { exact: true })
  await expect(message).toBeVisible()
  await expectToken(message, 'color', 'nomi-danger-ink')
  await expect(surface.locator('[data-model-access-entry="failure-recovery"]')).toBeHidden()
  for (const key of ['generationCommon.observability.action.retry.main', 'generationCommon.error.dismiss']) {
    const action = strip.getByRole('button', { name: uiText(locale, key), exact: true })
    await expect(action).toBeVisible()
    await expect(action).toBeEnabled()
  }
  return strip
}
