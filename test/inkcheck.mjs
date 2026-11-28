import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { chromium } from 'playwright-core';

/**
 * 墨水屏模式回归测试
 * 设备基准：汉王 Clear7 Turbo —— 7 英寸 1680×1264 / 300PPI / Android 14
 *  - 竖屏 CSS 视口约 632×840（DPR 2）
 *  - 部分电纸书把 DPR 设成 1，此时 CSS 视口就是 1264×1680
 */

const root = resolve(process.cwd());
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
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

async function runDevice({ width, height, dpr, tag, mobile = true, query = '?ink=1' }) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: dpr,
    isMobile: mobile,
    hasTouch: true,
    userAgent: mobile
      ? 'Mozilla/5.0 (Linux; Android 14; Hanvon Clear7 Turbo) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36'
      : undefined,
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await page.goto(`http://127.0.0.1:${port}/${query}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__sceneReady === true, null, { timeout: 60000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `test-artifacts/ink-${tag}-title.png` });

  const boot = await page.evaluate(() => ({
    ink: window.__neonTetris.getInk(),
    bodyInk: document.body.dataset.ink,
    dpr: window.__neonTetris.stage.renderer.getPixelRatio(),
    bloom: window.__neonTetris.stage.bloom.enabled,
    shadows: window.__neonTetris.stage.renderer.shadowMap.enabled,
    tone: window.__neonTetris.stage.renderer.toneMapping,
    drawCalls: window.__neonTetris.stage.renderer.info.render.calls,
  }));

  await page.click('#btn-start');
  await page.waitForTimeout(900);
  await page.screenshot({ path: `test-artifacts/ink-${tag}-game.png` });

  // 按需重绘：静止 1.6s，渲染帧数应该几乎不增长
  const frame0 = await page.evaluate(() => window.__neonTetris.stage.renderer.info.render.frame);
  await page.waitForTimeout(1600);
  const frame1 = await page.evaluate(() => window.__neonTetris.stage.renderer.info.render.frame);

  const layout = await page.evaluate(() => {
    const s = window.__neonTetris.stage;
    const cam = s.camera;
    const P = (x, y) => {
      const v = s.scene.position.clone().set(x, y, 0).project(cam);
      return [Math.round((v.x * 0.5 + 0.5) * innerWidth), Math.round((-v.y * 0.5 + 0.5) * innerHeight)];
    };
    const b = P(0, 0);
    const t = P(0, 20);
    const l = P(-5, 10);
    const r = P(5, 10);
    const box = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
        display: cs.display,
        w: Math.round(rect.width), h: Math.round(rect.height),
      };
    };
    const btns = [...document.querySelectorAll('.touch-btn')].map((el) => {
      const rect = el.getBoundingClientRect();
      return { action: el.dataset.action, w: Math.round(rect.width), h: Math.round(rect.height) };
    });
    return {
      inner: [innerWidth, innerHeight],
      board: { left: l[0], right: r[0], top: t[1], bottom: b[1] },
      touch: box('#touch-controls'),
      hud: box('#mobile-hud'),
      desktopHud: box('#hud'),
      btns,
      scrollW: document.documentElement.scrollWidth,
      bodyBg: getComputedStyle(document.body).backgroundColor,
    };
  });

  // 虚拟按键真的能操作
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
  return { tag, boot, layout, frames: frame1 - frame0, before, afterLeft, rotBefore, rotAfter, paused, dropBefore, dropAfter, errors };
}

console.log('NEON TETRIS ink mode checks');
const portrait = await runDevice({ width: 632, height: 840, dpr: 2, tag: 'hanvon-632x840' });
const raw = await runDevice({ width: 1264, height: 1680, dpr: 1, tag: 'hanvon-1264x1680' });

// 手动开关：从霓虹模式切到墨水屏再切回来
async function runToggle() {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(`http://127.0.0.1:${port}/?ink=0`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__sceneReady === true, null, { timeout: 60000 });
  await page.waitForTimeout(400);
  await page.click('#btn-start');
  await page.waitForTimeout(700);
  const before = await page.evaluate(() => ({
    ink: window.__neonTetris.getInk(),
    bg: '#' + window.__neonTetris.stage.scene.background.getHexString(),
    bloom: window.__neonTetris.stage.bloom.enabled,
  }));
  await page.click('#btn-ink');
  await page.waitForTimeout(800);
  const after = await page.evaluate(() => ({
    ink: window.__neonTetris.getInk(),
    bodyInk: document.body.dataset.ink,
    bg: '#' + window.__neonTetris.stage.scene.background.getHexString(),
    bloom: window.__neonTetris.stage.bloom.enabled,
    dpr: window.__neonTetris.stage.renderer.getPixelRatio(),
    touch: getComputedStyle(document.querySelector('#touch-controls')).display,
  }));
  await page.screenshot({ path: 'test-artifacts/ink-toggle.png' });
  await page.click('#btn-ink');
  await page.waitForTimeout(600);
  const back = await page.evaluate(() => ({
    ink: window.__neonTetris.getInk(),
    bg: '#' + window.__neonTetris.stage.scene.background.getHexString(),
    bloom: window.__neonTetris.stage.bloom.enabled,
  }));
  // 切到墨水屏后刷新页面，偏好应该被记住
  await page.click('#btn-ink');
  await page.waitForTimeout(500);
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__sceneReady === true, null, { timeout: 60000 });
  await page.waitForTimeout(300);
  const remembered = await page.evaluate(() => window.__neonTetris.getInk());
  await page.evaluate(() => localStorage.removeItem('neon-tetris-ink'));
  await ctx.close();
  return { before, after, back, remembered, errors };
}

