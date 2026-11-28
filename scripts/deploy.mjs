#!/usr/bin/env node
/**
 * 把静态文件整理到 dist/ 再交给 wrangler 发布到 Cloudflare Pages。
 * 只做「复制 + 部署」，不会删除工作区里的任何源文件。
 *
 * 用法： node scripts/deploy.mjs            （发布到 production）
 *        node scripts/deploy.mjs --preview  （发预览环境）
 */
import { mkdirSync, copyFileSync, existsSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const preview = process.argv.includes('--preview');

const FILES = ['index.html', 'app.js', 'styles.css', 'sw.js', 'manifest.webmanifest', 'README.md', 'THIRD_PARTY_NOTICES.md'];

mkdirSync(dist, { recursive: true });
for (const file of FILES) {
  const from = join(root, file);
  if (!existsSync(from)) throw new Error(`缺少文件：${file}`);
  copyFileSync(from, join(dist, file));
}

// 注意：Windows 上 fs.cpSync 同步整个目录会直接让 Node 崩溃（0xC0000409），
// 这里改用 robocopy 镜像 assets/。
const mirror = spawnSync('robocopy', [join(root, 'assets'), join(dist, 'assets'), '/MIR', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/R:1', '/W:1'], { stdio: 'ignore' });
if ((mirror.status ?? 1) >= 8) throw new Error(`复制 assets 失败（robocopy code ${mirror.status}）`);

const headers = `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Cache-Control: public, max-age=600

/assets/*
  Cache-Control: public, max-age=31536000, immutable
`;
writeFileSync(join(dist, '_headers'), headers);

const args = ['pages', 'deploy', 'dist', '--project-name=neon-tetris'];
if (!preview) args.push('--branch=main');
args.push('--commit-dirty=true');

// 直接用 node 跑 wrangler 的入口脚本：路径带空格时也能正常工作
const cli = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const result = existsSync(cli)
  ? spawnSync(process.execPath, [cli, ...args], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
  })
  : spawnSync(process.platform === 'win32' ? 'wrangler.cmd' : 'wrangler', args, {
    cwd: root,
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
  });
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
