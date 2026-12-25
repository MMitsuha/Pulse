import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
const { dependencies } = JSON.parse(await readFile('package.json', 'utf8'))
for (const [source, name] of [
  ['index', 'pulse'],
  ['probe', 'probe'],
  ['agent', 'agent'],
  ['sync', 'sync'],
])
  await build({
    entryPoints: ['apps/pulse/src/' + source + '.ts'],
    outfile: 'dist/' + name + '.mjs',
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    sourcemap: true,
    external: Object.keys(dependencies),
    logLevel: 'info',
  })
