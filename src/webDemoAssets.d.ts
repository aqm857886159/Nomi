// Vite embeds the demo stills as data URLs so sample nodes never carry a build path.
declare module '*.jpg?inline' {
  const dataUrl: string
  export default dataUrl
}
