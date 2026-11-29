import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { inspectDocument, officialUrl, parseEpisodes, sampleEpisodes, targetPoint } from './lib/browser-probe.mjs';
import { saveReport } from './lib/evidence.mjs';

const { values } = parseArgs({ options: {
  browser: { type: 'string', default: process.env.CHROME_PATH },
  series: { type: 'string', default: '7710503618658454553' },
  episodes: { type: 'string', default: '1,5,6' },
  out: { type: 'string', default: 'work/p1/web.json' },
} });
if (!values.browser) throw new Error('Pass --browser <Chrome/Edge executable> or set CHROME_PATH');
const url = officialUrl(values.series);
const episodes = parseEpisodes(values.episodes);
const report = { observedAt: new Date().toISOString(), surface: 'chromium-browser', auth: 'fresh-anonymous-context', seriesId: values.series };
const browser = await chromium.launch({ executablePath: values.browser, headless: true });
try {
  report.browserVersion = browser.version();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' });
  const page = await context.newPage();
  const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  report.httpStatus = response?.status();
  await delay(8000);
  report.initial = await page.evaluate(inspectDocument);
  const surface = {
    snapshot: () => page.evaluate(inspectDocument),
    click: async action => {
      const point = await page.evaluate(targetPoint, action);
      if (!point) return false;
      await page.mouse.click(point.x, point.y);
      return true;
    },
  };
  report.observations = await sampleEpisodes(surface, episodes, delay, values.series);
  report.audioAudibilityVerified = false;
} finally {
  await browser.close();
  console.log(`Evidence: ${await saveReport(values.out, report)}`);
}
