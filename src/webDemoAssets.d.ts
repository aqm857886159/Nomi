// Vite embeds the demo stills as data URLs so sample nodes never carry a build path.
declare module '*.webp?inline' {
  const dataUrl: string
  export default dataUrl
}
