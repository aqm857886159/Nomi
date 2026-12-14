const controls = ':is(button,a,summary,[role="button"],[role="tab"],[role="option"],[role="menuitem"],[role="menuitemcheckbox"],[role="checkbox"],[role="switch"],[role="radio"]):visible'

export async function clickTarget(page, spec, first, timeout) {
  if (/^(css|aria|role|xy):/.test(spec)) return first
  await first.waitFor({ state: 'visible', timeout })
  const needle = (spec.startsWith('text:') ? spec.slice(5) : spec).trim()
  if (!needle) return first
  const visible = page.locator(controls)
  // Keep the text predicate attached to the locator if the DOM reorders before the click.
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const exact = visible.filter({ hasText: new RegExp(`^\\s*${escaped}\\s*$`) }).first()
  if (await exact.isVisible()) return exact
  const partial = visible.filter({ hasText: new RegExp(escaped) }).first()
  return await partial.isVisible() ? partial : first
}
