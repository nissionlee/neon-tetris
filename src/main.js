import { Tetris, TYPES, SHAPES, COLS, ROWS, COLORS, HARD_DROP_COOLDOWN } from './tetris.js';
import { Stage, PreviewRenderer } from './stage.js';
import { FlatStage, INK_PALETTE } from './flat.js';
import { AudioEngine } from './audio.js';

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

const STORE_BEST = 'neon-tetris-best';
const STORE_MUTED = 'neon-tetris-muted';
const STORE_INK = 'neon-tetris-ink';

const EINK_UA = /(hanvon|汉王|boox|onyx|ireader|kindle|kobo|tolino|hisense|remarkable|meebook|likebook|supernote|e-?ink|eink|inkpad|pocketbook)/i;

function readFlag(key) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === '1') return true;
    if (raw === '0') return false;
  } catch (_) { /* ignore */ }
  return null;
}

/**
 * 墨水屏模式的决定顺序：
 * 1. URL 参数 ?ink=1 / ?ink=0（方便在电纸书上直接给个书签）
 * 2. 用户手动开关的偏好（localStorage）
 * 3. UA 命中电纸书机型 / 系统开了「减少动态效果」→ 自动开启
 */
function resolveInkMode() {
  try {
    const q = new URLSearchParams(location.search).get('ink');
    if (q === '1') return true;
    if (q === '0') return false;
  } catch (_) { /* ignore */ }
  const saved = readFlag(STORE_INK);
  if (saved !== null) return saved;
  if (EINK_UA.test(navigator.userAgent || '')) return true;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return true;
  return false;
}

const cellsByType = Object.fromEntries(TYPES.map((type) => [type, SHAPES[type][0]]));
const CLEAR_NAMES = ['', 'SINGLE', 'DOUBLE', 'TRIPLE', 'TETRIS'];

const el = {
  score: $('#score'),
  best: $('#best'),
  level: $('#level'),
  lines: $('#lines'),
  time: $('#time'),
  levelFill: $('#level-fill'),
  comboPanel: $('#combo-panel'),
  combo: $('#combo'),
  b2b: $('#b2b'),
  mScore: $('#m-score'),
  mLevel: $('#m-level'),
  mLines: $('#m-lines'),
  mHold: $('#m-hold'),
  mNextChip: $('#m-next-chip'),
  titleBest: $('#title-best'),
  screenTitle: $('#screen-title'),
  screenPause: $('#screen-pause'),
  screenOver: $('#screen-over'),
  screenHelp: $('#screen-help'),
  announce: $('#announce'),
  announceMain: $('#announce-main'),
  announceSub: $('#announce-sub'),
  toast: $('#toast'),
  flash: $('#flash'),
  loading: $('#loading'),
  holdPanel: $('.hold-panel'),
  holdEmpty: $('#hold-empty'),
  overScore: $('#over-score'),
  overLines: $('#over-lines'),
  overLevel: $('#over-level'),
  overTetris: $('#over-tetris'),
  overTspin: $('#over-tspin'),
  overCombo: $('#over-combo'),
  overTime: $('#over-time'),
  newBest: $('#new-best'),
  pauseScore: $('#pause-score'),
  pauseLines: $('#pause-lines'),
  pauseLevel: $('#pause-level'),
};

