import assert from 'node:assert/strict';
import { Tetris, TYPES, SHAPES, COLS, ROWS } from '../src/tetris.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}`);
    throw error;
  }
}

console.log('NEON TETRIS logic tests');

test('all seven pieces have four cells in every rotation', () => {
  for (const type of TYPES) {
    for (let rot = 0; rot < 4; rot += 1) {
      assert.equal(SHAPES[type][rot].length, 4, `${type} rot ${rot}`);
      const unique = new Set(SHAPES[type][rot].map(([x, y]) => `${x},${y}`));
      assert.equal(unique.size, 4, `${type} rot ${rot} has duplicates`);
    }
  }
});

test('7-bag contains each piece once per bag', () => {
  let seed = 123456789;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const game = new Tetris({ rng });
  const drawn = [];
  for (let i = 0; i < 70; i += 1) drawn.push(game.nextType());
  for (let bag = 0; bag < 10; bag += 1) {
    const slice = drawn.slice(bag * 7, bag * 7 + 7);
    assert.equal(new Set(slice).size, 7, `bag ${bag} not a permutation: ${slice.join('')}`);
  }
});

test('collision prevents moving into filled cells and walls', () => {
  const game = new Tetris({ rng: () => 0.5 });
  game.start();
  game.board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  game.piece = { type: 'T', rot: 0, x: 0, y: 2 };
  assert.equal(game.canPlace({ ...game.piece, x: -1 }), false);
  game.board[3][0] = 'I';
  assert.equal(game.canPlace(game.piece), false);
  game.board[3][0] = null;
  assert.equal(game.canPlace(game.piece), true);
});

test('wall kick lets a T piece rotate against the wall', () => {
  const game = new Tetris({ rng: () => 0.2 });
  game.start();
  game.board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  game.piece = { type: 'T', rot: 0, x: 7, y: 5 };
  const beforeRot = game.piece.rot;
  const ok = game.rotate(1);
  assert.equal(ok, true);
  assert.notEqual(game.piece.rot, beforeRot);
  assert.equal(game.canPlace(game.piece), true);
});

test('single line clear scores and updates stats', () => {
  const game = new Tetris({ rng: () => 0.1 });
  game.start();
  game.board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  for (let x = 0; x < 9; x += 1) game.board[0][x] = 'T';
  game.piece = { type: 'I', rot: 1, x: 7, y: 0 };
  game.spawnDelay = 0;
  game.dropCooldown = 0;
  game.hardDrop();
  assert.equal(game.lines, 1);
  assert.equal(game.score, 100);
});

test('tetris clears four rows at once', () => {
  const game = new Tetris({ rng: () => 0.3 });
  game.start();
  game.board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < 9; x += 1) game.board[y][x] = 'J';
  }
  game.piece = { type: 'I', rot: 1, x: 7, y: 0 };
  const before = game.lines;
  game.spawnDelay = 0;
  game.dropCooldown = 0;
  game.hardDrop();
  assert.equal(game.lines, before + 4);
  assert.equal(game.stats.tetrises, 1);
  assert.ok(game.score >= 800);
});

test('hold can only be used once per piece', () => {
  const game = new Tetris({ rng: () => 0.7 });
  game.start();
  const type = game.piece.type;
  assert.equal(game.holdPiece(), true);
  assert.equal(game.hold, type);
  assert.equal(game.holdPiece(), false);
});

test('ten lines level up the game', () => {
  const game = new Tetris({ rng: () => 0.4 });
  game.start();
  for (let i = 0; i < 10; i += 1) {
    game.board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
    for (let x = 0; x < 9; x += 1) game.board[0][x] = 'T';
    game.piece = { type: 'I', rot: 1, x: 7, y: 0 };
    game.spawnDelay = 0;
    game.dropCooldown = 0;
    game.hardDrop();
  }
  assert.equal(game.lines, 10);
  assert.equal(game.level, 2);
});

test('T-spin is detected and scores 400 without a line clear', () => {
  const game = new Tetris({ rng: () => 0.35 });
  game.start();
  game.board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  game.board[2][4] = 'I';
  game.board[2][6] = 'I';
  game.board[4][6] = 'I';
  game.piece = { type: 'T', rot: 1, x: 4, y: 2 };
  game.lastRotation = true;
  const before = game.score;
  game.lockPiece();
  assert.equal(game.stats.tspins, 1);
  assert.equal(game.score - before, 400);
});

test('mini T-spin scores less than a full T-spin', () => {
  const game = new Tetris({ rng: () => 0.45 });
  game.start();
  game.board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  game.board[2][4] = 'I';
  game.board[2][6] = 'I';
  game.board[4][4] = 'I';
  game.piece = { type: 'T', rot: 1, x: 4, y: 2 };
  game.lastRotation = true;
  const before = game.score;
  game.lockPiece();
  assert.equal(game.stats.tspins, 1);
  assert.equal(game.score - before, 100);
});

test('spawning inside a full stack ends the game', () => {
  const game = new Tetris({ rng: () => 0.5 });
  game.start();
  for (let y = 0; y < ROWS; y += 1) {
    for (let x = 0; x < COLS; x += 1) game.board[y][x] = 'I';
  }
  game.state = 'playing';
  game.spawnPiece();
  assert.equal(game.state, 'over');
});

console.log(`\n${passed} tests passed.`);
