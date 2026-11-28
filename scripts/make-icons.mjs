// 生成 PWA 图标（纯黑白 T 字块，和墨水屏主题一致）
// 用法: node scripts/make-icons.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'assets', 'icons');
mkdirSync(outDir, { recursive: true });

const SIZES = [
  { file: 'icon-192.png', size: 192, fill: 0.66 },
  { file: 'icon-512.png', size: 512, fill: 0.66 },
  { file: 'icon-maskable-512.png', size: 512, fill: 0.5 },
  { file: 'apple-touch-icon.png', size: 180, fill: 0.66 },
];

const browser = await chromium.launch({
  headless: true,
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage();

for (const { file, size, fill } of SIZES) {
  const dataUrl = await page.evaluate(({ size, fill }) => {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);

    // T 字块：3 格宽，2 格高，上方中间一格
    const cells = [[0, 1], [1, 1], [2, 1], [1, 2]];
    const box = size * fill;
    const cell = box / 3;
    const ox = (size - box) / 2;
    const oy = (size - box) / 2;
    const gap = Math.max(1, Math.round(cell * 0.08));
    ctx.fillStyle = '#111111';
    for (const [cx, cy] of cells) {
      ctx.fillRect(
        Math.round(ox + cx * cell + gap),
        Math.round(oy + (2 - cy) * cell + gap),
        Math.round(cell - gap * 2),
        Math.round(cell - gap * 2),
      );
    }
    return canvas.toDataURL('image/png');
  }, { size, fill });

  const base64 = dataUrl.split(',')[1];
  writeFileSync(join(outDir, file), Buffer.from(base64, 'base64'));
  console.log(`  ✓ ${file} (${size}×${size})`);
}

await browser.close();
console.log('icons done.');