function readNumber(key, fallback = 0) {
  try {
    const n = Number(localStorage.getItem(key));
    return Number.isFinite(n) ? n : fallback;
  } catch (_) {
    return fallback;
  }
}
function writeNumber(key, value) {
  try { localStorage.setItem(key, String(value)); } catch (_) { /* ignore */ }
}
function fmt(n) {
  return Math.floor(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function fmtTime(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

let bestScore = Math.max(0, readNumber(STORE_BEST, 0));
let shownScore = 0;
let lastScoreText = '';
let lastTimerText = '';
let hitstop = 0;
let helpOpen = false;
let toastTimer = null;
let announceTimer = null;
let firstFrame = true;
let audio = null;
let stage = null;
let game = null;
let holdPreview = null;
let nextPreview = null;
let mobileNextPreview = null;
let inkMode = false;

const perf = {
  time: 0,
  frames: 0,
  level: 2,
  warm: 2.5,
  low: 0,
  high: 0,
  cooldown: 0,
};

function resetPerformance() {
  if (!stage) return;
  perf.time = 0;
  perf.frames = 0;
  perf.level = stage.quality;
  perf.warm = 2.2;
  perf.low = 0;
  perf.high = 0;
}

function updatePerformance(rawDt) {
  if (window.__noAdaptive) return;
  if (!stage || document.body.dataset.mode !== 'playing' || rawDt <= 0 || rawDt > 0.25) return;
  perf.time += rawDt;
  perf.frames += 1;
  if (perf.warm > 0) {
    perf.warm -= rawDt;
    if (perf.warm <= 0) {
      perf.time = 0;
      perf.frames = 0;
    }
    return;
  }
  if (perf.time < 2) return;
  const fps = perf.frames / perf.time;
  perf.time = 0;
  perf.frames = 0;
  if (perf.cooldown > 0) perf.cooldown -= 1;
  if (fps < 48 && perf.level < stage.qualityPresets.length - 1) {
    perf.high = 0;
    perf.low += 1;
    if (perf.low >= 2) {
      stage.applyQuality(perf.level + 1);
      perf.level = stage.quality;
      perf.low = 0;
      perf.cooldown = 4;
      perf.warm = 1.0;
    }
  } else if (fps > 58 && perf.level > 0 && perf.cooldown === 0) {
    perf.low = 0;
    perf.high += 1;
    if (perf.high >= 3) {
      stage.applyQuality(perf.level - 1);
      perf.level = stage.quality;
      perf.high = 0;
      perf.warm = 1.0;
    }
  } else {
    perf.low = 0;
    perf.high = 0;
  }
}

function applyDropGuard() {
  // 电纸书触摸更容易连点，瞬降后的静默期拉长到 0.45s，一块一块慢慢放
  if (game) game.hardDropCooldown = inkMode ? 0.45 : HARD_DROP_COOLDOWN;
}

function applyInkBody(on) {
  document.body.dataset.ink = on ? '1' : '0';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', on ? '#ffffff' : '#04030b');
}

function buildPreviews() {
  // 墨水屏模式完全不用 WebGL：HOLD / NEXT 都用 DOM 缩略图
  if (inkMode) {
    holdPreview = null;
    nextPreview = null;
    mobileNextPreview = null;
    return;
  }
  holdPreview = new PreviewRenderer($('#hold-canvas'), { rows: 1 });
  nextPreview = new PreviewRenderer($('#next-canvas'), { rows: 3 });
  mobileNextPreview = new PreviewRenderer($('#m-next-canvas'), { rows: 1 });
}

function toggleInk(force) {
  const next = force == null ? !inkMode : !!force;
  if (next === inkMode) return inkMode;
  try { localStorage.setItem(STORE_INK, next ? '1' : '0'); } catch (_) { /* ignore */ }
  // 霓虹用 WebGL、墨水屏用 Canvas2D，渲染管线不同，重载最稳。
  // 同时把 URL 上的 ?ink= 去掉，否则刷新后它又会覆盖掉刚保存的选择。
  try {
    const url = new URL(location.href);
    url.searchParams.delete('ink');
    location.replace(url.toString());
  } catch (_) {
    location.reload();
  }
  return next;
}

function registerServiceWorker() {
  // 只有 http(s) 才注册；file:// 打开时不折腾
  if (!('serviceWorker' in navigator)) return;
  if (!location.protocol.startsWith('http')) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* 注册失败不影响游戏 */ });
  });
}

/* --------------------------- 安装到桌面 / 全屏 --------------------------- */
let deferredInstall = null;

function initShellButtons() {
  const installBtn = $('#btn-install');
  const fullBtn = $('#btn-full');

  // 浏览器认为可以安装时才把按钮亮出来
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstall = event;
    document.body.dataset.canInstall = '1';
  });
  window.addEventListener('appinstalled', () => {
    deferredInstall = null;
    document.body.dataset.canInstall = '0';
    showToast('已添加到桌面');
  });
  if (installBtn) installBtn.addEventListener('click', installApp);

  const canFullscreen = !!(document.documentElement.requestFullscreen);
  document.body.dataset.canFullscreen = canFullscreen ? '1' : '0';
  if (fullBtn) {
    if (!canFullscreen) fullBtn.style.display = 'none';
    fullBtn.addEventListener('click', toggleFullscreen);
  }
  document.addEventListener('fullscreenchange', () => {
    document.body.dataset.fullscreen = document.fullscreenElement ? '1' : '0';
    stage?.resize?.();
    syncSafeArea();
  });
}

