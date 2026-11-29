import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { createClient, nodeTransport } from 'openhongguo';
import { endpoint, errorFact, saveReport, summarizePlayback } from './lib/evidence.mjs';

const { values } = parseArgs({ options: {
  series: { type: 'string', default: '7710503618658454553' },
  out: { type: 'string', default: 'work/p1/sdk.json' },
  profile: { type: 'string', default: 'work/p1/private/anonymous.json' },
  resets: { type: 'string', default: '0' },
} });
if (!/^\d+$/.test(values.series)) throw new Error('--series must be a numeric series id');
if (!/^[0-2]$/.test(values.resets)) throw new Error('--resets must be 0, 1, or 2');
const deviceResets = Number(values.resets);
const report = {
  observedAt: new Date().toISOString(), platform: process.platform, node: process.version,
  sdk: 'openhongguo@0.4.1', seriesId: values.series,
  retries: 1, deviceResets, externalSigner: false, requests: [], checks: [],
};
const allowedHosts = new Set(['api5-normal-sinfonlinea.fqnovel.com', 'log5-applog-lq.fqnovel.com']);
const rawTransport = nodeTransport({ timeoutMs: 12000 });
let requestCount = 0;
const transport = async request => {
  const url = new URL(request.url);
  if (url.protocol !== 'https:' || !allowedHosts.has(url.hostname) || (url.port && url.port !== '443')) {
    throw Object.assign(new Error('Unexpected SDK endpoint'), { code: 'ENDPOINT_BLOCKED' });
  }
  if (++requestCount > 20) throw Object.assign(new Error('Probe request budget exhausted'), { code: 'REQUEST_BUDGET' });
  const fact = { method: request.method, endpoint: endpoint(url.href) };
  report.requests.push(fact);
  const start = Date.now();
  try {
    const response = await rawTransport(request);
    Object.assign(fact, { status: response.status, bytes: response.body.length, elapsedMs: Date.now() - start });
    return response;
  } catch (error) {
    Object.assign(fact, { error: errorFact(error), elapsedMs: Date.now() - start });
    throw error;
  }
};

async function check(name, fn) {
  try {
    const data = await fn();
    report.checks.push({ name, ok: true, ...data });
    console.log(`${name}: OK`);
    return data;
  } catch (error) {
    report.checks.push({ name, ok: false, error: errorFact(error) });
    console.log(`${name}: ${errorFact(error).code}`);
    return null;
  }
}

// A watchdog also bounds a hung WASM call; partial evidence remains available.
const watchdog = setTimeout(async () => {
  report.timedOut = true;
  await saveReport(values.out, report);
  process.exit(2);
}, 90000);
try {
  await mkdir(resolve(values.profile, '..'), { recursive: true });
  const client = await createClient({ profile: resolve(values.profile), transport, retryAttempts: 1, deviceResets });
  report.wasmLoaded = true;
  let episodes;
  const result = await check('episodes', async () => {
    episodes = await client.listEpisodes(values.series, { pageSize: 100 });
    return { count: episodes.items?.length ?? 0, hasMore: Boolean(episodes.has_more), sample: (episodes.items ?? []).slice(0, 3).map(e => ({ id: e.id, number: e.number })) };
  });
  if (result?.count) {
    const rows = episodes.items;
    const samples = [...new Map([rows[0], rows[Math.floor(rows.length / 2)], rows.at(-1)].map(e => [e.id, e])).values()];
    for (const episode of samples) {
      const playback = await check(`playback-episode-${episode.number}`, async () => ({ episodeId: episode.id, ...summarizePlayback(await client.resolvePlayback(episode.id)) }));
      if (!playback) break; // Do not rotate devices or repeatedly retry a rejected request.
    }
  }
} catch (error) {
  report.fatal = errorFact(error);
} finally {
  clearTimeout(watchdog);
  console.log(`Evidence: ${await saveReport(values.out, report)}`);
  if (report.fatal || report.checks.some(c => !c.ok)) process.exitCode = 2;
}
