/**
 * `import img from './assets/foo.webp'` 的类型声明（Vite 把它变成一条 URL）。
 *
 * 仓库没有引 `vite/client` 的全局类型（见 svgAssets.d.ts / rawText.d.ts），所以按需声明本地 WebP 资源。
 */
declare module '*.webp' {
  const url: string
  export default url
}

/** 随包小片（助手第一次打开那三条）。 */
declare module '*.mp4' {
  const url: string
  export default url
}

/** Bundled canvas samples use both URL and inline modes. */
declare module '*.jpg' {
  const url: string
  export default url
}
declare module '*.png' {
  const url: string
  export default url
}
declare module '*.jpg?inline' {
  const dataUrl: string
  export default dataUrl
}
declare module '*.webp?inline' {
  const dataUrl: string
  export default dataUrl
}
declare module '*.mp4?inline' {
  const dataUrl: string
  export default dataUrl
}