async function installApp() {
  if (!deferredInstall) {
    showToast('浏览器菜单里找「添加到主屏幕 / 安装应用」');
    return;
  }
  deferredInstall.prompt();
  try {
    const { outcome } = await deferredInstall.userChoice;
    showToast(outcome === 'accepted' ? '已添加到桌面' : '取消了安装');
  } catch (_) { /* ignore */ }
  deferredInstall = null;
  document.body.dataset.canInstall = '0';
}

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
  } catch (_) {
    showToast('这个浏览器不支持全屏');
  }
}

function syncSafeArea() {
  if (!stage || !inkMode) return;
  const hud = $('#mobile-hud');
  const touch = $('#touch-controls');
  const topbar = $('.topbar');
  if (topbar) {
    document.documentElement.style.setProperty('--topbar-h', `${Math.round(topbar.getBoundingClientRect().height)}px`);
  }
  const hudShown = hud && getComputedStyle(hud).display !== 'none' && hud.getBoundingClientRect().height > 0;
  const touchShown = touch && getComputedStyle(touch).display !== 'none';
  const top = hudShown ? hud.getBoundingClientRect().bottom + 8 : 64;
  const bottom = touchShown ? (window.innerHeight - touch.getBoundingClientRect().top) + 8 : 16;
  stage.setSafeArea({ top, bottom });
}

