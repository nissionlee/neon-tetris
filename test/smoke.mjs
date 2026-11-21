import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const root = resolve(process.cwd());
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
};
const server = createServer(async (req, res) => {
  try {
    let pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/') pathname = '/index.html';
    const filePath = normalize(join(root, decodeURIComponent(pathname)));
    if (!filePath.startsWith(root)) { res.writeHead(403); res.end(); return; }
    const data = await readFile(filePath);
    res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404); res.end('not found');
  }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const port = server.address().port;
await mkdir('test-artifacts', { recursive: true });

const executablePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const browser = await chromium.launch({
  headless: true,
  executablePath,
  args: ['--no-sandbox', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-dev-shm-usage'],
});

const errors = [];
const results = {};

async function setupPage(context) {
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push('pageerror: ' + error.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push('console: ' + msg.text());
  });
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__sceneReady === true, null, { timeout: 60000 });
  await page.waitForTimeout(900);
  return page;
}

const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await setupPage(desktop);
results.title = await page.evaluate(() => ({
  mode: document.body.dataset.mode,
  drawCalls: window.renderer.info.render.calls,
  triangles: window.renderer.info.render.triangles,
  canvas: [window.renderer.domElement.width, window.renderer.domElement.height],
  titleBest: document.querySelector('#title-best').textContent,
  errors: [],
}));
await page.screenshot({ path: 'test-artifacts/01-title.png' });

await page.click('#btn-start');
await page.waitForTimeout(1400);
await page.keyboard.press('ArrowLeft');
await page.keyboard.press('ArrowUp');
await page.waitForTimeout(200);
await page.keyboard.press('Space');
await page.waitForTimeout(700);
results.gameplay = await page.evaluate(() => {
  const api = window.__neonTetris;
  const s = api.snapshot();
  return {
    mode: s.mode,
    state: s.state,
    score: s.score,
    lines: s.lines,
    level: s.level,
    piece: s.piece?.type,
    queue: s.queue,
    drawCalls: window.renderer.info.render.calls,
    canvas: [window.renderer.domElement.width, window.renderer.domElement.height],
    hudScore: document.querySelector('#score').textContent,
    nextCanvas: [document.querySelector('#next-canvas').width, document.querySelector('#next-canvas').height],
  };
});
await page.screenshot({ path: 'test-artifacts/02-gameplay.png' });

const beforeClear = await page.evaluate(() => {
  const api = window.__neonTetris;
  for (let y = 0; y < 20; y += 1) for (let x = 0; x < 10; x += 1) api.game.board[y][x] = null;
  for (let x = 0; x < 9; x += 1) api.game.board[0][x] = 'T';
  api.game.piece = { type: 'I', rot: 1, x: 7, y: 0 };
  api.stage.setBoard(api.game.board, { immediate: true });
  api.game.hardDrop();
  return { lines: api.game.lines, score: api.game.score, state: api.game.state };
});
await page.waitForTimeout(160);
await page.screenshot({ path: 'test-artifacts/03-line-clear.png' });
await page.waitForTimeout(700);
const afterClear = await page.evaluate(() => {
  const s = window.__neonTetris.snapshot();
  return { lines: s.lines, score: s.score, state: s.state, piece: s.piece?.type };
});
results.clear = { beforeClear, afterClear };

await page.keyboard.press('p');
await page.waitForTimeout(400);
results.pause = await page.evaluate(() => ({
  mode: document.body.dataset.mode,
  pauseVisible: document.querySelector('#screen-pause').classList.contains('is-active'),
}));
await page.screenshot({ path: 'test-artifacts/04-pause.png' });
await page.click('#btn-resume');
await page.waitForTimeout(300);

await page.click('#btn-help');
await page.waitForTimeout(400);
results.help = await page.evaluate(() => ({
  mode: document.body.dataset.mode,
  helpVisible: document.querySelector('#screen-help').classList.contains('is-active'),
}));
await page.screenshot({ path: 'test-artifacts/05-help.png' });
await page.click('#btn-close-help');
await page.waitForTimeout(250);
await page.click('#btn-resume');
await page.waitForTimeout(300);

await page.evaluate(() => {
  const api = window.__neonTetris;
  for (let y = 0; y < 20; y += 1) for (let x = 0; x < 10; x += 1) api.game.board[y][x] = 'I';
  api.game.state = 'playing';
  api.game.spawnPiece();
});
await page.waitForTimeout(700);
results.gameover = await page.evaluate(() => ({
  mode: document.body.dataset.mode,
  overlay: document.querySelector('#screen-over').classList.contains('is-active'),
  finalScore: document.querySelector('#over-score').textContent,
  newBest: document.querySelector('#new-best').classList.contains('show'),
  best: document.querySelector('#best').textContent,
}));
await page.screenshot({ path: 'test-artifacts/06-gameover.png' });
await page.click('#btn-again');
await page.waitForTimeout(500);
results.restart = await page.evaluate(() => ({
  mode: document.body.dataset.mode,
  state: window.__neonTetris.game.state,
  score: window.__neonTetris.game.score,
}));

const mobile = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});
const mpage = await setupPage(mobile);
await mpage.screenshot({ path: 'test-artifacts/07-mobile-title.png' });
await mpage.tap('#btn-start');
await mpage.waitForTimeout(1200);
await mpage.screenshot({ path: 'test-artifacts/08-mobile-game.png' });
results.mobile = await mpage.evaluate(() => ({
  mode: document.body.dataset.mode,
  viewport: [window.innerWidth, window.innerHeight],
  scrollWidth: document.documentElement.scrollWidth,
  touchVisible: getComputedStyle(document.querySelector('#touch-controls')).display,
  mobileHudVisible: getComputedStyle(document.querySelector('#mobile-hud')).display,
  drawCalls: window.renderer.info.render.calls,
}));

results.errors = errors;
await browser.close();
await new Promise((ok) => server.close(ok));
console.log(JSON.stringify(results, null, 2));
if (errors.length) process.exit(1);
