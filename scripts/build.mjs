import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises'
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

const clientFile = new URL('dist/client.js', root)
const licenseFile = new URL('dist/LICENSE-hls.js.txt', root)
const sourceLicense = new URL('node_modules/hls.js/LICENSE', root)
if (process.argv.includes('--check')) {
  const [builtClient, builtLicense, license] = await Promise.all([
    readFile(clientFile, 'utf8'), readFile(licenseFile, 'utf8'), readFile(sourceLicense, 'utf8'),
  ])
  if (builtClient !== client || builtLicense !== license) {
    throw new Error('Build artifacts are out of date. Run npm run build and include dist/ in the change.')
  }
  console.log('Build artifacts are up to date.')
} else {
  await mkdir(new URL('dist/', root), { recursive: true })
  await writeFile(clientFile, client)
  await copyFile(sourceLicense, licenseFile)
}