function init() {
  inkMode = resolveInkMode();
  applyInkBody(inkMode);
  try {
    // 墨水屏走纯 Canvas2D（快、锐、零光晕）；普通设备继续用 three.js
    stage = inkMode ? new FlatStage($('#scene')) : new Stage($('#scene'));
  } catch (err) {
    console.error(err);
    el.loading.innerHTML = `<div class="loading-text" style="max-width:420px;line-height:2;text-align:center">无法启动${inkMode ? '画布' : ' WebGL'}。<br>请使用最新版 Chrome / Edge / Firefox 打开，并确认已开启硬件加速。</div>`;
    return;
  }

  game = new Tetris({ onEvent: handleGameEvent });
  applyDropGuard();
  audio = new AudioEngine();
  document.body.classList.toggle('is-muted', audio.muted);

  buildPreviews();
  if (inkMode) {
    window.__noAdaptive = true;
    perf.warm = 1e9;
  }

  bindUI();
  initShellButtons();
  bindInput();
  bindTouch();
  updateBest();
  setMode('title');
  stage.setMode('title');
  refreshPreviews();
  updateHud(true);

  resetPerformance();
  window.__sceneReady = false;
  window.renderer = stage.renderer;
  window.scene = stage.scene;
  window.__neonTetris = {
    game,
    stage,
    audio,
    start: startGame,
    restart: restartGame,
    pause: togglePause,
    setMode,
    setQuality(level) {
      window.__noAdaptive = true;
      stage.applyQuality(level);
      perf.level = stage.quality;
      perf.warm = 1e9;
    },
    refresh() {
      updateHud(true);
      refreshPreviews();
    },
    setAdaptive(on = true) {
      window.__noAdaptive = !on;
      resetPerformance();
    },
    getInk: () => inkMode,
    setInk: (on) => toggleInk(on),
    snapshot: () => ({
      ...game.snapshot(),
      mode: document.body.dataset.mode,
      best: bestScore,
      helpOpen,
    }),
    setBoard(rows) {
      game.board = rows.map((row) => row.slice());
      stage.setBoard(game.board, { immediate: true });
      updateHud(true);
    },
    dropNow() {
      if (game.state !== 'playing') return;
      game.hardDrop();
    },
    fillRow(y) {
      for (let x = 0; x < COLS; x += 1) game.board[y][x] = TYPES[(x + y) % 7];
      stage.setBoard(game.board, { immediate: true });
    },
    tick(seconds) {
      game.update(seconds);
    },
  };

  requestAnimationFrame(() => {
    el.loading.classList.add('is-done');
    document.body.dataset.loaded = '1';
    window.setTimeout(() => el.loading.remove(), 700);
  });

  let last = performance.now();
  const loop = (now) => {
    const rawDt = Math.max(0, (now - last) / 1000);
    const dt = Math.min(0.05, rawDt);
    last = now;
    const elapsed = game ? game.elapsed : 0;
    if (document.body.dataset.mode === 'playing') {
      if (hitstop > 0) hitstop = Math.max(0, hitstop - dt);
      else game.update(dt);
    }
    if (game.piece && game.state === 'playing') {
      stage.updateActive(game.piece, dt, { ghostY: game.getGhostY() });
    }
    updateDAS(dt);
    tickHud(dt);
    stage.update(dt, now / 1000);
    stage.render();
    updatePerformance(rawDt);
    if (firstFrame) {
      firstFrame = false;
      window.__sceneReady = true;
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  registerServiceWorker();
}

/* ------------------------------- mode + screens ------------------------------ */
function setMode(mode) {
  document.body.dataset.mode = mode;
  const title = mode === 'title';
  el.screenTitle.classList.toggle('is-active', title);
  el.screenTitle.setAttribute('aria-hidden', String(!title));
  const paused = mode === 'paused';
  el.screenPause.classList.toggle('is-active', paused);
  el.screenPause.setAttribute('aria-hidden', String(!paused));
  const over = mode === 'over';
  el.screenOver.classList.toggle('is-active', over);
  el.screenOver.setAttribute('aria-hidden', String(!over));
  if (title || mode === 'playing') closeHelp();
  if (paused) {
    el.pauseScore.textContent = fmt(game.score);
    el.pauseLines.textContent = fmt(game.lines);
    el.pauseLevel.textContent = fmt(game.level);
  }
  if (mode === 'title') {
    el.announce.classList.remove('show');
  }
  // 墨水屏：进入/离开对局时 HUD 与虚拟按键的出现会改变可用高度，重算安全区
  if (inkMode) requestAnimationFrame(syncSafeArea);
}

function updateBest() {
  el.best.textContent = fmt(bestScore);
  el.titleBest.textContent = fmt(bestScore);
}

function startGame() {
  if (!game) return;
  closeHelp();
  audio.ensure();
  audio.sfx('start');
  audio.startMusic();
  stage.setMode('game');
  stage.clearBoard();
  stage.clearActive();
  stage.clearEffects();
  shownScore = 0;
  hitstop = 0;
  resetInput();
  resetPerformance();
  setMode('playing');
  game.start();
  updateHud(true);
  refreshPreviews();
  document.body.dataset.started = '1';
}

function restartGame() {
  if (!game) return;
  closeHelp();
  audio.ensure();
  audio.sfx('start');
  audio.startMusic();
  stage.setMode('game');
  stage.clearBoard();
  stage.clearActive();
  stage.clearEffects();
  shownScore = 0;
  hitstop = 0;
  resetInput();
  resetPerformance();
  setMode('playing');
  game.start();
  updateHud(true);
  refreshPreviews();
}

function quitToTitle() {
  if (!game) return;
  closeHelp();
  audio.stopMusic();
  resetInput();
  game.reset();
  game.state = 'title';
  stage.setMode('title');
  stage.clearBoard();
  stage.clearActive();
  stage.clearEffects();
  stage.shake(0);
  shownScore = 0;
  updateHud(true);
  refreshPreviews();
  setMode('title');
}

function togglePause() {
  if (!game) return;
  if (game.state === 'playing' || game.state === 'paused') {
    game.togglePause();
  }
}

function openHelp() {
  if (helpOpen) return;
  if (game && game.state === 'playing') game.togglePause();
  helpOpen = true;
  el.screenHelp.classList.add('is-active');
  el.screenHelp.setAttribute('aria-hidden', 'false');
  audio?.sfx('ui');
}

function closeHelp() {
  if (!helpOpen) return;
  helpOpen = false;
  el.screenHelp.classList.remove('is-active');
  el.screenHelp.setAttribute('aria-hidden', 'true');
}

function toggleMute() {
  if (!audio) return;
  audio.ensure();
  const muted = audio.toggleMuted();
  document.body.classList.toggle('is-muted', muted);
  showToast(muted ? '已静音 · M 恢复' : '声音已开启 · M 静音');
}

function onGameOver(data) {
  audio.stopMusic();
  audio.sfx('gameover');
  window.setTimeout(() => audio.sfx('gameoverhit'), 180);
  resetInput();
  stage.clearActive();
  stage.hideGhost();
  stage.shake(0.3);
  hitstop = 0;
  if (data.score > bestScore) {
    bestScore = data.score;
    writeNumber(STORE_BEST, bestScore);
    el.newBest.classList.add('show');
  } else {
    el.newBest.classList.remove('show');
  }
  updateBest();
  el.overScore.textContent = fmt(data.score);
  el.overLines.textContent = fmt(data.lines);
  el.overLevel.textContent = fmt(data.level);
  el.overTetris.textContent = fmt(data.tetrises || 0);
  el.overTspin.textContent = fmt(data.tspins || 0);
  el.overCombo.textContent = fmt(data.combo || 0);
  el.overTime.textContent = fmtTime(data.elapsed);
  shownScore = game.score;
  updateHud(true);
  setMode('over');
}

/* -------------------------------- game events -------------------------------- */
function handleGameEvent(type, data) {
  switch (type) {
    case 'spawn': {
      resetInputHorizontal();
      // 玩家如果一直按住 ↓，新方块出场后继续软降（以前会断掉，得松手重按）。
      if (input.down) game.setSoftDrop(true);
      stage.setActive(data.piece, { spawn: true });
      stage.setGhost(data.piece, game.getGhostY());
      refreshPreviews();
      updateHud();
      syncHoldButton();
      break;
    }
    case 'move':
      if (audio && performance.now() - (handleGameEvent.lastMoveSound || 0) > 55) {
        handleGameEvent.lastMoveSound = performance.now();
        audio.sfx('move');
      }
      break;
    case 'rotate':
      stage.setActive(data.piece);
      stage.pulseActive?.();
      stage.setGhost(data.piece, game.getGhostY());
      audio.sfx('rotate');
      break;
    case 'fall':
      if (data.soft && audio && performance.now() - (handleGameEvent.lastFallSound || 0) > 95) {
        handleGameEvent.lastFallSound = performance.now();
        audio.sfx('soft');
      }
      break;
    case 'harddrop':
      audio.sfx('harddrop');
      stage.updateActive(data.piece, 1, { snap: true });
      stage.hardDropTrail(data.piece, data.piece.y + data.dist, data.piece.y);
      break;
    case 'lock':
      handleLock(data);
      break;
    case 'hold':
      updateHold();
      audio.sfx('hold');
      showToast(game.hold ? `已暂存 · ${game.hold}` : '已暂存');
      break;
    case 'levelup':
      audio.sfx('levelup');
      stage.flash();
      showToast(`LEVEL ${data.level} · 速度提升`);
      break;
    case 'perfectclear':
      stage.flash();
      break;
    case 'pause':
      resetInput();
      audio.stopMusic();
      audio.sfx('pause');
      setMode('paused');
      updateHud(true);
      break;
    case 'resume':
      setMode('playing');
      perf.warm = Math.max(perf.warm, 1.5);
      audio.startMusic();
      audio.sfx('resume');
      break;
    case 'gameover':
      onGameOver(data);
      break;
    case 'start':
      break;
    default:
      break;
  }
}

function handleLock(data) {
  if (data.cleared > 0) {
    stage.shatter(data.clearedCells, data.clearedRows);
    stage.setBoard(data.boardAfter, {
      animate: true,
      oldBoard: data.boardBeforeClear,
      clearedRows: data.clearedRows,
    });
    audio.sfx('clear', { count: data.cleared });
    if (data.tspin) audio.sfx('tspin');
    hitstop = data.tspin ? 0.14 : data.cleared === 4 ? 0.16 : 0.07;
    flashScreen(0.08 + data.cleared * 0.035 + (data.tspin ? 0.05 : 0));
    stage.shake(0.12 + data.cleared * 0.025 + (data.tspin ? 0.07 : 0));
    bumpScore();
    announceClear(data);
  } else {
    stage.setBoard(data.boardAfter, { immediate: true });
    audio.sfx('lock');
    stage.shake(0.035);
  }
  stage.clearActive();
  if (data.levelUp) {
    updateHud(true);
  } else {
    updateHud();
  }
}

function announceClear(data) {
  let main = '';
  let sub = '';
  const gain = `+${fmt(data.scoreGain)}`;
  if (data.perfect) {
    main = 'PERFECT CLEAR';
    sub = `ALL CLEAR · ${gain}`;
  } else if (data.tspin) {
    main = `${data.mini ? 'MINI ' : ''}T-SPIN${data.cleared ? ` ${CLEAR_NAMES[data.cleared]}` : ''}`;
    sub = `${gain}${data.b2b ? ' · BACK-TO-BACK' : ''}`;
  } else if (data.cleared === 4) {
    main = 'TETRIS';
    sub = `${gain}${data.b2b ? ' · BACK-TO-BACK' : ''}`;
  } else if (data.cleared >= 3) {
    main = CLEAR_NAMES[data.cleared];
    sub = `${gain}${data.b2b ? ' · BACK-TO-BACK' : ''}`;
  }
  if (data.combo > 1 && main) sub += ` · COMBO ×${data.combo}`;
  if (main) {
    showAnnounce(main, sub, data.cleared === 4 || data.tspin || data.perfect ? 1.45 : 0.95);
  } else if (data.combo >= 3) {
    showAnnounce(`COMBO ×${data.combo}`, gain, 0.9);
  }
}

function showAnnounce(main, sub = '', duration = 1.2) {
  if (announceTimer) clearTimeout(announceTimer);
  el.announceMain.textContent = main;
  el.announceSub.textContent = sub;
  el.announce.classList.remove('show');
  void el.announce.offsetWidth;
  el.announce.style.animationDuration = `${duration}s`;
  el.announce.classList.add('show');
  announceTimer = window.setTimeout(() => {
    el.announce.classList.remove('show');
    announceTimer = null;
  }, duration * 1000 + 60);
}

function showToast(text) {
  if (toastTimer) clearTimeout(toastTimer);
  el.toast.textContent = text;
  el.toast.classList.add('show');
  toastTimer = window.setTimeout(() => {
    el.toast.classList.remove('show');
    toastTimer = null;
  }, 1500);
}

function flashScreen(strength = 0.18) {
  if (inkMode) return; // 墨水屏整屏闪白会留一大片残影
  el.flash.style.visibility = 'visible';
  el.flash.style.transition = 'none';
  el.flash.style.opacity = String(strength);
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      el.flash.style.transition = 'opacity 0.38s ease-out';
      el.flash.style.opacity = '0';
      window.setTimeout(() => {
        if (el.flash.style.opacity === '0') el.flash.style.visibility = 'hidden';
      }, 420);
    });
  });
}

