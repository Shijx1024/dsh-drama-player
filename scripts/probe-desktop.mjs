import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron } from 'playwright-core';
import { inspectDocument, officialUrl, parseEpisodes, sampleEpisodes, targetPoint } from './lib/browser-probe.mjs';
import { saveReport } from './lib/evidence.mjs';

const { values } = parseArgs({ options: {
  exe: { type: 'string', default: process.env.DSH_EXE },
  series: { type: 'string', default: '7710503618658454553' },
  episodes: { type: 'string', default: '1,5,6' },
  profile: { type: 'string', default: 'work/p1/dsh-isolated' },
  out: { type: 'string', default: 'work/p1/desktop.json' },
  'manual-setup': { type: 'boolean', default: false },
  'manual-login': { type: 'boolean', default: false },
} });
if (!values.exe) throw new Error('Pass --exe <DeepSeek Harness.exe> or set DSH_EXE');
const url = officialUrl(values.series);
const episodes = parseEpisodes(values.episodes);
const root = resolve(values.profile);
await mkdir(root, { recursive: true });
const report = { observedAt: new Date().toISOString(), surface: 'dsh-desktop-webview', seriesId: values.series, manualLoginRequested: values['manual-login'] };
const app = await _electron.launch({ executablePath: values.exe, args: [`--user-data-dir=${root}/user-data`],
  env: { ...process.env, DSH_HOME: `${root}/dsh-home`, DSH_AGENTS_HOME: `${root}/agents`, DSH_DESKTOP_OPEN_DEVTOOLS: '0' }, timeout: 45000 });
async function prompt(text) {
  const input = createInterface({ input: process.stdin, output: process.stdout });
  try { await input.question(`${text}\nPress Enter when ready. `); } finally { input.close(); }
}
try {
  const paths = await app.evaluate(({ app }) => ({ version: app.getVersion(), userData: app.getPath('userData') }));
  const normalize = path => path.toLowerCase().replaceAll('\\', '/');
  if (normalize(paths.userData) !== normalize(`${root}/user-data`)) throw new Error('Desktop did not honor isolated user data directory');
  report.dshVersion = paths.version;
  report.isolatedUserDataConfirmed = true;
  const page = await app.firstWindow({ timeout: 45000 });
  await delay(12000);
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find(candidate => candidate.isVisible()) ?? BrowserWindow.getAllWindows()[0];
    window?.show();
    window?.focus();
  });
  if (values['manual-setup']) await prompt('Finish DSH first-run setup in the test window. Do not submit an Agent task.');
  const toggle = page.getByRole('button', { name: '打开右侧边栏', exact: true });
  if (await toggle.isVisible()) await toggle.click();
  const address = page.getByRole('textbox', { name: '输入 HTTP(S) 地址' });
  if (!await address.isVisible()) await page.getByText('浏览器', { exact: true }).first().click({ timeout: 10000 });
  await address.fill(url);
  await address.press('Enter');
  const fullscreen = page.getByRole('button', { name: '全屏', exact: true });
  if (await fullscreen.isVisible()) await fullscreen.click();
  await delay(9000);
  // Electron main-process inspection is a TEST mechanism. Ordinary plugins do
  // not acquire executeJavaScript or arbitrary control of the embedded site.
  async function evaluateGuest(source) {
    return app.evaluate(async ({ webContents }, expression) => {
      const guest = webContents.getAllWebContents().find(w => w.getType() === 'webview' && w.getURL().startsWith('https://hongguoduanju.com/player/'));
      if (!guest) throw new Error('Official Hongguo webview was not found');
      guest.setBackgroundThrottling(false);
      guest.focus();
      return guest.executeJavaScript(expression);
    }, source);
  }
  const surface = {
    snapshot: () => evaluateGuest(`(${inspectDocument.toString()})()`),
    click: async action => {
      const point = await evaluateGuest(`(${targetPoint.toString()})(${JSON.stringify(action)})`);
      if (!point) return false;
      await app.evaluate(({ webContents }, point) => {
        const guest = webContents.getAllWebContents().find(w => w.getType() === 'webview' && w.getURL().startsWith('https://hongguoduanju.com/player/'));
        if (!guest) throw new Error('Guest closed');
        guest.sendInputEvent({ type: 'mouseMove', ...point });
        guest.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...point });
        guest.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...point });
      }, point);
      return true;
    },
  };
  report.initial = await surface.snapshot();
  if (values['manual-login']) await prompt('Log in yourself using the official Hongguo page in DSH. No credentials are collected by this script.');
  report.beforeSampling = await surface.snapshot();
  report.observations = await sampleEpisodes(surface, episodes, delay, values.series);
  report.audioAudibilityVerified = false;
} catch (error) {
  report.error = { name: error.name, message: error.message.split('\n')[0].slice(0, 200) };
  process.exitCode = 2;
} finally {
  await app.close();
  console.log(`Evidence: ${await saveReport(values.out, report)}`);
}
