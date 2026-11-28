/**
 * NEON TETRIS — pure game logic.
 * Board rows are stored bottom-up: board[0] is the bottom row.
 * Coordinates are grid cells with +y pointing up.
 */

export const COLS = 10;
export const ROWS = 20;
export const LOCK_DELAY = 0.5;
export const MAX_LOCK_RESETS = 15;

/**
 * 下落手感参数（都以秒为单位），想调节奏改这几个常量即可。
 * - BASE_DROP_INTERVAL / DROP_CURVE  重力曲线：L1 = BASE，每升一级乘 DROP_CURVE
 * - MIN_DROP_INTERVAL  最高等级的自然下落间隔下限，防止快到来不及看
 * - SPAWN_DELAY  新方块入场缓冲：下落开始前先静止一小会儿，给玩家反应时间
 * - SOFT_DROP_*  软降（按住 ↓）的节奏
 */
export const BASE_DROP_INTERVAL = 0.95;
export const DROP_CURVE = 0.885;
export const MIN_DROP_INTERVAL = 0.12;
export const SPAWN_DELAY = 0.15;
// 硬降冷却：防止手抖/连点导致「按一下连掉两三个方块」
// 桌面键盘用 0.16s，墨水屏上主程序会调到 0.45s（电子书触摸更容易连点）
export const HARD_DROP_COOLDOWN = 0.16;
export const SOFT_DROP_MIN = 0.038;
export const SOFT_DROP_MAX = 0.06;

export const TYPES = ['I', 'J', 'L', 'O', 'S', 'T', 'Z'];

export const COLORS = {
  I: '#22e4ff',
  J: '#5470ff',
  L: '#ff9d2e',
  O: '#ffe23f',
  S: '#54ff8e',
  T: '#ff4fd8',
  Z: '#ff4664',
};

export const HEX = {
  I: 0x22e4ff,
  J: 0x5470ff,
  L: 0xff9d2e,
  O: 0xffe23f,
  S: 0x54ff8e,
  T: 0xff4fd8,
  Z: 0xff4664,
};

/** SRS cell layouts, four rotation states each. */
export const SHAPES = {
  I: [
    [[0, 1], [1, 1], [2, 1], [3, 1]],
    [[2, 0], [2, 1], [2, 2], [2, 3]],
    [[0, 2], [1, 2], [2, 2], [3, 2]],
    [[1, 0], [1, 1], [1, 2], [1, 3]],
  ],
  J: [
    [[0, 2], [0, 1], [1, 1], [2, 1]],
    [[2, 2], [1, 2], [1, 1], [1, 0]],
    [[2, 0], [2, 1], [1, 1], [0, 1]],
    [[0, 0], [1, 0], [1, 1], [1, 2]],
  ],
  L: [
    [[2, 2], [0, 1], [1, 1], [2, 1]],
    [[2, 0], [1, 2], [1, 1], [1, 0]],
    [[0, 0], [2, 1], [1, 1], [0, 1]],
    [[0, 2], [1, 0], [1, 1], [1, 2]],
  ],
  O: [
    [[1, 2], [2, 2], [1, 1], [2, 1]],
    [[1, 2], [2, 2], [1, 1], [2, 1]],
    [[1, 2], [2, 2], [1, 1], [2, 1]],
    [[1, 2], [2, 2], [1, 1], [2, 1]],
  ],
  S: [
    [[1, 2], [2, 2], [0, 1], [1, 1]],
    [[2, 1], [2, 0], [1, 2], [1, 1]],
    [[1, 0], [0, 0], [2, 1], [1, 1]],
    [[0, 1], [0, 2], [1, 0], [1, 1]],
  ],
  T: [
    [[1, 2], [0, 1], [1, 1], [2, 1]],
    [[2, 1], [1, 2], [1, 1], [1, 0]],
    [[0, 1], [1, 1], [2, 1], [1, 0]],
    [[1, 2], [0, 1], [1, 1], [1, 0]],
  ],
  Z: [
    [[0, 2], [1, 2], [1, 1], [2, 1]],
    [[2, 2], [2, 1], [1, 1], [1, 0]],
    [[2, 0], [1, 0], [1, 1], [0, 1]],
    [[0, 0], [0, 1], [1, 1], [1, 2]],
  ],
};