function bumpScore() {
  el.score.classList.remove('bump');
  void el.score.offsetWidth;
  el.score.classList.add('bump');
}

/* ----------------------------------- HUD ----------------------------------- */
function tickHud(dt) {
  if (!game) return;
  if (inkMode) {
    shownScore = game.score;
  } else {
    const diff = game.score - shownScore;
    if (Math.abs(diff) > 0.5) {
      shownScore += diff * Math.min(1, dt * 14);
    } else {
      shownScore = game.score;
    }
  }
  const scoreText = fmt(shownScore);
  if (scoreText !== lastScoreText) {
    lastScoreText = scoreText;
    el.score.textContent = scoreText;
    el.mScore.textContent = scoreText;
  }
  const timerText = fmtTime(game.elapsed);
  if (timerText !== lastTimerText) {
    lastTimerText = timerText;
    el.time.textContent = timerText;
  }
}

function updateHud(force = false) {
  if (!game) return;
  if (force) {
    shownScore = game.score;
    lastScoreText = '';
    lastTimerText = '';
  }
  el.level.textContent = fmt(game.level);
  el.lines.textContent = fmt(game.lines);
  el.mLevel.textContent = fmt(game.level);
  el.mLines.textContent = fmt(game.lines);
  const progress = ((game.lines % 10) / 10) * 100;
  el.levelFill.style.width = `${progress}%`;
  el.levelFill.style.opacity = progress === 0 ? '0.25' : '1';
  const comboActive = game.combo > 1;
  el.comboPanel.classList.toggle('active', comboActive);
  el.combo.textContent = comboActive ? `×${game.combo}` : '—';
  el.b2b.classList.toggle('active', !!game.b2b);
  updateBest();
}

