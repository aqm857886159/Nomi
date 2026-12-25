const COMMENT = /^\s*(?:\/\/|\/\*|\*)/

function sourceLines(text) {
  return String(text).split(/\r?\n/).filter((line) => !COMMENT.test(line))
}

export function countTextWhiteInSource(text) {
  return sourceLines(text).reduce((count, line) => count + (line.match(/\btext-white\b/g)?.length ?? 0), 0)
}

/** 存量扫描：蓝色底配白字只允许保留在已登记的标签/徽标，防止主按钮回到实心蓝底。 */
export function countAccentWhitePrimaries(text) {
  return sourceLines(text).filter((line) => /\bbg-nomi-accent(?:\s|['"`])/.test(line) && /\btext-white\b/.test(line)).length
}

/** 零容忍扫描：浅字（paper/white）不得在 hover/active/focus-visible 态落到 -soft 浅底上，避免文字与背景失明。 */
export function countLightTextOnSoftHover(text) {
  return sourceLines(text).filter(
    (line) =>
      /\btext-(?:nomi-paper|white)\b/.test(line) &&
      /\b(?:hover|active|focus-visible)(?::[a-z-]+)*:bg-(?:nomi|workbench)-(?:danger|warning|success|info|accent)-soft\b/.test(line),
  ).length
}
