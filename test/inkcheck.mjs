import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { chromium } from 'playwright-core';

/**
 * 墨水屏模式回归测试（Canvas2D 渲染器）
 * 设备基准：汉王 Clear7 Turbo —— 7 英寸 1680×1264 / 300PPI / Android 14
 *  - 竖屏 CSS 视口约 632×840（DPR 2）
 *  - 部分电纸书把 DPR 设成 1，此时 CSS 视口就是 1264×1680
 */

const root = resolve(process.cwd());
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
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

const failures = [];
function check(name, ok, detail = '') {
  console.log(`  ${ok ? 'ok ' : 'FAIL'}  ${name}${ok ? '' : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}
const overlap = (a, b) => !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);

async function runDevice({ width, height, dpr, tag, query = '?ink=1' }) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: dpr,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Hanvon Clear7 Turbo) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36',
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await page.goto(`http://127.0.0.1:${port}/${query}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__sceneReady === true, null, { timeout: 60000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `test-artifacts/ink-${tag}-title.png` });

  const boot = await page.evaluate(() => {
    const s = window.__neonTetris.stage;
    const c = s.canvas;
    return {
      ink: window.__neonTetris.getInk(),
      bodyInk: document.body.dataset.ink,
      isFlat: s.isFlat === true,
      hasRenderer: !!s.renderer,
      canvasW: c.width,
      canvasH: c.height,
      cssW: c.clientWidth,
      dpr: Math.min(window.devicePixelRatio || 1, 2),
      sceneCtx: document.getElementById('scene').getContext('2d') === s.ctx,
      hasComposer: !!s.composer,
    };
  });

  await page.click('#btn-start');
  await page.waitForTimeout(700);

  // 铺一个确定的棋盘：底部三行满行，便于统计像素
  await page.evaluate(() => {
    const api = window.__neonTetris;
    const g = api.game;
    g.dropInterval = () => 6;
    const B = g.board;
    for (let y = 0; y < 20; y += 1) for (let x = 0; x < 10; x += 1) B[y][x] = null;
    for (let y = 0; y < 3; y += 1) for (let x = 0; x < 10; x += 1) B[y][x] = 'T';
    api.stage.setBoard(B, { immediate: true });
    g.piece = { type: 'L', rot: 0, x: 3, y: 14 };
    const p = g.clonePiece(g.piece);
    api.stage.setActive(p);
    api.stage.setGhost(p, g.getGhostY());
    api.stage.render();
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `test-artifacts/ink-${tag}-game.png` });

  // 像素统计：只应该有「黑」和「白 / 浅灰网格」，几乎没有中灰
  const pixels = await page.evaluate(() => {
    const s = window.__neonTetris.stage;
    const { ox, oy, cell } = s.layout;
    const w = cell * 10;
    const h = cell * 20;
    const data = s.ctx.getImageData(ox, oy, w, h).data;
    let dark = 0;
    let mid = 0;
    let light = 0;
    for (let i = 0; i < data.length; i += 4) {
      const lum = (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114);
      if (lum < 50) dark += 1;
      else if (lum > 200) light += 1;
      else mid += 1;
    }
    const total = dark + mid + light;
    return {
      dark: +(dark / total).toFixed(3),
      mid: +(mid / total).toFixed(3),
      light: +(light / total).toFixed(3),
      cell,
      blockPx: w,
    };
  });

  // 按需重绘：静止 1.6s 不应该继续画
  const draws0 = await page.evaluate(() => window.__neonTetris.stage.drawCount);
  await page.waitForTimeout(1600);
  const draws1 = await page.evaluate(() => window.__neonTetris.stage.drawCount);

  const layout = await page.evaluate(() => {
    const s = window.__neonTetris.stage;
    const { ox, oy, cell } = s.layout;
    const dpr = s.dpr;
    const box = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, display: getComputedStyle(el).display, w: Math.round(r.width), h: Math.round(r.height) };
    };
    return {
      inner: [innerWidth, innerHeight],
      board: { left: ox / dpr, top: oy / dpr, right: (ox + cell * 10) / dpr, bottom: (oy + cell * 20) / dpr },
      touch: box('#touch-controls'),
      hud: box('#mobile-hud'),
      desktopHud: box('#hud'),
      btns: [...document.querySelectorAll('.touch-btn')].map((el) => {
        const r = el.getBoundingClientRect();
        return { action: el.dataset.action, w: Math.round(r.width), h: Math.round(r.height) };
      }),
      nextChip: (() => { const e = document.querySelector('#m-next-chip'); if (!e) return null; return { display: getComputedStyle(e).display, cells: e.children.length }; })(),
      scrollW: document.documentElement.scrollWidth,
    };
  });

  const before = await page.evaluate(() => window.__neonTetris.game.piece?.x ?? null);
  await page.tap('.touch-btn[data-action="left"]');
  await page.waitForTimeout(250);
  const afterLeft = await page.evaluate(() => window.__neonTetris.game.piece?.x ?? null);
  const rotBefore = await page.evaluate(() => ({ rot: window.__neonTetris.game.piece?.rot ?? null, type: window.__neonTetris.game.piece?.type }));
  await page.tap('.touch-btn[data-action="rotate"]');
  await page.waitForTimeout(250);
  const rotAfter = await page.evaluate(() => ({ rot: window.__neonTetris.game.piece?.rot ?? null, type: window.__neonTetris.game.piece?.type }));

  await page.tap('.touch-btn[data-action="pause"]');
  await page.waitForTimeout(400);
  const paused = await page.evaluate(() => document.body.dataset.mode);
  await page.evaluate(() => { document.querySelector('#btn-resume')?.click(); });
  await page.waitForTimeout(300);

  // 连点 DROP：只应该锁定一个方块（同步派发 pointerdown，模拟手指连点）
  await page.waitForTimeout(400);
  const dropBefore = await page.evaluate(() => window.__neonTetris.game.pieces);
  await page.evaluate(() => {
    const btn = document.querySelector('.touch-btn[data-action="drop"]');
    for (let i = 0; i < 6; i += 1) {
      btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'touch' }));
    }
  });
  await page.waitForTimeout(300);
  const dropAfter = await page.evaluate(() => window.__neonTetris.game.pieces);

  await ctx.close();
  return { tag, boot, layout, pixels, draws: draws1 - draws0, before, afterLeft, rotBefore, rotAfter, paused, dropBefore, dropAfter, errors };
}

