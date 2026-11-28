// 通过 GitHub API 提交（当 github.com:443 直连不通、但 api.github.com 可用时）
// 用法: node scripts/push-api.mjs
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OWNER = 'nissionlee';
const REPO = 'neon-tetris';
const BRANCH = 'main';
const API = 'https://api.github.com';

function git(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function token() {
  const out = execFileSync('git', ['credential', 'fill'], {
    cwd: root,
    input: 'protocol=https\nhost=github.com\n\n',
    encoding: 'utf8',
  });
  const line = out.split('\n').find((l) => l.startsWith('password='));
  if (!line) throw new Error('没有找到 GitHub 凭据');
  return line.slice('password='.length).trim();
}

const TOKEN = token();
const HEADERS = {
  Authorization: `token ${TOKEN}`,
  Accept: 'application/vnd.github+json',
  'User-Agent': 'neon-tetris-deploy',
  'Content-Type': 'application/json',
};

async function api(path, init = {}) {
  const res = await fetch(`${API}${path}`, { ...init, headers: { ...HEADERS, ...(init.headers || {}) } });
  const text = await res.text();
  if (!res.ok) throw new Error(`${init.method || 'GET'} ${path} -> ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

const localHead = git(['rev-parse', 'HEAD']);
const localMsg = git(['log', '-1', '--pretty=%B']);

const ref = await api(`/repos/${OWNER}/${REPO}/git/ref/heads/${BRANCH}`);
const remoteHead = ref.object.sha;

const baseCommit = await api(`/repos/${OWNER}/${REPO}/git/commits/${remoteHead}`);
const remoteTree = await api(`/repos/${OWNER}/${REPO}/git/trees/${baseCommit.tree.sha}?recursive=1`);
const remoteFiles = new Map(remoteTree.tree.filter((e) => e.type === 'blob').map((e) => [e.path, e.sha]));

// 本地可能没有远端那个 commit 对象（例如远端由 API 创建），所以按 blob 哈希逐个比较
const localFiles = new Map(
  git(['ls-tree', '-r', 'HEAD'])
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [meta, path] = line.split('\t');
      return [path, meta.split(/\s+/)[2]];
    }),
);

const changes = [];
for (const [path, sha] of localFiles) {
  if (remoteFiles.get(path) !== sha) changes.push({ status: 'M', path });
}
for (const path of remoteFiles.keys()) {
  if (!localFiles.has(path)) changes.push({ status: 'D', path });
}

if (changes.length === 0) {
  console.log('远端内容已经和本地一致，无需提交。');
  process.exit(0);
}

console.log(`远端 ${remoteHead.slice(0, 7)} ← 本地 ${localHead.slice(0, 7)}，${changes.length} 个文件变更`);

const entries = [];
for (const change of changes) {
  if (change.status.startsWith('D')) {
    entries.push({ path: change.path, mode: '100644', type: 'blob', sha: null });
    continue;
  }
  const content = readFileSync(join(root, change.path)).toString('base64');
  const blob = await api(`/repos/${OWNER}/${REPO}/git/blobs`, {
    method: 'POST',
    body: JSON.stringify({ content, encoding: 'base64' }),
  });
  entries.push({ path: change.path, mode: '100644', type: 'blob', sha: blob.sha });
  console.log(`  ↑ ${change.path}`);
}

const tree = await api(`/repos/${OWNER}/${REPO}/git/trees`, {
  method: 'POST',
  body: JSON.stringify({ base_tree: baseCommit.tree.sha, tree: entries }),
});
const commit = await api(`/repos/${OWNER}/${REPO}/git/commits`, {
  method: 'POST',
  body: JSON.stringify({ message: localMsg, tree: tree.sha, parents: [remoteHead] }),
});
await api(`/repos/${OWNER}/${REPO}/git/refs/heads/${BRANCH}`, {
  method: 'PATCH',
  body: JSON.stringify({ sha: commit.sha, force: false }),
});
console.log(`✓ 已通过 API 提交：${commit.sha.slice(0, 7)}`);
// 本地把 origin 指向新提交，方便之后正常 push / pull
try { git(['update-ref', `refs/remotes/origin/${BRANCH}`, commit.sha]); } catch (_) { /* ignore */ }