const JLSTZ_KICKS = {
  '01': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '10': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '12': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '21': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '23': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  '32': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '30': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '03': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
};

const I_KICKS = {
  '01': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  '10': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
  '12': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
  '21': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  '23': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
  '32': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  '30': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  '03': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
};

const CLEAR_BASE = [0, 100, 300, 500, 800];
const TSPIN_BASE = [400, 800, 1200, 1600];
const TSPIN_MINI_BASE = [100, 200, 400, 600];

export function emptyBoard() {
  return Array.from({ length: ROWS }, () => Array(COLS).fill(null));
}

export class Tetris {
  constructor({ rng = Math.random, onEvent = null } = {}) {
    this.rng = rng;
    this.onEvent = onEvent;
    this.state = 'title';
    this.reset();
  }

  emit(type, data = {}) {
    if (this.onEvent) this.onEvent(type, data);
  }

  reset() {
    this.board = emptyBoard();
    this.bag = [];
    this.queue = [];
    this.hold = null;
    this.canHold = true;
    this.piece = null;
    this.score = 0;
    this.lines = 0;
    this.level = 1;
    this.combo = 0;
    this.b2b = false;
    this.pieces = 0;
    this.elapsed = 0;
    this.softDrop = false;
    this.lastRotation = false;
    this.lockTimer = 0;
    this.lockResets = 0;
    this.fallAcc = 0;
    this.spawnDelay = 0;
    this.dropCooldown = 0;
    // 瞬降后的静默期，电纸书上会更长（由主程序按模式设置）
    this.hardDropCooldown = HARD_DROP_COOLDOWN;
    this.state = 'title';
    this.maxCombo = 0;
    this.stats = { tetrises: 0, tspins: 0, maxCombo: 0 };
    this.fillQueue();
  }

  start() {
    this.reset();
    this.state = 'playing';
    this.emit('start');
    this.spawnPiece(true);
  }

