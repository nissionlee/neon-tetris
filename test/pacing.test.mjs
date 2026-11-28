import assert from 'node:assert/strict';
import { Tetris, ROWS, COLS, MIN_DROP_INTERVAL, SPAWN_DELAY, LOCK_DELAY, HARD_DROP_COOLDOWN } from '../src/tetris.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

function freshGame() {
  const game = new Tetris({ rng: () => 0.42 });
  game.start();
  game.board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  game.piece = { type: 'T', rot: 0, x: 3, y: 18 };
  game.spawnDelay = 0;
  game.fallAcc = 0;
  return game;
}

console.log('NEON TETRIS pacing tests');

test('drop interval is gentle, monotonic and floored', () => {
  const game = new Tetris({ rng: () => 0.5 });
  const seen = [];
  for (let level = 1; level <= 25; level += 1) {
    game.level = level;
    const d = game.dropInterval();
    seen.push(d);
    assert.ok(d >= MIN_DROP_INTERVAL, `level ${level} interval ${d} below floor`);
  }
  for (let i = 1; i < seen.length; i += 1) {
    assert.ok(seen[i] <= seen[i - 1] + 1e-9, `interval should not increase at level ${i + 1}`);
  }
  assert.ok(seen[0] >= 0.9, 'level 1 should give at least ~0.9s to react');
  assert.ok(seen[9] >= 0.3, 'level 10 should still be around 0.3s');
});

test('a single frame can never drop more than one row (even after a hitch)', () => {
  const game = freshGame();
  game.level = 20;
  game.fallAcc = 0;
  let prev = game.piece.y;
  for (let i = 0; i < 3000; i += 1) {
    game.update(0.05);
    if (!game.piece) break;
    const dy = prev - game.piece.y;
    assert.ok(dy <= 1, `frame dropped ${dy} rows at once`);
    prev = game.piece.y;
    if (game.isGrounded()) break;
  }
});

test('very long frame does not queue up multiple rows', () => {
  const game = freshGame();
  game.level = 18;
  const before = game.piece.y;
  game.update(0.4);
  assert.ok(before - game.piece.y <= 1, 'one slow frame must move at most one row');
});

test('spawn delay holds a fresh piece still before gravity starts', () => {
  const game = new Tetris({ rng: () => 0.13 });
  game.start();
  game.board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  game.piece = { type: 'T', rot: 0, x: 3, y: 18 };
  game.spawnDelay = SPAWN_DELAY;
  const y0 = game.piece.y;
  const frame = 1 / 60;
  for (let t = 0; t < SPAWN_DELAY - 1e-6; t += frame) game.update(frame);
  assert.equal(game.piece.y, y0, 'piece should not fall during the entry delay');
  for (let i = 0; i < 240; i += 1) game.update(frame);
  assert.ok(game.piece.y < y0, 'piece should fall once the entry delay is over');
});

test('lock delay is long enough to nudge a grounded piece', () => {
  const game = freshGame();
  game.piece = { type: 'O', rot: 0, x: 3, y: 0 };
  game.update(LOCK_DELAY * 0.6);
  assert.ok(game.piece, 'piece should still be on the board before the lock delay elapses');
  game.move(1);
  assert.equal(game.piece.x, 4);
});

test('连点瞬降不会连着砸下好几块', () => {
  const game = new Tetris({ rng: () => 0.31 });
  game.start();
  game.board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  game.spawnDelay = 0;
  game.dropCooldown = 0;
  const before = game.pieces;
  assert.equal(game.hardDrop(), true, '第一次瞬降应该生效');
  // 手抖连点：全部应该被冷却/入场缓冲吃掉
  for (let i = 0; i < 6; i += 1) assert.equal(game.hardDrop(), false, '冷却期内的瞬降应该被忽略');
  assert.equal(game.pieces, before + 1, '只应该锁定一个方块');
});

test('冷却结束后瞬降恢复可用', () => {
  const game = new Tetris({ rng: () => 0.62 });
  game.start();
  game.board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  game.spawnDelay = 0;
  game.dropCooldown = 0;
  game.hardDrop();
  const frames = Math.ceil((SPAWN_DELAY + HARD_DROP_COOLDOWN) * 60) + 6;
  for (let i = 0; i < frames; i += 1) game.update(1 / 60);
  assert.equal(game.hardDrop(), true, '冷却结束后应该能再次瞬降');
});

test('新方块入场缓冲期间瞬降不生效', () => {
  const game = new Tetris({ rng: () => 0.77 });
  game.start();
  game.board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  game.spawnPiece();
  assert.ok(game.spawnDelay > 0, '刚出场应该处于入场缓冲');
  assert.equal(game.hardDrop(), false, '缓冲期内瞬降应该被忽略');
});

console.log(`\n${passed} pacing checks passed.`);
