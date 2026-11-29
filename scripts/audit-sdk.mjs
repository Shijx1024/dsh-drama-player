import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { saveReport } from './lib/evidence.mjs';

const { values } = parseArgs({ options: {
  source: { type: 'string' },
  out: { type: 'string', default: 'work/p1/sdk-audit.json' },
} });
const require = createRequire(import.meta.url);
const installed = dirname(require.resolve('openhongguo'));
const manifest = JSON.parse(await readFile(join(installed, 'package.json'), 'utf8'));
const report = {
  observedAt: new Date().toISOString(), package: manifest.name, version: manifest.version,
  engines: manifest.engines, licenseField: manifest.license,
  dependencies: manifest.dependencies ?? {}, optionalDependencies: manifest.optionalDependencies ?? {},
  lifecycleScripts: Object.fromEntries(Object.entries(manifest.scripts ?? {}).filter(([key]) => ['preinstall', 'install', 'postinstall', 'prepare'].includes(key))),
  files: {}, wasmRebuiltFromSource: false,
};
for (const file of ['index.js', 'index.d.ts', 'types.d.ts', 'dist/openhongguo.wasm', 'dist/wasm_exec.js']) {
  const bytes = await readFile(join(installed, file));
  report.files[file] = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}
if (values.source) {
  const source = resolve(values.source);
  report.sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: source, encoding: 'utf8', windowsHide: true }).trim();
  report.sourceMatchesIgnoringLineEndings = {};
  for (const file of ['index.js', 'index.d.ts', 'types.d.ts']) {
    const normalize = text => text.replaceAll('\r\n', '\n');
    report.sourceMatchesIgnoringLineEndings[file] = normalize(await readFile(join(source, 'bindings/node', file), 'utf8')) === normalize(await readFile(join(installed, file), 'utf8'));
  }
}
console.log(`Evidence: ${await saveReport(values.out, report)}`);
