// Radix exposes the painted content itself as the tooltip. Keep repeated lines.
export function sendTooltipLines(element) {
  const lines = []
  for (const child of element.childNodes) {
    if (child.nodeType === Node.ELEMENT_NODE) {
      const style = getComputedStyle(child)
      if (style.display === 'none' || style.visibility === 'hidden') continue
    }
    lines.push(...child.textContent.split('\n').map(line => line.trim()).filter(Boolean))
  }
  return lines
}