function updateHold() {
  el.holdPanel.classList.toggle('has-piece', !!game.hold);
  el.holdPanel.classList.toggle('is-locked', !game.canHold);
  holdPreview?.render(game.hold ? [game.hold] : [], cellsByType);
  renderHoldChip(game.hold);
  syncHoldButton();
}

/**
 * 小屏 HUD 里的暂存方块：用 DOM 画一个迷你形状图，墨水屏下也看得清，
 * 而且不需要额外的 WebGL 上下文。
 */
function renderPieceChip(host, type) {
  if (!host) return;
  host.dataset.type = type || '';
  if (!type) {
    host.innerHTML = '<i class="ph">—</i>';
    return;
  }
  const cells = SHAPES[type][0];
  const xs = cells.map((c) => c[0]);
  const ys = cells.map((c) => c[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  // 墨水瓶色板是数字，转成 CSS 颜色字符串
  const color = inkMode ? `#${INK_PALETTE[type].toString(16).padStart(6, '0')}` : COLORS[type];
  const filled = new Set(cells.map(([x, y]) => `${x},${y}`));
  let html = '';
  for (let y = maxY; y >= minY; y -= 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const on = filled.has(`${x},${y}`);
      html += `<i${on ? ` style="background:${color}"` : ' class="off"'}></i>`;
    }
  }
  host.style.setProperty('--cell-w', `${w}`);
  host.style.setProperty('--cell-h', `${h}`);
  host.innerHTML = html;
}

function renderHoldChip(type) {
  renderPieceChip(el.mHold, type);
}

function syncHoldButton() {
  const btn = document.querySelector('.touch-btn[data-action="hold"]');
  if (!btn || !game) return;
  const usable = game.state === 'playing' && game.canHold && !!game.piece;
  btn.classList.toggle('is-disabled', !usable);
}

function refreshPreviews() {
  if (!game) return;
  const queue = game.queue.slice(0, 3);
  nextPreview?.render(queue, cellsByType);
  mobileNextPreview?.resize();
  mobileNextPreview?.render(queue.slice(0, 1), cellsByType);
  renderPieceChip(el.mNextChip, queue[0]);
  updateHold();
}

function resizePreviews() {
  holdPreview?.resize();
  nextPreview?.resize();
  mobileNextPreview?.resize();
  refreshPreviews(true);
  // force previews to re-render at the new size
  if (holdPreview) holdPreview.renderStatic(game.hold ? [game.hold] : [], cellsByType);
  if (nextPreview) nextPreview.renderStatic(game.queue.slice(0, 3), cellsByType);
  if (mobileNextPreview) mobileNextPreview.renderStatic(game.queue.slice(0, 1), cellsByType);
}

/* ---------------------------------- input ---------------------------------- */
const input = {
  dir: 0,
  holdTime: 0,
  arr: 0,
  down: false,
};

function resetInputHorizontal() {
  input.dir = 0;
  input.holdTime = 0;
  input.arr = 0;
}

function resetInput() {
  resetInputHorizontal();
  input.down = false;
  game?.setSoftDrop(false);
}

function moveHorizontal(dir) {
  if (!game || game.state !== 'playing') return;
  input.dir = dir;
  input.holdTime = 0;
  input.arr = 0;
  game.move(dir);
}

function updateDAS(dt) {
  if (!input.dir || !game || game.state !== 'playing') return;
  input.holdTime += dt;
  if (input.holdTime < 0.15) return;
  input.arr += dt;
  const step = 0.042;
  let guard = 0;
  while (input.arr >= step && guard < 8) {
    guard += 1;
    input.arr -= step;
    game.move(input.dir);
  }
}

function bindInput() {
  window.addEventListener('keydown', (event) => {
    if (event.code === 'Tab') return;
    if (helpOpen) {
      if (event.code === 'Escape' || event.code === 'Enter') {
        event.preventDefault();
        closeHelp();
      }
      return;
    }
    const mode = document.body.dataset.mode;
    if (mode === 'title') {
      if (event.code === 'Enter' || event.code === 'Space') {
        event.preventDefault();
        startGame();
      }
      if (event.code === 'KeyH') openHelp();
      if (event.code === 'KeyM') toggleMute();
      return;
    }
    if (mode === 'over') {
      if (event.code === 'Enter' || event.code === 'Space') {
        event.preventDefault();
        restartGame();
      }
      if (event.code === 'Escape') quitToTitle();
      if (event.code === 'KeyM') toggleMute();
      return;
    }
    if (mode === 'paused') {
      if (event.code === 'KeyP' || event.code === 'Escape' || event.code === 'Enter') {
        event.preventDefault();
        togglePause();
      }
      if (event.code === 'KeyM') toggleMute();
      return;
    }
    if (!game || game.state !== 'playing') return;
    switch (event.code) {
      case 'ArrowLeft':
      case 'KeyA':
        event.preventDefault();
        if (!event.repeat) moveHorizontal(-1);
        break;
      case 'ArrowRight':
      case 'KeyD':
        event.preventDefault();
        if (!event.repeat) moveHorizontal(1);
        break;
      case 'ArrowDown':
      case 'KeyS':
        event.preventDefault();
        if (!input.down) {
          input.down = true;
          game.setSoftDrop(true);
        }
        break;
      case 'ArrowUp':
      case 'KeyW':
      case 'KeyX':
        event.preventDefault();
        if (!event.repeat) game.rotate(1);
        break;
      case 'KeyZ':
        event.preventDefault();
        if (!event.repeat) game.rotate(-1);
        break;
      case 'Space':
        event.preventDefault();
        if (!event.repeat) game.hardDrop();
        break;
      case 'KeyC':
      case 'ShiftLeft':
      case 'ShiftRight':
        event.preventDefault();
        if (!event.repeat) game.holdPiece();
        break;
      case 'KeyP':
      case 'Escape':
        event.preventDefault();
        if (!event.repeat) togglePause();
        break;
      case 'KeyM':
        event.preventDefault();
        toggleMute();
        break;
      default:
        break;
    }
  });

  window.addEventListener('keyup', (event) => {
    switch (event.code) {
      case 'ArrowLeft':
      case 'KeyA':
        if (input.dir < 0) resetInputHorizontal();
        break;
      case 'ArrowRight':
      case 'KeyD':
        if (input.dir > 0) resetInputHorizontal();
        break;
      case 'ArrowDown':
      case 'KeyS':
        input.down = false;
        game?.setSoftDrop(false);
        break;
      default:
        break;
    }
  });

  window.addEventListener('blur', () => {
    resetInput();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      resetInput();
      if (game && game.state === 'playing') game.togglePause();
    }
  });
  window.addEventListener('resize', () => {
    if (resizePreviews.timer) clearTimeout(resizePreviews.timer);
    resizePreviews.timer = setTimeout(() => {
      resizePreviews();
      resizePreviews.timer = null;
      perf.warm = Math.max(perf.warm, 1.2);
      syncSafeArea();
    }, 100);
  });
}

