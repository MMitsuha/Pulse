import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
const { dependencies } = JSON.parse(await readFile('package.json', 'utf8'))
await build({
  entryPoints: ['apps/pulse/src/index.ts'],
  outfile: 'dist/pulse.mjs',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  sourcemap: true,
  external: Object.keys(dependencies),
  logLevel: 'info',
})