const toggle = await runToggle();
console.log('\n[手动切换]');
check('默认是霓虹模式', toggle.before.ink === false);
check('点击「墨」切到墨水屏', toggle.after.ink === true && toggle.after.bodyInk === '1');
check('切换后底变纸白、关光晕', toggle.after.bg === '#ffffff' && toggle.after.bloom === false && Math.abs(toggle.after.dpr - 1) < 1e-6, JSON.stringify(toggle.after));
check('切换后虚拟按键出现', toggle.after.touch === 'flex', toggle.after.touch);
check('可以切回霓虹模式', toggle.back.ink === false && toggle.back.bloom === true && toggle.back.bg === '#03020a', JSON.stringify(toggle.back));
check('刷新后还记得墨水屏选择', toggle.remembered === true);
check('手动切换无报错', toggle.errors.length === 0, toggle.errors.join(' | '));

for (const res of [portrait, raw]) {
  const { tag, boot, layout } = res;
  console.log(`\n[${tag}] ${layout.inner.join('×')}`);
  check(`${tag} 自动进入墨水屏模式`, boot.ink === true && boot.bodyInk === '1');
  check(`${tag} 像素比压到 1`, boot.dpr === 1, String(boot.dpr));
  check(`${tag} 关闭光晕与阴影`, boot.bloom === false && boot.shadows === false);
  check(`${tag} 虚拟按键可见`, layout.touch && layout.touch.display === 'flex', JSON.stringify(layout.touch));
  check(`${tag} 按键尺寸足够大`, layout.btns.every((b) => b.w >= 58 && b.h >= 58), JSON.stringify(layout.btns));
  check(`${tag} 桌面侧栏已隐藏`, layout.desktopHud.display === 'none');
  check(`${tag} 小屏 HUD 已显示`, layout.hud && layout.hud.display === 'flex');
  check(`${tag} 按键不与棋盘重叠`, !overlap(layout.board, layout.touch), `${JSON.stringify(layout.board)} vs ${JSON.stringify(layout.touch)}`);
  check(`${tag} 无横向滚动`, layout.scrollW <= layout.inner[0]);
  check(`${tag} 静止时不持续重绘`, res.frames <= 3, `${res.frames} 帧/1.6s`);
  check(`${tag} 左移按键生效`, res.afterLeft === res.before - 1, `${res.before} → ${res.afterLeft}`);
  const rotOk = res.rotBefore.type === 'O'
    ? res.rotAfter.rot === 0
    : res.rotAfter.rot === (res.rotBefore.rot + 1) % 4;
  check(`${tag} 旋转按键生效`, rotOk, `${res.rotBefore.type} ${res.rotBefore.rot} → ${res.rotAfter.rot}`);
  check(`${tag} 暂停按键生效`, res.paused === 'paused', res.paused);
  check(`${tag} 连点 DROP 只落一块`, res.dropAfter === res.dropBefore + 1, `${res.dropBefore} → ${res.dropAfter}`);
  check(`${tag} 无 JS 报错`, res.errors.length === 0, res.errors.join(' | '));
}

await browser.close();
await new Promise((ok) => server.close(ok));

if (failures.length) {
  console.error(`\n${failures.length} ink check(s) failed.`);
  process.exit(1);
}
console.log('\nall ink checks passed.');