function bindUI() {
  $('#btn-start').addEventListener('click', startGame);
  $('#btn-title-help').addEventListener('click', openHelp);
  $('#btn-help').addEventListener('click', openHelp);
  $('#btn-close-help').addEventListener('click', closeHelp);
  $('#btn-ink').addEventListener('click', () => toggleInk());
  $('#btn-resume').addEventListener('click', () => { togglePause(); });
  $('#btn-pause-help').addEventListener('click', openHelp);
  $('#btn-quit').addEventListener('click', quitToTitle);
  $('#btn-again').addEventListener('click', restartGame);
  $('#btn-over-quit').addEventListener('click', quitToTitle);
  $('#btn-sound').addEventListener('click', toggleMute);
  $('#btn-pause').addEventListener('click', togglePause);
  el.screenHelp.addEventListener('click', (event) => {
    if (event.target === el.screenHelp) closeHelp();
  });
  // Stop the browser from showing a context menu over the play field.
  $('#scene').addEventListener('contextmenu', (event) => event.preventDefault());
}

function bindTouch() {
  $$('.touch-btn').forEach((btn) => {
    const action = btn.dataset.action;
    let active = false;
    const down = (event) => {
      event.preventDefault();
      if (!game || game.state !== 'playing') return;
      active = true;
      try { btn.setPointerCapture?.(event.pointerId); } catch (_) { /* 指针已释放，忽略 */ }
      if (action === 'left') moveHorizontal(-1);
      else if (action === 'right') moveHorizontal(1);
      else if (action === 'down') {
        input.down = true;
        game.setSoftDrop(true);
      } else if (action === 'rotate') game.rotate(1);
      else if (action === 'drop') game.hardDrop();
      else if (action === 'hold') game.holdPiece();
      else if (action === 'pause') togglePause();
      if (action === 'drop') navigator.vibrate?.(8);
    };
    const up = (event) => {
      event.preventDefault();
      if (!active) return;
      active = false;
      if (action === 'left' || action === 'right') {
        if ((action === 'left' && input.dir < 0) || (action === 'right' && input.dir > 0)) {
          resetInputHorizontal();
        }
      }
      if (action === 'down') {
        input.down = false;
        game?.setSoftDrop(false);
      }
    };
    btn.addEventListener('pointerdown', down);
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
    btn.addEventListener('lostpointercapture', up);
  });

  const canvas = $('#scene');
  let swipe = null;
  canvas.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'touch' || document.body.dataset.mode !== 'playing') return;
    swipe = {
      x: event.clientX,
      y: event.clientY,
      t: performance.now(),
      id: event.pointerId,
    };
  });
  canvas.addEventListener('pointerup', (event) => {
    if (!swipe || event.pointerId !== swipe.id) return;
    const dx = event.clientX - swipe.x;
    const dy = event.clientY - swipe.y;
    const elapsed = performance.now() - swipe.t;
    swipe = null;
    if (!game || game.state !== 'playing' || elapsed > 600) return;
    if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
      game.rotate(1);
      return;
    }
    if (Math.abs(dx) > Math.abs(dy) * 1.2) {
      const steps = Math.min(4, Math.max(1, Math.round(Math.abs(dx) / 38)));
      for (let i = 0; i < steps; i += 1) game.move(dx > 0 ? 1 : -1);
    } else if (dy > 42) {
      game.hardDrop();
    } else if (dy < -42) {
      game.holdPiece();
    }
  });
  canvas.addEventListener('pointercancel', () => { swipe = null; });
}

/* ------------------------------------ boot ---------------------------------- */
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
