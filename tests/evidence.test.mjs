import assert from 'node:assert/strict';
import { test } from 'node:test';
import { endpoint, errorFact, summarizePlayback } from '../scripts/lib/evidence.mjs';
import { playbackAdvanced, parseEpisodes, officialUrl } from '../scripts/lib/browser-probe.mjs';

test('reports strip credentials and URL query parameters', () => {
  assert.equal(endpoint('https://user:password@example.test/play?token=secret#key'), 'https://example.test/play');
  const fact = errorFact({ code: 'TRANSPORT', message: 'cookie=secret', retryable: true, retryAfterMs: 20 });
  assert.equal(JSON.stringify(fact).includes('secret'), false);
});

test('a playback model never counts as actual playback or exposes the content key', () => {
  const fact = summarizePlayback({ playback: { protected: true, streams: [{ url: 'https://cdn.example.test/movie?secret=yes' }] }, contentKey: { hex: 'secret-key' } });
  assert.equal(fact.actualPlaybackVerified, false);
  assert.equal(fact.contentKeyPresent, true);
  assert.equal(JSON.stringify(fact).includes('secret'), false);
  assert.equal(summarizePlayback({}).status, 'unexpected-schema');
});

test('old episode playing behind a blocked selection is not a success', () => {
  const before = { currentSeries: '123', currentEpisode: 5, video: { currentTime: 4, decodedFrames: 100 } };
  const after = { currentSeries: '123', currentEpisode: 5, video: { currentTime: 8, decodedFrames: 200, paused: false, errorCode: null } };
  assert.equal(playbackAdvanced(before, after, 6, '123'), false);
  assert.equal(playbackAdvanced(before, after, 5, '123'), true);
  assert.equal(playbackAdvanced(before, after, 5, '456'), false);
  assert.equal(playbackAdvanced(before, { ...after, video: { ...after.video, decodedFrames: 100 } }, 5, '123'), false);
});

test('metadata without advancing decoded frames does not prove playback', () => {
  const state = { currentSeries: '123', currentEpisode: 1, video: { currentTime: 0, decodedFrames: 0, paused: true, errorCode: null } };
  assert.equal(playbackAdvanced(state, state, 1, '123'), false);
});

test('probes bound sample count and official page destinations', () => {
  assert.deepEqual(parseEpisodes('1,5,6,6'), [1, 5, 6]);
  assert.throws(() => parseEpisodes('0'));
  assert.throws(() => parseEpisodes('1,2,3,4,5,6,7'));
  assert.throws(() => officialUrl('../other'));
  assert.equal(officialUrl('123'), 'https://hongguoduanju.com/player/123');
});