  fillQueue() {
    while (this.queue.length < 6) {
      if (this.bag.length === 0) {
        this.bag = [...TYPES];
        for (let i = this.bag.length - 1; i > 0; i -= 1) {
          const j = Math.floor(this.rng() * (i + 1));
          [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]];
        }
      }
      this.queue.push(this.bag.pop());
    }
  }

  nextType() {
    this.fillQueue();
    const type = this.queue.shift();
    this.fillQueue();
    return type;
  }

  spawnPiece(first = false) {
    if (this.state !== 'playing') return;
    const type = this.nextType();
    const piece = {
      type,
      rot: 0,
      x: 3,
      y: type === 'I' ? 18 : 17,
    };
    this.piece = piece;
    this.lastRotation = false;
    this.lockTimer = 0;
    this.lockResets = 0;
    this.fallAcc = 0;
    this.spawnDelay = SPAWN_DELAY;
    this.canHold = true;

    if (!this.canPlace(piece)) {
      this.piece = null;
      this.state = 'over';
      this.emit('gameover', this.summary());
      return;
    }

    this.emit('spawn', {
      piece: this.clonePiece(piece),
      queue: this.queue.slice(0, 5),
      hold: this.hold,
      first,
    });
  }

  clonePiece(piece) {
    return {
      type: piece.type,
      rot: piece.rot,
      x: piece.x,
      y: piece.y,
      cells: SHAPES[piece.type][piece.rot].map(([x, y]) => [x, y]),
    };
  }

  cellsOf(piece = this.piece) {
    if (!piece) return [];
    return SHAPES[piece.type][piece.rot].map(([x, y]) => ({
      x: piece.x + x,
      y: piece.y + y,
    }));
  }

  canPlace(piece = this.piece) {
    if (!piece) return false;
    for (const [cx, cy] of SHAPES[piece.type][piece.rot]) {
      const x = piece.x + cx;
      const y = piece.y + cy;
      if (x < 0 || x >= COLS || y < 0 || y >= ROWS) return false;
      if (this.board[y][x]) return false;
    }
    return true;
  }

  isGrounded() {
    if (!this.piece) return false;
    return !this.canPlace({ ...this.piece, y: this.piece.y - 1 });
  }

  getGhostY() {
    if (!this.piece) return 0;
    let y = this.piece.y;
    while (this.canPlace({ ...this.piece, y: y - 1 })) y -= 1;
    return y;
  }

  dropInterval() {
    // 平缓的速度曲线：L1 ≈ 0.95s，L5 ≈ 0.58s，L10 ≈ 0.32s，L15 ≈ 0.18s，
    // 之后收在 MIN_DROP_INTERVAL，保证再高的等级也留得住反应时间。
    return Math.max(MIN_DROP_INTERVAL, BASE_DROP_INTERVAL * Math.pow(DROP_CURVE, this.level - 1));
  }

  resetLockDelay() {
    if (this.isGrounded() && this.lockResets < MAX_LOCK_RESETS) {
      this.lockTimer = 0;
      this.lockResets += 1;
    }
  }

  move(dx) {
    if (this.state !== 'playing' || !this.piece) return false;
    if (!this.canPlace({ ...this.piece, x: this.piece.x + dx })) return false;
    this.piece.x += dx;
    this.lastRotation = false;
    this.resetLockDelay();
    this.emit('move', { dx, piece: this.clonePiece(this.piece) });
    return true;
  }

  rotate(dir) {
    if (this.state !== 'playing' || !this.piece) return false;
    if (this.piece.type === 'O') {
      this.lastRotation = true;
      this.emit('rotate', { dir, piece: this.clonePiece(this.piece), kicked: false });
      return true;
    }
    const from = this.piece.rot;
    const to = (from + (dir > 0 ? 1 : 3)) % 4;
    const kicks = this.piece.type === 'I' ? I_KICKS : JLSTZ_KICKS;
    const table = kicks[`${from}${to}`] || [[0, 0]];
    for (const [dx, dy] of table) {
      const test = { ...this.piece, rot: to, x: this.piece.x + dx, y: this.piece.y + dy };
      if (this.canPlace(test)) {
        this.piece.rot = to;
        this.piece.x = test.x;
        this.piece.y = test.y;
        this.lastRotation = true;
        this.resetLockDelay();
        this.emit('rotate', {
          dir,
          piece: this.clonePiece(this.piece),
          kicked: dx !== 0 || dy !== 0,
        });
        return true;
      }
    }
    return false;
  }

  setSoftDrop(active) {
    const next = !!active;
    if (this.softDrop !== next) {
      this.softDrop = next;
      this.fallAcc = 0;
      if (next && this.state === 'playing' && this.piece) {
        if (this.canPlace({ ...this.piece, y: this.piece.y - 1 })) {
          this.piece.y -= 1;
          this.score += 1;
          this.emit('fall', { soft: true });
        }
      }
    }
  }

  holdPiece() {
    if (this.state !== 'playing' || !this.piece || !this.canHold) return false;
    const current = this.piece.type;
    if (this.hold == null) {
      this.hold = current;
      this.spawnPiece();
    } else {
      const swapped = this.hold;
      this.hold = current;
      this.piece = {
        type: swapped,
        rot: 0,
        x: 3,
        y: swapped === 'I' ? 18 : 17,
      };
      this.lastRotation = false;
      this.lockTimer = 0;
      this.lockResets = 0;
      this.fallAcc = 0;
      this.spawnDelay = SPAWN_DELAY;
      this.canHold = false;
      if (!this.canPlace(this.piece)) {
        this.piece = null;
        this.state = 'over';
        this.emit('gameover', this.summary());
        return true;
      }
      this.emit('spawn', {
        piece: this.clonePiece(this.piece),
        queue: this.queue.slice(0, 5),
        hold: this.hold,
        swapped: true,
      });
    }
    this.canHold = false;
    this.emit('hold', { hold: this.hold, piece: this.piece.type });
    return true;
  }

  hardDrop() {
    if (this.state !== 'playing' || !this.piece) return false;
    // 新方块还在入场缓冲里，或刚硬降过一次：直接忽略，避免连点把下一块也砸下去
    if (this.spawnDelay > 0 || this.dropCooldown > 0) return false;
    let dist = 0;
    while (this.canPlace({ ...this.piece, y: this.piece.y - 1 })) {
      this.piece.y -= 1;
      dist += 1;
    }
    this.score += dist * 2;
    this.dropCooldown = this.hardDropCooldown || HARD_DROP_COOLDOWN;
    this.emit('harddrop', { dist, piece: this.clonePiece(this.piece) });
    this.lockPiece(true);
    return true;
  }

  update(dt) {
    if (this.state !== 'playing' || !this.piece || dt <= 0) return;
    this.elapsed += dt;
    if (this.dropCooldown > 0) this.dropCooldown = Math.max(0, this.dropCooldown - dt);

    // 入场缓冲：新方块先静止一小会儿（软降不受影响），避免刚出现就开始下坠。
    if (this.spawnDelay > 0) {
      this.spawnDelay = Math.max(0, this.spawnDelay - dt);
      if (!this.softDrop) {
        this.fallAcc = 0;
        return;
      }
    }

    if (this.isGrounded()) {
      this.lockTimer += dt;
      this.fallAcc = 0;
      if (this.lockTimer >= LOCK_DELAY) this.lockPiece(false);
      return;
    }

    this.lockTimer = 0;
    const drop = this.dropInterval();
    const interval = this.softDrop
      ? Math.max(SOFT_DROP_MIN, Math.min(SOFT_DROP_MAX, drop / 8))
      : drop;
    // 无论掉帧多久，一帧最多只落一格：这样卡顿后也不会出现「瞬间连掉好几格」。
    this.fallAcc = Math.min(this.fallAcc + dt, interval);
    if (this.fallAcc < interval) return;
    this.fallAcc -= interval;
    if (this.canPlace({ ...this.piece, y: this.piece.y - 1 })) {
      this.piece.y -= 1;
      if (this.softDrop) this.score += 1;
      this.emit('fall', { soft: this.softDrop });
    } else {
      this.fallAcc = 0;
    }
  }

  detectTSpin() {
    if (!this.piece || this.piece.type !== 'T' || !this.lastRotation) return { tspin: false, mini: false };
    const cx = this.piece.x + 1;
    const cy = this.piece.y + 1;
    const occupied = (x, y) => {
      if (x < 0 || x >= COLS || y < 0 || y >= ROWS) return true;
      return !!this.board[y][x];
    };
    const corners = [
      occupied(cx - 1, cy - 1),
      occupied(cx + 1, cy - 1),
      occupied(cx - 1, cy + 1),
      occupied(cx + 1, cy + 1),
    ];
    const count = corners.filter(Boolean).length;
    if (count < 3) return { tspin: false, mini: false };
    // Front corners depend on which way the T's nose points: rot 0 up, 1 right, 2 down, 3 left.
    let front;
    if (this.piece.rot === 0) front = [corners[2], corners[3]];
    else if (this.piece.rot === 1) front = [corners[1], corners[3]];
    else if (this.piece.rot === 2) front = [corners[0], corners[1]];
    else front = [corners[0], corners[2]];
    return { tspin: true, mini: !(front[0] && front[1]), corners: count };
  }

  lockPiece(hardDropped = false) {
    if (this.state !== 'playing' || !this.piece) return;
    const piece = this.clonePiece(this.piece);
    const cells = this.cellsOf(this.piece);
    const { tspin, mini } = this.detectTSpin();

    const boardBeforeClear = this.board.map((row) => row.slice());
    let anyOut = false;
    for (const { x, y } of cells) {
      if (y >= ROWS) anyOut = true;
      else this.board[y][x] = piece.type;
    }
    const mergedBoard = this.board.map((row) => row.slice());

    const clearedRows = [];
    for (let y = 0; y < ROWS; y += 1) {
      if (this.board[y].every((cell) => cell)) clearedRows.push(y);
    }

    const clearedCells = [];
    for (const y of clearedRows) {
      for (let x = 0; x < COLS; x += 1) {
        clearedCells.push({ x, y, type: this.board[y][x] });
      }
    }

    let boardAfter = mergedBoard;
    if (clearedRows.length > 0) {
      const kept = this.board.filter((_, y) => !clearedRows.includes(y));
      while (kept.length < ROWS) kept.push(Array(COLS).fill(null));
      this.board = kept;
      boardAfter = this.board.map((row) => row.slice());
    }

    const cleared = clearedRows.length;
    const isDifficult = cleared === 4 || (tspin && cleared > 0);
    const b2bBonus = isDifficult && this.b2b;
    if (cleared > 0) {
      if (isDifficult) this.b2b = true;
      else this.b2b = false;
    }

    if (cleared > 0) {
      this.combo += 1;
      this.maxCombo = Math.max(this.maxCombo, this.combo);
      this.stats.maxCombo = Math.max(this.stats.maxCombo, this.combo);
    } else {
      this.combo = 0;
    }

    let base;
    if (tspin) {
      base = (mini ? TSPIN_MINI_BASE : TSPIN_BASE)[cleared] || 0;
      this.stats.tspins += 1;
    } else {
      base = CLEAR_BASE[cleared] || 0;
    }
    base *= this.level;
    if (b2bBonus) base = Math.floor(base * 1.5);

    const comboBonus = this.combo > 1 ? 50 * (this.combo - 1) * this.level : 0;
    const perfect = cleared > 0 && this.board.every((row) => row.every((cell) => !cell));
    const perfectBonus = perfect ? 3000 * this.level : 0;

    this.score += base + comboBonus + perfectBonus;
    if (cleared === 4) this.stats.tetrises += 1;
    const previousLevel = this.level;
    this.lines += cleared;
    this.pieces += 1;
    this.level = Math.floor(this.lines / 10) + 1;
    const levelUp = this.level > previousLevel;
    this.piece = null;
    this.lastRotation = false;
    this.softDrop = false;

    this.emit('lock', {
      piece,
      cells,
      cleared,
      clearedRows,
      clearedCells,
      boardBeforeClear,
      boardAfter,
      mergedBoard,
      tspin,
      mini,
      b2b: b2bBonus,
      combo: this.combo,
      comboBonus,
      perfect,
      scoreGain: base + comboBonus + perfectBonus,
      hardDropped,
      levelUp,
      level: this.level,
      score: this.score,
      lines: this.lines,
    });

    if (levelUp) this.emit('levelup', { level: this.level, previousLevel });
    if (perfect) this.emit('perfectclear', { level: this.level });
    if (this.combo > 1) this.emit('combo', { combo: this.combo });

    this.spawnPiece();
  }

  togglePause() {
    if (this.state === 'playing') {
      this.state = 'paused';
      this.softDrop = false;
      this.emit('pause');
      return true;
    }
    if (this.state === 'paused') {
      this.state = 'playing';
      this.emit('resume');
      return true;
    }
    return false;
  }

  summary() {
    return {
      score: this.score,
      lines: this.lines,
      level: this.level,
      pieces: this.pieces,
      combo: this.maxCombo,
      tetrises: this.stats.tetrises,
      tspins: this.stats.tspins,
      elapsed: this.elapsed,
    };
  }

  snapshot() {
    return {
      state: this.state,
      board: this.board.map((row) => row.slice()),
      piece: this.piece ? this.clonePiece(this.piece) : null,
      ghostY: this.getGhostY(),
      queue: this.queue.slice(0, 5),
      hold: this.hold,
      canHold: this.canHold,
      score: this.score,
      lines: this.lines,
      level: this.level,
      combo: this.combo,
      b2b: this.b2b,
      pieces: this.pieces,
      elapsed: this.elapsed,
      softDrop: this.softDrop,
      stats: { ...this.stats },
    };
  }
}
