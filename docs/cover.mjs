// Draws the pictures in this folder from cover.html. Needs Playwright.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const at = f => new URL(f, import.meta.url).pathname,
  b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 2080 }, deviceScaleFactor: 1.5 });
await p.goto('file://' + at('cover.html'));
await p.evaluate(() => document.fonts.ready);
for (const n of ['cover', 'social', 'video'])
  await p.locator('#' + n).screenshot({ path: at(n + '.jpg'), type: 'jpeg', quality: 92 });
const i = await b.newPage({ viewport: { width: 512, height: 512 } });
await i.goto('file://' + at('../icon.svg'));
await i.screenshot({ path: at('logo.png'), omitBackground: true });
await b.close();
