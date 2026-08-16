/** Node-half (Host) build config: emits lib/index.js (ESM, fixed extension). */
import type { UserConfig } from 'tsdown'

export default {
  name: 'dsh-md-preview',
  entry: { index: 'src/index.ts' },
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  dts: false,
  clean: false,
  fixedExtension: false,
  deps: {
    neverBundle: ['@deepseek-ai/cordis'],
  },
} satisfies UserConfig