console.log('NEON TETRIS ink mode checks (Canvas2D)');
const portrait = await runDevice({ width: 632, height: 840, dpr: 2, tag: 'hanvon-632x840' });
const raw = await runDevice({ width: 1264, height: 1680, dpr: 1, tag: 'hanvon-1264x1680' });

for (const res of [portrait, raw]) {
  const { tag, boot, layout, pixels } = res;
  console.log(`\n[${tag}] ${layout.inner.join('×')}`);
  check(`${tag} 自动进入墨水屏模式`, boot.ink === true && boot.bodyInk === '1');
  check(`${tag} 用 Canvas2D 而不是 WebGL`, boot.isFlat === true && boot.hasRenderer === false);
  check(`${tag} 画布按设备像素渲染`, boot.canvasW === Math.round(boot.cssW * boot.dpr), `${boot.canvasW} vs ${boot.cssW}×${boot.dpr}`);
  check(`${tag} 没有 WebGL 上下文 / 后处理`, boot.sceneCtx === true && boot.hasComposer === false, JSON.stringify(boot));
  check(`${tag} 虚拟按键可见`, layout.touch && layout.touch.display === 'flex');
  check(`${tag} 按键尺寸足够大`, layout.btns.every((b) => b.w >= 58 && b.h >= 58), JSON.stringify(layout.btns));
  check(`${tag} 桌面侧栏已隐藏`, layout.desktopHud.display === 'none');
  check(`${tag} 小屏 HUD 已显示`, layout.hud && layout.hud.display === 'flex');
  check(`${tag} NEXT 用 DOM 缩略图`, layout.nextChip && layout.nextChip.display === 'grid' && layout.nextChip.cells >= 4, JSON.stringify(layout.nextChip));
  check(`${tag} 按键不与棋盘重叠`, !overlap(layout.board, layout.touch), `${JSON.stringify(layout.board)} vs ${JSON.stringify(layout.touch)}`);
  check(`${tag} 棋盘在 HUD 下方`, layout.board.top >= layout.hud.bottom - 1, `${layout.board.top} vs ${layout.hud.bottom}`);
  check(`${tag} 无横向滚动`, layout.scrollW <= layout.inner[0]);
  check(`${tag} 只有黑白两色（中灰 < 8%）`, pixels.mid < 0.08 && pixels.dark > 0.05, JSON.stringify(pixels));
  check(`${tag} 静止时不重绘`, res.draws <= 2, `${res.draws} 次/1.6s`);
  check(`${tag} 左移按键生效`, res.afterLeft === res.before - 1, `${res.before} → ${res.afterLeft}`);
  const rotOk = res.rotBefore.type === 'O' ? res.rotAfter.rot === 0 : res.rotAfter.rot === (res.rotBefore.rot + 1) % 4;
  check(`${tag} 旋转按键生效`, rotOk, `${res.rotBefore.type} ${res.rotBefore.rot} → ${res.rotAfter.rot}`);
  check(`${tag} 暂停按键生效`, res.paused === 'paused', res.paused);
  check(`${tag} 连点 DROP 只落一块`, res.dropAfter === res.dropBefore + 1, `${res.dropBefore} → ${res.dropAfter}`);
  check(`${tag} 无 JS 报错`, res.errors.length === 0, res.errors.join(' | '));
}

