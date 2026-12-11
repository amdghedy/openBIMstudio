import { chromium } from 'playwright';
const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();
let n = 0;
await page.route('**/m.js', async (route) => {
  n++;
  if (n === 1) return route.fulfill({ status: 200, contentType: 'application/javascript', body: '' });
  return route.continue();
});
await page.goto('http://127.0.0.1:4199/index.html');
await page.waitForTimeout(800);
const first = await page.evaluate(() => window.__log.slice());
await page.evaluate(() => window.__try());
await page.waitForTimeout(800);
const both = await page.evaluate(() => window.__log.slice());
console.log('requests for m.js:', n);
console.log(JSON.stringify(both, null, 1));
await browser.close();
