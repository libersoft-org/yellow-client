import type { StorybookConfig } from '@storybook/sveltekit';
import path from 'path';

const config: StorybookConfig = {
	stories: ['../src/**/*.mdx', '../src/**/*.stories.@(js|ts|svelte)'],
	/* Storybook 9 dissolved addon-essentials and addon-viewport into the core package, so they are no
	 * longer listed here - keeping the v8 packages around made the test project fail to build.
	 * Storybook 11 did the same to addon-svelte-csf: Svelte CSF is part of the framework package
	 * (defineMeta comes from '@storybook/sveltekit') and listing the addon is a startup error. */
	addons: ['@chromatic-com/storybook', '@storybook/addon-vitest'],
	framework: {
		name: '@storybook/sveltekit',
		options: {},
	},
	staticDirs: ['../static'],
	viteFinal: async config => {
		if (config.resolve) {
			config.resolve.alias = {
				...config.resolve.alias,
				'@/bridge/core-bridge': process.env.TAURI_SERVICE === 'true' ? path.resolve(import.meta.dirname, '../src/modules/org.libersoft.messages/core-bridge-mobile.ts') : path.resolve(import.meta.dirname, '../src/modules/org.libersoft.messages/core-bridge-builtin.ts'),
			};
		}
		return config;
	},
};
export default config;
