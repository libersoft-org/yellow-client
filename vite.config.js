import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import devtoolsJson from 'vite-plugin-devtools-json';
import { defineConfig } from 'vite';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { sentrySvelteKit } from '@sentry/sveltekit/vite';
import 'dotenv/config';
import dotenv from 'dotenv';

export function getGitCommitHash() {
	try {
		return execSync('git rev-parse --short HEAD').toString().trim();
	} catch (e) {
		return null;
	}
}

export function getGitBranch() {
	try {
		return execSync('git rev-parse --abbrev-ref HEAD').toString().trim();
	} catch (e) {
		return null;
	}
}

/* Keeps the HTTPS dev/preview server on HTTP/1.1. With https configured Vite always serves HTTP/2
 * (http2.createSecureServer with allowHTTP1), which kept failing in the browser with internal errors.
 * Node's http2 server advertises h2 over ALPN only when no ALPNCallback is given, so answering ALPN
 * here makes clients negotiate http/1.1, which the same server still handles through allowHTTP1.
 * ALPNProtocols cannot be used for this - the http2 server overwrites it. */
const http1OverTls = {
	ALPNCallback: ({ protocols }) => (protocols.includes('http/1.1') ? 'http/1.1' : undefined),
};

export default defineConfig(({ command, mode }) => {
	// Load environment variables from .env.local if it exists
	dotenv.config({ path: '.env.local' });

	// Check if Sentry is enabled
	const sentryEnabled = /^(true|1|yes|on)$/i.test((process.env['VITE_SENTRY_ENABLED'] || '').trim());

	const isProductionBuild = command === 'build' && mode === 'production';

	const isTauri = !!process.env['TAURI'];
	const base = /** @type {'' | `/${string}`} */ (process.env['NODE_ENV'] === 'production' && !isTauri ? (process.env['VITE_CLIENT_PATH_BASE'] ?? '') : '');
	const coreBridge = path.resolve(import.meta.dirname, 'src/modules/org.libersoft.messages/scripts', process.env['TAURI_SERVICE'] === 'true' ? 'core-bridge-mobile.ts' : 'core-bridge-builtin.ts');

	return {
		resolve: {
			...(process.env['VITEST'] ? { conditions: ['browser'] } : {}),
			alias: {
				'@/bridge/core-bridge': coreBridge,
			},
		},
		css: {
			preprocessorOptions: {
				scss: {
					quietDeps: true,
					quiet: true,
				},
			},
		},
		plugins: [
			...(sentryEnabled
				? [
						sentrySvelteKit({
							org: 'yyy-2c',
							project: 'yellow',
							telemetry: false,
						}),
					]
				: []),
			devtoolsJson(),
			/* SvelteKit 3 no longer reads svelte.config.js (it refuses to start if the file exists).
			 * Its options are passed here, no longer nested under `kit`, and anything SvelteKit does
			 * not use itself (`inspector`) is forwarded to vite-plugin-svelte. */
			sveltekit({
				paths: {
					base,
					relative: false,
				},
				adapter: adapter({
					pages: isTauri ? 'build-tauri' : 'build',
					assets: isTauri ? 'build-tauri' : 'build',
					fallback: isTauri ? 'src/404.html' : 'index.html',
				}),
				/* Deprecated in SvelteKit 3 in favour of subpath imports (https://svelte.dev/docs/kit/$lib),
				 * but still what feeds these aliases to both Vite and the generated tsconfig. */
				alias: {
					'@/org.libersoft.messages/*': 'src/modules/org.libersoft.messages/*',
					'@/org.libersoft.contacts/*': 'src/modules/org.libersoft.contacts/*',
					'@/org.libersoft.wallet/*': 'src/modules/org.libersoft.wallet/*',
					'@/org.libersoft.dating/*': 'src/modules/org.libersoft.dating/*',
					'@/org.libersoft.iframes/*': 'src/modules/org.libersoft.iframes/*',
					'@/bridge/core-bridge': coreBridge,
					'@/*': 'src/*',
				},
				preprocess: vitePreprocess({ script: true }),
				inspector: {
					toggleKeyCombo: 'alt-x',
					holdMode: true,
					showToggleButton: 'active',
					toggleButtonPos: 'top-right',
				},
			}),
		],
		define: {
			__BUILD_DATE__: JSON.stringify(new Date().toISOString()),
			__COMMIT_HASH__: JSON.stringify(getGitCommitHash()),
			__BRANCH__: JSON.stringify(getGitBranch()),
			global: 'globalThis',
			/* Diagnostic console output is compiled out of production builds - roughly 500 call sites
			 * print arbitrary objects, and anything printed can end up in devtools, an exported log or
			 * a Sentry breadcrumb. console.error and console.warn are deliberately kept: they are what
			 * a user can be asked to read back. Anything that must survive should go through `log.*`
			 * (src/core/scripts/log.ts), which redacts secrets centrally.
			 * The replacement is a no-op call rather than a removal, so argument side effects are
			 * preserved and the minifier can drop what is left. */
			...(isProductionBuild
				? {
						'console.log': '((...args)=>{})',
						'console.debug': '((...args)=>{})',
						'console.info': '((...args)=>{})',
						'console.trace': '((...args)=>{})',
					}
				: {}),
		},
		server: {
			https: /** @type {any} */ (
				fs.existsSync(path.resolve(import.meta.dirname, 'server.key'))
					? {
							key: fs.readFileSync(path.resolve(import.meta.dirname, 'server.key')),
							cert: fs.readFileSync(path.resolve(import.meta.dirname, 'server.crt')),
							...http1OverTls,
						}
					: fs.existsSync(path.resolve(import.meta.dirname, 'certs/server.key'))
						? {
								key: fs.readFileSync(path.resolve(import.meta.dirname, 'certs/server.key')),
								cert: fs.readFileSync(path.resolve(import.meta.dirname, 'certs/server.crt')),
								...http1OverTls,
							}
						: undefined
			),
			allowedHosts: /** @type {const} */ (true),
			host: true,
			port: 3000,
		},
		/* Diagnostic console output is stripped from production builds. Errors and warnings are kept:
		 * they are what a user can be asked to read back, and they carry no payloads the way the
		 * debug logs do. Anything that must survive should go through `log.*` from
		 * src/core/scripts/log.ts, which is redacted centrally. */

		build: {
			chunkSizeWarningLimit: 6000,
			minify: process.env['VITE_BUILD_MINIFY'] !== 'false',
			//sourcemap: false,
			rollupOptions: {
				checks: {
					eval: false,
					pluginTimings: false,
				},
				transform: {
					inject: {
						Buffer: /** @type {[string, string]} */ (['buffer', 'Buffer']),
					},
				},
			},
		},
		optimizeDeps: {
			exclude: ['@tauri-apps/api'],
			include: ['buffer'],
		},
	};
});
