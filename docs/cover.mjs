// Draws the pictures in this folder from cover.html. Needs Playwright.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const at = f => new URL(f, import.meta.url).pathname, b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
await p.goto('file://' + at('cover.html')); await p.evaluate(() => document.fonts.ready);
const shot = (f, clip) => p.screenshot({ path: at(f), type: 'jpeg', quality: 92, clip });
await shot('cover.jpg');
await shot('social.jpg', { x: 0, y: 60, width: 1920, height: 960 }); // 2:1, for GitHub's social preview
await p.evaluate(() => document.body.classList.add('video')); await shot('video.jpg');
const i = await b.newPage({ viewport: { width: 512, height: 512 } });
await i.goto('file://' + at('../icon.svg')); await i.screenshot({ path: at('logo.png'), omitBackground: true });
await b.close();
