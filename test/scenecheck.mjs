import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { chromium } from 'playwright-core';

/**
 * 场景渲染回归测试（需要 WebGL + Chrome）
 * 1. 消行后堆叠必须整体认出「下沉后的真实坐标」，不能塌到最底下一格
 * 2. 落点虚影必须贴着堆叠顶面，不能浮在半空
 * 3. 背景装饰（星星 / 光环）必须整体在棋盘平面之后，不能挡在方块前面
 */

const root = resolve(process.cwd());
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png' };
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
await mkdir('test-artifacts', { recursive: true });

const browser = await chromium.launch({
  headless: true,
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  args: ['--no-sandbox', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-dev-shm-usage'],
});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

const failures = [];
function check(name, ok, detail = '') {
  console.log(`  ${ok ? 'ok ' : 'FAIL'}  ${name}${ok ? '' : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__sceneReady === true);
await page.waitForTimeout(400);
await page.click('#btn-start');
await page.waitForTimeout(400);

console.log('NEON TETRIS scene render checks');

// --- 场景 1：消行后堆叠重排 -------------------------------------------------
await page.evaluate(() => {
  const api = window.__neonTetris;
  const g = api.game;
  g.dropInterval = () => 5;
  const B = g.board;
  for (let y = 0; y < 20; y += 1) for (let x = 0; x < 10; x += 1) B[y][x] = null;
  for (let x = 4; x < 10; x += 1) B[0][x] = 'J';
  for (let y = 1; y < 6; y += 1) for (let x = 5; x < 9; x += 1) B[y][x] = 'L';
  api.stage.setBoard(B, { immediate: true });
  g.piece = { type: 'I', rot: 0, x: 0, y: 8 };
  api.stage.setActive(g.clonePiece(g.piece), { spawn: false });
  g.hardDrop();
});
await page.waitForTimeout(1400);
const afterClear = await page.evaluate(() => {
  const api = window.__neonTetris;
  const g = api.game;
  const blocks = api.stage.boardGroup.children.map((c) => ({
    col: Math.round(c.position.x + 4.5),
    y: c.position.y,
  }));
  const logic = g.board.map((row, y) => ({ y, n: row.filter(Boolean).length })).filter((r) => r.n > 0);
  return { blocks, logic, ghostY: api.stage.ghostGroup?.position.y, ghostExpect: g.getGhostY() };
});
const offGrid = afterClear.blocks.filter((b) => Math.abs(b.y - (Math.round(b.y - 0.5) + 0.5)) > 0.01);
check('消行后方块全部落在整格上', offGrid.length === 0, JSON.stringify(offGrid.slice(0, 4)));
const drawnRows = {};
for (const b of afterClear.blocks) drawnRows[Math.round(b.y - 0.5)] = (drawnRows[Math.round(b.y - 0.5)] || 0) + 1;
const rowMismatch = afterClear.logic.filter((r) => drawnRows[r.y] !== r.n);
check('渲染行与逻辑棋盘一致', rowMismatch.length === 0, JSON.stringify(rowMismatch));
check('堆叠没有塌成一格', Object.keys(drawnRows).length === afterClear.logic.length, JSON.stringify(drawnRows));
check('落点虚影贴合堆叠顶面', Math.abs(afterClear.ghostY - afterClear.ghostExpect) < 0.01, `${afterClear.ghostY} vs ${afterClear.ghostExpect}`);

await page.screenshot({ path: 'test-artifacts/scenecheck-clear.png' });

// --- 场景 2：背景装饰必须在棋盘之后 -----------------------------------------
const depth = await page.evaluate(() => {
  const s = window.__neonTetris.stage;
  s.scene.updateMatrixWorld(true);
  const skip = new Set([s.well, s.boardGroup, s.activeGroup, s.ghostGroup, s.floorGrid]);
  const rows = [];
  s.scene.traverse((o) => {
    if (!o.geometry || (!o.isMesh && !o.isPoints && !o.isLineSegments)) return;
    if (o.userData && o.userData.background) return;
    let p = o;
    while (p) { if (skip.has(p)) return; p = p.parent; }
    o.geometry.computeBoundingBox();
    const bb = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld);
    // 天空球、地面、地面贴花、地面圆环都在棋盘下方或包裹全场，不参与比较
    if (bb.max.y < -0.5) return;
    // 只看会不会盖到棋盘（含边框）正前方的物体，两侧的装饰不挡视线
    if (bb.min.x > 6.2 || bb.max.x < -6.2) return;
    if (bb.max.z > 0.2) {
      const chain = [];
      let q = o;
      while (q) { chain.push(`${q.type}@${q.position.x.toFixed(1)},${q.position.y.toFixed(1)},${q.position.z.toFixed(1)}`); q = q.parent; }
      rows.push({ zMax: +bb.max.z.toFixed(2), yMax: +bb.max.y.toFixed(1), chain: chain.join(' < ') });
    }
  });
  return rows;
});
check('没有背景装饰越过棋盘平面', depth.length === 0, JSON.stringify(depth));

// --- 场景 3：连续下落时虚影实时跟随 -----------------------------------------
await page.evaluate(() => {
  const api = window.__neonTetris;
  const g = api.game;
  g.dropInterval = () => 0.2;
  const B = g.board;
  for (let y = 0; y < 20; y += 1) for (let x = 0; x < 10; x += 1) B[y][x] = null;
  for (let x = 0; x < 10; x += 1) B[0][x] = 'T';
  for (let y = 0; y < 5; y += 1) B[y + 1][2] = 'T';
  api.stage.setBoard(B, { immediate: true });
  g.piece = { type: 'S', rot: 0, x: 3, y: 16 };
  api.stage.setActive(g.clonePiece(g.piece), { spawn: false });
});
let maxErr = 0;
let maxLag = 0;
for (let i = 0; i < 40; i += 1) {
  await page.waitForTimeout(70);
  const s = await page.evaluate(() => {
    const api = window.__neonTetris;
    if (!api.game.piece) return null;
    return {
      ghost: api.stage.ghostGroup?.position.y,
      expect: api.game.getGhostY(),
      visual: api.stage.activeGroup.position.y,
      logical: api.game.piece.y,
    };
  });
  if (!s) break;
  maxErr = Math.max(maxErr, Math.abs(s.ghost - s.expect));
  maxLag = Math.max(maxLag, Math.abs(s.visual - s.logical));
}
check('虚影坐标逐帧跟随逻辑', maxErr < 0.01, `max err ${maxErr}`);
check('活动方块不再落后于逻辑坐标', maxLag < 0.01, `max lag ${maxLag}`);

check('页面无 JS 报错', errors.length === 0, errors.join(' | '));

await browser.close();
await new Promise((ok) => server.close(ok));

if (failures.length) {
  console.error(`\n${failures.length} scene check(s) failed.`);
  process.exit(1);
}
console.log('\nall scene checks passed.');
