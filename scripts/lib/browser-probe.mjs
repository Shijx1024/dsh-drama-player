// Runs inside the inspected page. Read-only diagnostics, not a DSH plugin API.
export function inspectDocument() {
  const visible = element => Boolean(element && element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden');
  const video = document.querySelector('video');
  const episodeButtons = [...document.querySelectorAll('button')].filter(button =>
    /^第\d+集$/.test(button.getAttribute('aria-label') ?? '') ||
    (button.className.includes('pc-episode-') && /^\d+$/.test(button.textContent.trim())));
  return {
    title: document.title,
    url: `${location.origin}${location.pathname}`,
    viewportWidth: innerWidth,
    currentSeries: location.pathname.match(/^\/player\/(\d+)/)?.[1] ?? null,
    currentEpisode: Number(document.title.match(/第(\d+)集/)?.[1]) || null,
    loginPromptVisible: visible(document.querySelector('[aria-label="关闭登录弹窗"]')),
    appDownloadPromptVisible: visible(document.querySelector('[aria-label="关闭下载弹窗"]')),
    loginEntryVisible: [...document.querySelectorAll('button')].some(b => b.textContent.trim() === '登录' && visible(b)),
    appPromotionPresent: document.body.innerText.includes('App免费高清看全集') || document.body.innerText.includes('App端免费看全集'),
    episodeButtons: episodeButtons.map(button => ({
      number: Number(button.textContent.trim()),
      locked: Boolean(button.querySelector('img[src*="lock"]')),
      disabled: button.disabled,
    })),
    video: video ? {
      currentTime: video.currentTime,
      duration: Number.isFinite(video.duration) ? video.duration : null,
      paused: video.paused,
      muted: video.muted,
      readyState: video.readyState,
      errorCode: video.error?.code ?? null,
      width: video.videoWidth,
      height: video.videoHeight,
      decodedFrames: video.getVideoPlaybackQuality?.().totalVideoFrames ?? null,
      // No signed media URL, cookie, account name, or page body is exported.
      sourceHost: (() => { try { return new URL(video.currentSrc).hostname; } catch { return null; } })(),
    } : null,
  };
}

// Returns screen coordinates for normal user-interface clicks.
export function targetPoint({ action, episode }) {
  let element;
  if (action === 'close-login') element = document.querySelector('[aria-label="关闭登录弹窗"]');
  if (action === 'close-download') element = document.querySelector('[aria-label="关闭下载弹窗"]');
  if (action === 'play') element = document.querySelector('.xgplayer-play') ?? document.querySelector('video');
  if (action === 'episode') element = [...document.querySelectorAll('button')].find(b =>
    b.getAttribute('aria-label') === `第${episode}集` ||
    (b.className.includes('pc-episode-') && b.textContent.trim() === String(episode)));
  if (action === 'episode-group') element = [...document.querySelectorAll('div,button,span')].find(e => {
    if (e.children.length) return false;
    const range = e.textContent.trim().match(/^(\d+)-(\d+)$/);
    return range && episode >= Number(range[1]) && episode <= Number(range[2]);
  });
  if (!element) return null;
  element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const rect = element.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
}

export function playbackAdvanced(before, after, expectedEpisode, expectedSeries) {
  return before.currentSeries === expectedSeries && after.currentSeries === expectedSeries &&
    after.currentEpisode === expectedEpisode &&
    before.currentEpisode === expectedEpisode &&
    after.video?.paused === false &&
    after.video?.errorCode === null &&
    after.video.currentTime > (before.video?.currentTime ?? Infinity) + 0.5 &&
    after.video.decodedFrames > (before.video?.decodedFrames ?? Infinity);
}

export async function sampleEpisodes(surface, episodes, delay, expectedSeries) {
  const observations = [];
  for (const episode of episodes) {
    let state = await surface.snapshot();
    if (state.currentSeries !== expectedSeries) {
      observations.push({ requestedEpisode: episode, result: 'unexpected-series', state });
      break;
    }
    if (state.appDownloadPromptVisible) {
      await surface.click({ action: 'close-download' });
      await delay(300);
    }
    if (state.loginPromptVisible) {
      await surface.click({ action: 'close-login' });
      await delay(300);
    }
    if (state.currentEpisode !== episode) {
      if (!state.episodeButtons.some(e => e.number === episode)) {
        await surface.click({ action: 'episode-group', episode });
        await delay(300);
      }
      const clicked = await surface.click({ action: 'episode', episode });
      if (!clicked) {
        observations.push({ requestedEpisode: episode, result: 'control-not-found', state: await surface.snapshot() });
        continue;
      }
      await delay(2500);
    }
    state = await surface.snapshot();
    if (state.currentSeries !== expectedSeries) {
      observations.push({ requestedEpisode: episode, result: 'unexpected-series', state });
      break;
    }
    // Never count the previous episode continuing behind a dialog as success.
    if (state.currentEpisode !== episode || state.loginPromptVisible || state.appDownloadPromptVisible) {
      observations.push({ requestedEpisode: episode, result: state.appDownloadPromptVisible ? 'app-download-required' : 'not-selected-or-login-required', state });
      continue;
    }
    if (state.video?.paused) await surface.click({ action: 'play' });
    await delay(1000);
    const before = await surface.snapshot();
    await delay(3000);
    const after = await surface.snapshot();
    observations.push({ requestedEpisode: episode, result: playbackAdvanced(before, after, episode, expectedSeries) ? 'video-advanced' : 'playback-not-proven', before, after });
  }
  return observations;
}

export function parseEpisodes(value) {
  const list = value.split(',').map(Number);
  if (!list.length || list.length > 6 || list.some(n => !Number.isSafeInteger(n) || n < 1)) throw new Error('--episodes requires 1–6 positive episode numbers');
  return [...new Set(list)];
}

export function officialUrl(series) {
  if (!/^\d+$/.test(series)) throw new Error('--series must be a numeric series id');
  return `https://hongguoduanju.com/player/${series}`;
}
