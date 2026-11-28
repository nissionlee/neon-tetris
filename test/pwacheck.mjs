import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { chromium } from 'playwright-core';

/**
 * PWA 回归测试：manifest 合法、service worker 能装、断网还能打开
 */
const root = resolve(process.cwd());
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};
const server = createServer(async (req, res) => {
  try {
    let p = new URL(req.url, 'http://x').pathname;
    if (p === '/') p = '/index.html';
    const f = normalize(join(root, decodeURIComponent(p)));
    if (!f.startsWith(root)) { res.writeHead(403); res.end(); return; }
    const d = await readFile(f);
    res.writeHead(200, { 'Content-Type': MIME[extname(f)] || 'application/octet-stream' });
    res.end(d);
  } catch { res.writeHead(404); res.end('not found'); }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const port = server.address().port;

const failures = [];
function check(name, ok, detail = '') {
  console.log(`  ${ok ? 'ok ' : 'FAIL'}  ${name}${ok ? '' : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

const browser = await chromium.launch({
  headless: true,
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const ctx = await browser.newContext({ viewport: { width: 900, height: 700 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

console.log('NEON TETRIS PWA checks');
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__sceneReady === true, null, { timeout: 60000 });

const manifest = await page.evaluate(async () => {
  const href = document.querySelector('link[rel="manifest"]')?.getAttribute('href');
  if (!href) return null;
  const res = await fetch(href);
  return { status: res.status, data: await res.json() };
});
check('页面声明了 manifest', !!manifest && manifest.status === 200);
check('manifest 有名称与图标', !!manifest?.data?.name && Array.isArray(manifest?.data?.icons) && manifest.data.icons.length >= 2, JSON.stringify(manifest?.data?.icons));
check('display 为 standalone', manifest?.data?.display === 'standalone', manifest?.data?.display);
check('有 maskable 图标', manifest?.data?.icons?.some((i) => String(i.purpose).includes('maskable')));
check('图标文件可访问', await page.evaluate(async (icons) => {
  for (const icon of icons) {
    const res = await fetch(icon.src);
    if (!res.ok) return false;
  }
  return true;
}, manifest?.data?.icons || []));

const sw = await page.evaluate(async () => {
  if (!('serviceWorker' in navigator)) return null;
  const reg = await navigator.serviceWorker.ready;
  return {
    scope: reg.scope,
    state: reg.active?.state || null,
    controlled: !!navigator.serviceWorker.controller,
  };
});
check('service worker 已激活', !!sw && sw.state === 'activated', JSON.stringify(sw));

// 断网重载：应该由 SW 缓存兜底
await page.evaluate(async () => {
  const reg = await navigator.serviceWorker.ready;
  return !!reg.active;
});
await ctx.setOffline(true);
let offlineOk = false;
let offlineInfo = '';
try {
  await page.reload({ waitUntil: 'load', timeout: 30000 });
  offlineOk = await page.evaluate(() => !!window.__neonTetris && document.body.dataset.loaded === '1');
} catch (err) {
  offlineInfo = err.message;
}
check('断网后仍能打开（离线缓存生效）', offlineOk, offlineInfo);
await ctx.setOffline(false);

check('无 JS 报错', errors.length === 0, errors.join(' | '));

await ctx.close();
await browser.close();
await new Promise((ok) => server.close(ok));

if (failures.length) {
  console.error(`\n${failures.length} PWA check(s) failed.`);
  process.exit(1);
}
console.log('\nall PWA checks passed.');
