import { mkdir, writeFile, copyFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import manifest from '../package.json' with { type: 'json' }

const root = new URL('../', import.meta.url)
const result = await build({
  absWorkingDir: fileURLToPath(root),
  entryPoints: ['src/client.jsx'],
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'cjs',
  external: ['react'],
  loader: { '.css': 'text', '.webp': 'dataurl' },
  define: { __DJPLAYER_DEBUG__: String(process.argv.includes('--debug')) },
  minify: true,
})

const client = [
  'window.__ModuleLoader__.load({',
  '  id: ' + JSON.stringify(manifest.name) + ',',
  '  factory(require) {',
  '    const module = { exports: {} }',
  result.outputFiles[0].text,
  '    return module.exports',
  '  },',
  '})',
].join('\n')

await mkdir(new URL('dist/', root), { recursive: true })
await writeFile(new URL('dist/client.js', root), client)
await copyFile(new URL('node_modules/hls.js/LICENSE', root), new URL('dist/LICENSE-hls.js.txt', root))
