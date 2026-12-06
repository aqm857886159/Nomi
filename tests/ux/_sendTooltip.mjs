// TooltipContent paints one block per sentence. Radix also appends the same blocks
// inside a clipped span for aria-describedby. Keep every painted occurrence.
export function sendTooltipLines(element) {
  const lines = []
  for (const child of element.childNodes) {
    if (child.nodeType === Node.ELEMENT_NODE) {
      const style = getComputedStyle(child)
      if (style.display === 'none' || style.visibility === 'hidden') continue
      if (child.getAttribute('role') === 'tooltip' && style.position === 'absolute'
        && style.clip === 'rect(0px, 0px, 0px, 0px)') continue
    }
    lines.push(...child.textContent.split('\n').map(line => line.trim()).filter(Boolean))
  }
  return lines
}
