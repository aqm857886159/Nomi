// Film colors are independent of the editor theme. CSS, Canvas and FFmpeg all accept black.
export const filmFrame = {
  caption: {
    white: '#ffffff', yellow: '#ffe14d', ink: '#1d1d1f', outline: '#000000', punchOutline: '#0a0a0c',
    box: 'rgba(14,14,17,0.78)', glow: 'rgba(0,0,0,0.88)', subtle: 'rgba(0,0,0,0.48)',
  },
  background: 'black',
  gapHint: 'white',
  pill: 'rgba(248, 247, 243, 0.86)',
  stroke: 'rgba(29, 29, 31, 0.10)',
  text: 'rgb(29, 29, 31)',
} as const
