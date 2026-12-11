// Time to the landing screen on a throttled profile.
//   node bench/probe-landing-time.mjs [repeats] [cpuThrottleRate]
// Prints one line per repeat and a final summary with the median.
import { chromium } from '@playwright/test';

const URL = process.env.OBS_URL || 'https://openbimstudio.amdghedy.workers.dev/';
const REPEATS = Number(process.argv[2] || 5);
const RATE = Number(process.argv[3] || 4);
const PROFILE = '/tmp/obs-landing-profile';

const ctx = await chromium.launchPersistentContext(PROFILE, {
  viewport: { width: 1440, height: 900 },
  args: ['--use-gl=swiftshader'],
});
const p = ctx.pages()[0] ?? (await ctx.newPage());
const cdp = await ctx.newCDPSession(p);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE });

const times = [];
for (let i = 0; i < REPEATS; i++) {
  const t0 = Date.now();
  await p.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await p.waitForSelector('.obs-home.is-open', { state: 'visible', timeout: 120000 });
  const ms = Date.now() - t0;
  const perf = await p.evaluate(() => Math.round(performance.now()));
  times.push(ms);
  console.log(JSON.stringify({ rep: i + 1, msFromGotoToLanding: ms, perfNowAtLanding: perf }));
  await p.waitForTimeout(1200);
}

const sorted = [...times].sort((a, b) => a - b);
const median = sorted[Math.floor(sorted.length / 2)];
console.log(JSON.stringify({ repeats: REPEATS, cpuThrottleRate: RATE, times, medianMs: median, url: URL }));
await ctx.close();
