import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export function endpoint(value) {
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch { return null; }
}

export function errorFact(error) {
  return {
    code: typeof error?.code === 'string' && /^[A-Z_0-9-]+$/.test(error.code) ? error.code : 'PROBE_ERROR',
    retryable: error?.retryable === true,
    retryAfterMs: Number(error?.retryAfterMs) || 0,
  };
}

export function summarizePlayback(result) {
  const playback = result?.playback;
  if (!playback || !Array.isArray(playback.streams)) return { status: 'unexpected-schema' };
  return {
    status: playback.streams.length ? 'model-returned' : 'empty-model',
    protected: playback.protected === true,
    contentKeyPresent: Boolean(result.contentKey),
    contentKeyError: result.contentKeyError ? errorFact(result.contentKeyError) : null,
    streamCount: playback.streams.length,
    streams: playback.streams.map(stream => ({
      definition: stream.definition ?? null,
      codec: stream.codec ?? null,
      format: stream.format ?? null,
      width: stream.width ?? null,
      height: stream.height ?? null,
      // A signed URL and key are never included in evidence.
      host: (() => { try { return new URL(stream.url).hostname; } catch { return null; } })(),
    })),
    actualPlaybackVerified: false,
  };
}

export async function saveReport(file, report) {
  const path = resolve(file);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return path;
}
