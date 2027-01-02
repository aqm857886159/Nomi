import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@tabler\/icons-react$/,
        replacement: fileURLToPath(new URL('../src/vendor/tablerIcons.ts', import.meta.url)),
      },
    ],
    dedupe: ['react', 'react-dom'],
  },
})