// 手动切换：会重载页面切换渲染管线
async function runToggle() {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(`http://127.0.0.1:${port}/?ink=0`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__sceneReady === true, null, { timeout: 60000 });
  const before = await page.evaluate(() => ({ ink: window.__neonTetris.getInk(), flat: window.__neonTetris.stage.isFlat === true }));

  await page.click('#btn-ink');
  await page.waitForFunction(() => window.__neonTetris?.stage?.isFlat === true, null, { timeout: 30000 });
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => ({
    ink: window.__neonTetris.getInk(),
    flat: window.__neonTetris.stage.isFlat === true,
    bodyInk: document.body.dataset.ink,
    saved: localStorage.getItem('neon-tetris-ink'),
    touch: getComputedStyle(document.querySelector('#touch-controls')).display,
  }));
  await page.screenshot({ path: 'test-artifacts/ink-toggle.png' });

  await page.click('#btn-ink');
  await page.waitForFunction(() => window.__neonTetris && !window.__neonTetris.stage?.isFlat, null, { timeout: 30000 });
  const back = await page.evaluate(() => ({ ink: window.__neonTetris.getInk(), flat: window.__neonTetris.stage.isFlat === true }));
  await page.evaluate(() => localStorage.removeItem('neon-tetris-ink'));
  await ctx.close();
  return { before, after, back, errors };
}

const toggle = await runToggle();
console.log('\n[手动切换]');
check('默认是霓虹模式（WebGL）', toggle.before.ink === false && toggle.before.flat === false);
check('点击「墨」切到 Canvas2D 墨水屏', toggle.after.ink === true && toggle.after.flat === true && toggle.after.bodyInk === '1', JSON.stringify(toggle.after));
check('切换后偏好被记住', toggle.after.saved === '1');
check('可以切回霓虹模式', toggle.back.ink === false && toggle.back.flat === false, JSON.stringify(toggle.back));
check('手动切换无报错', toggle.errors.length === 0, toggle.errors.join(' | '));

await browser.close();
await new Promise((ok) => server.close(ok));

if (failures.length) {
  console.error(`\n${failures.length} ink check(s) failed.`);
  process.exit(1);
}
console.log('\nall ink checks passed.');
