import type { StorybookConfig } from '@storybook/react-vite'

const config = {
  framework: {
    name: '@storybook/react-vite',
    options: {
      builder: { viteConfigPath: '.storybook/vite.config.ts' },
    },
  },
  addons: ['@storybook/addon-mcp'],
  stories: [{ directory: './stories', files: '*.stories.ts', titlePrefix: 'Design' }],
  staticDirs: ['../public'],
  features: { componentsManifest: true },
  core: { disableTelemetry: true, disableWhatsNewNotifications: true },
} satisfies StorybookConfig

export default config
