import { COLS, ROWS, SHAPES } from './tetris.js';

/**
 * 墨水屏专用渲染器：纯 Canvas 2D，不用 WebGL。
 *
 * 为什么单独写一套：
 * - 电纸书只有 16 级灰、刷新还慢，3D 透视、光照、泛光全是负担，还让方块边缘发糊；
 * - 2D 下可以直接按设备像素对齐画矩形，边缘干净，也不需要抗锯齿；
 * - 只在状态变化时重绘一帧，静止时完全不刷新，几乎没有残影。
 *
 * 接口和 Stage 保持一致，主程序可以直接替换。
 */

/** 墨水屏配色：全部方块同一个近黑色，靠纸白缝隙分格。 */
export const INK_PALETTE = {
  I: 0x111111,
  O: 0x111111,
  S: 0x111111,
  L: 0x111111,
  T: 0x111111,
  Z: 0x111111,
  J: 0x111111,
};

const PAPER = '#ffffff';
const BLOCK = '#111111';
const GRID = '#d8d8d8';
const FRAME = '#111111';
const GHOST = '#8c8c8c';

function cellsOf(piece) {
  if (!piece) return [];
  if (piece.cells) return piece.cells;
  return SHAPES[piece.type]?.[piece.rot] || [];
}

export class FlatStage {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.isFlat = true;
    this.mode = 'title';
    this.dirty = true;
    this.drawCount = 0;
    this.quality = 0;
    this.board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
    this.piece = null;
    this.ghost = null;
    this.safeArea = { top: 64, bottom: 16 };
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  /* --------------------------- 和 Stage 对齐的空实现 -------------------------- */
  applyInkMode() { return true; }

  applyQuality() { return 0; }

  update() { /* 2D 不需要逐帧推进 */ }

  markDirty() { this.dirty = true; }

  clearEffects() { this.dirty = true; }

  shake() { /* 墨水屏不抖 */ }

  flash() { /* 墨水屏不闪 */ }

  hardDropTrail() { /* 墨水屏不画残影 */ }

  shatter() { this.dirty = true; }

  pulseActive() { /* 无动画 */ }

  setSafeArea(area) {
    this.safeArea = { top: area?.top || 0, bottom: area?.bottom || 0 };
    this.resize();
  }

