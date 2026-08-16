/**
 * Browser-half (Client) build config: emits lib/client.js in the DSH web
 * plugin bundle protocol:
 *
 *   window.__ModuleLoader__.load({ id, factory: (require) => { ... } })
 *
 * Platform modules stay external (the loader's frozen module table answers
 * them); everything else is inlined into the closure factory. CSS lives in a
 * TS string injected as a plugin-owned <style data-plugin> tag at apply time,
 * so no CSS pipeline is needed.
 */
import type { UserConfig } from 'tsdown'

const ID = 'dsh-md-preview'

/** Shared browser platform modules (mirrors @deepseek-ai/dsh-client-web/src/platform). */
const PLATFORM_MODULES = [
  'react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-web-react',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-attachment',
  '@deepseek-ai/dsh-client-schema-form',
]

export default {
  name: `${ID}/client`,
  entry: { client: 'src/client/index.ts' },
  outDir: 'lib',
  format: ['cjs'],
  platform: 'browser',
  dts: true,
  sourcemap: true,
  clean: false,
  outExtensions: () => ({ js: '.js', dts: '.d.ts' }),
  deps: {
    neverBundle: PLATFORM_MODULES,
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
    'import.meta.env.MODE': JSON.stringify(process.env.NODE_ENV ?? 'production'),
    'import.meta.env': JSON.stringify({ MODE: process.env.NODE_ENV ?? 'production' }),
  },
  outputOptions: {
    banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(ID)}, factory: (require) => {`,
    footer: 'return module.exports; } });',
    intro: 'var module = { exports: {} }; var exports = module.exports;',
  },
} satisfies UserConfig