  /* -------------------------------- 状态变更 -------------------------------- */
  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    // 直接按设备像素分配画布：电纸书 DPR 常常是 2，按 1 画再放大就是糊的根源
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.cssW = w;
    this.cssH = h;
    this.dirty = true;
  }

  setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    this.dirty = true;
  }

  setBoard(board) {
    this.board = board.map((row) => row.slice());
    this.dirty = true;
  }

  clearBoard() {
    this.board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
    this.dirty = true;
  }

  setActive(piece) {
    this.piece = piece
      ? { type: piece.type, rot: piece.rot, x: piece.x, y: piece.y, cells: cellsOf(piece) }
      : null;
    this.dirty = true;
  }

  updateActive(piece, dt, { ghostY = null } = {}) {
    if (!piece) return;
    const prev = this.piece;
    if (!prev || prev.type !== piece.type || prev.rot !== piece.rot
      || prev.x !== piece.x || prev.y !== piece.y) {
      this.piece = { type: piece.type, rot: piece.rot, x: piece.x, y: piece.y, cells: cellsOf(piece) };
      this.dirty = true;
    }
    if (ghostY != null) this.setGhost(piece, ghostY);
  }

  setGhost(piece, ghostY) {
    if (!piece || ghostY == null) {
      this.hideGhost();
      return;
    }
    const prev = this.ghost;
    if (!prev || prev.type !== piece.type || prev.rot !== piece.rot
      || prev.x !== piece.x || prev.y !== ghostY) {
      this.ghost = {
        type: piece.type,
        rot: piece.rot,
        x: piece.x,
        y: ghostY,
        cells: cellsOf(piece),
      };
      this.dirty = true;
    }
  }

  hideGhost() {
    if (this.ghost) {
      this.ghost = null;
      this.dirty = true;
    }
  }

  clearActive() {
    if (this.piece || this.ghost) {
      this.piece = null;
      this.ghost = null;
      this.dirty = true;
    }
  }

  /* ---------------------------------- 渲染 ---------------------------------- */
  render() {
    if (!this.dirty) return;
    this.dirty = false;
    this.draw();
    this.drawCount += 1;
  }

  draw() {
    const { ctx, dpr } = this;
    const W = this.canvas.width;
    const H = this.canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, W, H);
    if (this.mode === 'title') return;

    const top = this.safeArea.top * dpr;
    const bottom = H - this.safeArea.bottom * dpr;
    const availH = Math.max(40, bottom - top);
    const availW = W - 16 * dpr;
    const cell = Math.max(6, Math.floor(Math.min(availW / COLS, availH / ROWS)));
    const bw = cell * COLS;
    const bh = cell * ROWS;
    const ox = Math.round((W - bw) / 2);
    const oy = Math.round(top + (availH - bh) / 2);
    this.layout = { ox, oy, cell };

    // 井道底
    ctx.fillStyle = PAPER;
    ctx.fillRect(ox, oy, bw, bh);

    // 网格：1 像素，浅灰
    const hair = Math.max(1, Math.round(dpr * 0.5));
    ctx.strokeStyle = GRID;
    ctx.lineWidth = hair;
    ctx.beginPath();
    for (let x = 0; x <= COLS; x += 1) {
      const px = ox + Math.round(x * cell) + 0.5 * (hair % 2);
      ctx.moveTo(px, oy);
      ctx.lineTo(px, oy + bh);
    }
    for (let y = 0; y <= ROWS; y += 1) {
      const py = oy + Math.round(y * cell) + 0.5 * (hair % 2);
      ctx.moveTo(ox, py);
      ctx.lineTo(ox + bw, py);
    }
    ctx.stroke();

    const gap = Math.max(1, Math.round(cell * 0.07));
    const box = cell - gap * 2;
    const cellRect = (cx, cy) => [
      ox + cx * cell + gap,
      oy + (ROWS - 1 - cy) * cell + gap,
      box,
      box,
    ];

    // 已经落好的方块
    ctx.fillStyle = BLOCK;
    for (let y = 0; y < ROWS; y += 1) {
      for (let x = 0; x < COLS; x += 1) {
        if (!this.board[y][x]) continue;
        const [px, py, w2, h2] = cellRect(x, y);
        ctx.fillRect(px, py, w2, h2);
      }
    }

    // 落点提示：虚线框，和实心方块区分开
    if (this.ghost) {
      const dash = Math.max(2, Math.round(cell * 0.22));
      ctx.save();
      ctx.strokeStyle = GHOST;
      ctx.lineWidth = Math.max(1, Math.round(dpr));
      ctx.setLineDash([dash, dash]);
      for (const [cx, cy] of this.ghost.cells) {
        const [px, py, w2, h2] = cellRect(this.ghost.x + cx, this.ghost.y + cy);
        ctx.strokeRect(px + 0.5, py + 0.5, w2 - 1, h2 - 1);
      }
      ctx.restore();
    }

    // 正在操作的方块：实心 + 白描边
    if (this.piece) {
      ctx.fillStyle = BLOCK;
      for (const [cx, cy] of this.piece.cells) {
        const [px, py, w2, h2] = cellRect(this.piece.x + cx, this.piece.y + cy);
        ctx.fillRect(px, py, w2, h2);
      }
      const inset = Math.max(1, Math.round(dpr));
      ctx.strokeStyle = PAPER;
      ctx.lineWidth = Math.max(1, Math.round(dpr * 0.9));
      for (const [cx, cy] of this.piece.cells) {
        const [px, py, w2, h2] = cellRect(this.piece.x + cx, this.piece.y + cy);
        ctx.strokeRect(px + inset + 0.5, py + inset + 0.5, w2 - inset * 2 - 1, h2 - inset * 2 - 1);
      }
    }

    // 井道外框
    const frame = Math.max(2, Math.round(dpr * 1.5));
    ctx.strokeStyle = FRAME;
    ctx.lineWidth = frame;
    ctx.strokeRect(ox - frame / 2, oy - frame / 2, bw + frame, bh + frame);
  }
}
