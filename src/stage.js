import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { COLS, ROWS, HEX, SHAPES } from './tetris.js';

const CELL = 1;
const BOARD_W = COLS * CELL;
const BOARD_H = ROWS * CELL;
const CENTER_Y = BOARD_H / 2;
const HALF_W = BOARD_W / 2;

/**
 * 墨水屏（e-ink）模式：全部方块用同一种近黑色。
 * 墨水屏只有 16 级灰且对比度有限，靠「颜色深浅」区分方块只会糊成一片；
 * 改成纯黑方块 + 纸白缝隙 + 正视图，形状和位置一眼就能看清。
 */
export const INK_PALETTE = {
  I: 0x0d0d0d,
  O: 0x0d0d0d,
  S: 0x0d0d0d,
  L: 0x0d0d0d,
  T: 0x0d0d0d,
  Z: 0x0d0d0d,
  J: 0x0d0d0d,
};
const INK_PAPER = 0xffffff;
const INK_LINE = 0xc8c8c8;

const cellX = (x) => x - HALF_W + 0.5;
const cellY = (y) => y + 0.5;

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}
function easeOutBack(t) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}
function rand(a, b) {
  return a + Math.random() * (b - a);
}

/** 方块占据的格子偏移，缺 cells 时按 SRS 形状表兜底。 */
function cellsOf(piece) {
  if (piece.cells) return piece.cells;
  return SHAPES[piece.type]?.[piece.rot] || [];
}

function makePanelTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 1024;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 1024);
  g.addColorStop(0, '#11102c');
  g.addColorStop(0.32, '#09071a');
  g.addColorStop(0.72, '#060411');
  g.addColorStop(1, '#03020a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 1024);
  const glow = ctx.createRadialGradient(256, 80, 0, 256, 80, 420);
  glow.addColorStop(0, 'rgba(88, 56, 200, 0.16)');
  glow.addColorStop(0.5, 'rgba(48, 24, 120, 0.05)');
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 512, 1024);
  ctx.globalAlpha = 0.06;
  ctx.fillStyle = '#b8f6ff';
  for (let y = 0; y < 1024; y += 4) ctx.fillRect(0, y, 512, 1);
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeInkPanelTexture() {
  // 纯白井道：之前那层「纸纹」在墨水屏上会被放大成灰噪点，直接去掉
  const c = document.createElement('canvas');
  c.width = 8;
  c.height = 8;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 8, 8);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeGradientTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, 'rgba(80,60,255,0.85)');
  g.addColorStop(0.35, 'rgba(30,10,90,0.35)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeHorizontalGradientTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 32;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 256, 0);
  g.addColorStop(0, '#22e4ff');
  g.addColorStop(0.5, '#b04aff');
  g.addColorStop(1, '#ff2bd6');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Stage {
  constructor(canvas, { ink = false } = {}) {
    this.canvas = canvas;
    this.clockTime = 0;
    this.mode = 'title';
    this.screenShake = 0;
    this.shakeTime = 0;
    this.mouse = { x: 0, y: 0 };
    this.targetMouse = { x: 0, y: 0 };
    this.cameraBase = { yaw: 0.26, radius: 33, height: 2.3, lookY: 10, fov: 43 };
    this.cameraState = { ...this.cameraBase };
    this.tweens = [];
    this.effects = [];
    this.attract = [];
    this.boardGroups = [];
    this.pieceBlocks = new Map();
    this.activeVisualY = null;
    this.spawnLift = 0;
    this.activePulse = 0;
    this.ink = !!ink;
    this.dirty = true;
    this.lastBoard = null;
    this.quality = 2;
    this.qualityPresets = [
      { scale: 1.0, bloom: 0.38, shadows: true, bloomOn: true },
      { scale: 0.86, bloom: 0.36, shadows: true, bloomOn: true },
      { scale: 0.74, bloom: 0.34, shadows: true, bloomOn: true },
      { scale: 0.64, bloom: 0.3, shadows: false, bloomOn: true },
      { scale: 0.54, bloom: 0.26, shadows: false, bloomOn: true },
    ];

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    // 墨水屏只有 16 级灰阶，超采样没有意义，反而拖慢刷新。
    this.devicePixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    const dpr = this.ink ? 1 : this.devicePixelRatio;
    this.renderer.setPixelRatio(dpr);
    this.basePixelRatio = dpr;
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.9;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x03020a);
    this.fog = new THREE.FogExp2(0x05030f, 0.012);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(43, window.innerWidth / window.innerHeight, 0.1, 160);
    this.scene.add(this.camera);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.25;
    pmrem.dispose();

    this.setupLights();
    this.setupBackdrop();
    this.setupFloor();
    this.setupWell();
    this.setupBlocks();
    this.boardGroup = new THREE.Group();
    this.scene.add(this.boardGroup);
    this.setupAttract();
    this.setupComposer();

    this.resize();
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('pointermove', (e) => {
      if (this.ink) return; // 墨水屏不做视差，避免每次移动都整屏重绘
      this.targetMouse.x = (e.clientX / window.innerWidth) * 2 - 1;
      this.targetMouse.y = (e.clientY / window.innerHeight) * 2 - 1;
    });
    this.updateCamera(0);
    if (this.ink) this.applyInkMode(true, { silent: true });
  }

  /**
   * 墨水屏模式：纸白底 + 单色方块 + 关光晕/阴影/漂移动画，并按需重绘。
   * 这是给汉王 Clear7 Turbo 这类 Android 电纸书用的，普通设备不受影响。
   */
  applyInkMode(on, { silent = false } = {}) {
    const ink = !!on;
    if (this.inkApplied === ink && !silent) return this.ink;
    this.ink = ink;
    this.inkApplied = ink;

    if (this.scene) {
      this.scene.background = new THREE.Color(ink ? INK_PAPER : 0x03020a);
      this.scene.fog = ink ? null : this.fog;
      this.scene.environmentIntensity = ink ? 0 : 0.25;
    }
    const toggle = (obj, visible) => { if (obj) obj.visible = visible; };
    toggle(this.sky, !ink);
    toggle(this.stars, !ink);
    toggle(this.floorGrid, !ink);
    toggle(this.floorGlow, !ink);
    if (this.rings) this.rings.forEach((r) => toggle(r, !ink));
    if (this.beams) this.beams.forEach((b) => toggle(b, !ink));
    if (this.baseRings) this.baseRings.forEach((r) => toggle(r, !ink));
    if (this.floorMesh) this.floorMesh.material = ink ? this.inkFloorMaterial : this.darkFloorMaterial;
    if (this.wellBack) {
      this.wellBack.material.map = ink ? this.inkPanelTexture : this.panelTexture;
      this.wellBack.material.opacity = ink ? 1 : 0.95;
      this.wellBack.material.needsUpdate = true;
    }
    if (this.gridLines) {
      this.gridLines.material.color.setHex(ink ? 0x777777 : 0x5448d8);
      this.gridLines.material.opacity = ink ? 0.42 : 0.22;
      this.gridLines.material.blending = ink ? THREE.NormalBlending : THREE.AdditiveBlending;
      this.gridLines.material.needsUpdate = true;
    }
    if (this.railMeshes) {
      this.railMeshes.forEach((mesh) => {
        mesh.material = ink ? this.inkRailMaterial : this.railMaterial;
      });
    }
    if (this.stripMeshes) {
      this.stripMeshes.forEach((mesh, i) => {
        mesh.material = ink ? this.inkStripMaterial : this.stripMaterials[i];
      });
    }
    if (this.capMeshes) {
      this.capMeshes.forEach(({ mesh, base }) => {
        mesh.material = ink ? this.inkStripMaterial : base;
      });
    }
    if (this.floorMesh) {
      this.floorMesh.material = ink ? this.inkFloorMaterial : this.darkFloorMaterial;
    }
    if (this.labelMesh) this.labelMesh.visible = !ink;

    this.renderer.toneMapping = ink ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = ink ? false : true;
    if (this.keyLight) this.keyLight.castShadow = !ink;
    if (this.hemiLight) this.hemiLight.intensity = ink ? 2.2 : 1.15;

    // 像素比：墨水屏按 1 渲染，霓虹模式恢复设备像素比
    const dpr = ink ? 1 : (this.devicePixelRatio || Math.min(window.devicePixelRatio || 1, 1.5));
    this.basePixelRatio = dpr;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    if (this.composer) {
      this.composer.setPixelRatio(dpr * this.qualityPresets[this.quality].scale);
      this.composer.setSize(window.innerWidth, window.innerHeight);
    }

    if (this.composer) this.composer.enabled = !ink;
    if (this.bloom) this.bloom.enabled = ink ? false : this.qualityPresets[this.quality].bloomOn;

    // 重建方块，让它们用上新的材质
    if (this.lastBoard) this.setBoard(this.lastBoard, { immediate: true });
    this.activeKey = null;
    this.ghostKey = null;
    if (this.activeGroup && this.activeGroup.userData.piece) {
      this.setActive(this.activeGroup.userData.piece, { spawn: false });
      this.setGhost(this.activeGroup.userData.piece, this.ghostY);
    }
    this.dirty = true;
    return this.ink;
  }

  markDirty() {
    this.dirty = true;
  }

  /** 主程序告诉舞台：顶部 HUD 和底部虚拟按键各占掉多少像素，墨水屏据此缩放棋盘。 */
  setSafeArea(area) {
    this.safeArea = { top: area?.top || 0, bottom: area?.bottom || 0 };
    this.resize();
  }

  /**
   * 墨水屏竖屏空间很紧：把棋盘缩到 HUD 与虚拟按键之间，别让出块区被顶栏挡住。
   */
  fitInkCamera() {
    const safe = this.safeArea || { top: 0, bottom: 0 };
    const innerH = window.innerHeight;
    const bandTop = safe.top;
    const bandBottom = innerH - safe.bottom;
    const avail = bandBottom - bandTop;
    if (avail < 160) return;
    this.camera.updateProjectionMatrix();

    const place = (radius, lookY) => {
      const look = new THREE.Vector3(0, lookY, 0);
      const yaw = this.cameraBase.yaw;
      this.camera.position.set(
        Math.sin(yaw) * radius,
        look.y + this.cameraBase.height,
        Math.cos(yaw) * radius,
      );
      this.camera.lookAt(look);
      this.camera.updateMatrixWorld();
      const toScreenY = (y) => {
        const v = new THREE.Vector3(0, y, 0).project(this.camera);
        return (-v.y * 0.5 + 0.5) * innerH;
      };
      return { top: toScreenY(ROWS), bottom: toScreenY(0) };
    };

    // 1) 先按高度缩放到安全区
    let radius = this.cameraBase.radius;
    for (let i = 0; i < 80; i += 1) {
      const m = place(radius, this.cameraBase.lookY);
      if (m.bottom - m.top <= avail * 0.94) break;
      radius += 0.9;
    }
    // 2) 再上下平移，让棋盘落在顶栏和按键正中间（顶部要避开 HUD）
    let lookY = this.cameraBase.lookY;
    for (let pass = 0; pass < 6; pass += 1) {
      const m = place(radius, lookY);
      const boardPx = Math.max(1, m.bottom - m.top);
      const worldPerPx = ROWS / boardPx;
      let shiftPx = 0;
      if (m.top < bandTop) shiftPx = bandTop - m.top;
      else if (m.bottom > bandBottom) shiftPx = bandBottom - m.bottom;
      if (Math.abs(shiftPx) < 1) break;
      lookY += shiftPx * worldPerPx; // 镜头抬高 = 画面整体下移
      lookY = Math.max(2, Math.min(18, lookY));
    }
    this.cameraBase.radius = radius;
    this.cameraBase.lookY = lookY;
  }

  setupComposer() {
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.38,
      0.32,
      0.9,
    );
    // Bloom is a soft effect: render its internal mip chain at roughly half
    // resolution. It looks identical after compositing but costs a quarter.
    const bloomSetSize = this.bloom.setSize.bind(this.bloom);
    this.bloom.setSize = (w, h) => bloomSetSize(
      Math.max(2, Math.round(w * 0.55)),
      Math.max(2, Math.round(h * 0.55)),
    );
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.composer.setPixelRatio(this.renderer.getPixelRatio() * this.qualityPresets[this.quality].scale);
    this.composer.setSize(window.innerWidth, window.innerHeight);
    this.applyQuality(this.quality);
  }

  applyQuality(level) {
    this.quality = Math.max(0, Math.min(this.qualityPresets.length - 1, level));
    const preset = this.qualityPresets[this.quality];
    if (this.composer) {
      this.composer.setPixelRatio((this.basePixelRatio || this.renderer.getPixelRatio()) * preset.scale);
      this.composer.setSize(window.innerWidth, window.innerHeight);
    }
    if (this.bloom) {
      this.bloom.enabled = this.ink ? false : preset.bloomOn;
      this.bloom.strength = preset.bloom;
    }
    if (this.renderer) {
      const shouldCast = this.ink ? false : preset.shadows;
      const shadowChanged = this.renderer.shadowMap.enabled !== shouldCast;
      this.renderer.shadowMap.enabled = shouldCast;
      if (this.keyLight) this.keyLight.castShadow = shouldCast;
      if (shadowChanged) {
        this.renderer.shadowMap.needsUpdate = true;
        this.scene.traverse((o) => {
          if (o.isMesh && o.material) {
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            mats.forEach((m) => { m.needsUpdate = true; });
          }
        });
      }
    }
    this.dirty = true;
    return this.quality;
  }

  setupLights() {
    const hemi = new THREE.HemisphereLight(0x9a8cff, 0x090617, 1.15);
    this.hemiLight = hemi;
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffffff, 2.0);
    key.position.set(9, 19, 14);
    key.castShadow = true;
    key.shadow.mapSize.set(512, 512);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 60;
    key.shadow.camera.left = -14;
    key.shadow.camera.right = 14;
    key.shadow.camera.top = 28;
    key.shadow.camera.bottom = -8;
    key.shadow.bias = -0.0008;
    key.shadow.normalBias = 0.03;
    this.keyLight = key;
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0x3fdcff, 0.7);
    fill.position.set(-12, 7, 9);
    this.scene.add(fill);

    const rimMagenta = new THREE.PointLight(0xff2bd6, 20, 36, 2);
    rimMagenta.position.set(-9, 4, -2);
    this.scene.add(rimMagenta);
    const rimCyan = new THREE.PointLight(0x22e4ff, 18, 36, 2);
    rimCyan.position.set(9, 16, -3);
    this.scene.add(rimCyan);
    const under = new THREE.PointLight(0x6b4dff, 8, 20, 2);
    under.position.set(0, -1.5, 5);
    this.scene.add(under);
  }

  setupBackdrop() {
    const skyGeo = new THREE.SphereGeometry(90, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
      },
      vertexShader: `
        varying vec3 vWorld;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        varying vec3 vWorld;
        uniform float uTime;
        void main() {
          vec3 d = normalize(vWorld);
          float h = d.y;
          vec3 top = vec3(0.006, 0.008, 0.030);
          vec3 mid = vec3(0.055, 0.012, 0.095);
          vec3 bot = vec3(0.010, 0.020, 0.060);
          vec3 col = mix(bot, mid, smoothstep(-0.45, 0.18, h));
          col = mix(col, top, smoothstep(0.2, 0.9, h));
          float glow = pow(max(0.0, 1.0 - abs(h + 0.08)), 10.0);
          col += vec3(0.18, 0.02, 0.20) * glow;
          float aurora = sin(d.x * 5.0 + uTime * 0.10) * sin(d.z * 4.0 - uTime * 0.07);
          col += vec3(0.02, 0.08, 0.11) * max(0.0, aurora) * smoothstep(-0.1, 0.5, h) * 0.7;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.sky = new THREE.Mesh(skyGeo, skyMat);
    this.sky.userData.background = true;
    this.scene.add(this.sky);

    const starGeo = new THREE.BufferGeometry();
    const count = 700;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      // 全部放在棋盘平面（z = 0）之后，避免星光飘到方块前面挡住视线。
      positions[i * 3] = rand(-95, 95);
      positions[i * 3 + 1] = rand(-14, 78);
      positions[i * 3 + 2] = -rand(30, 96);
      const c = new THREE.Color().setHSL(rand(0.5, 0.82), rand(0.4, 0.9), rand(0.55, 0.9));
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.stars = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({
        size: 0.18,
        vertexColors: true,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
      }),
    );
    this.scene.add(this.stars);

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x7a4cff,
      wireframe: true,
      transparent: true,
      opacity: 0.055,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.rings = [];
    for (let i = 0; i < 3; i += 1) {
      const radius = 16 + i * 7;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.05, 4, 90), ringMat);
      // 只做小角度倾斜，并整体推到棋盘后面：圆环的 z 永远不会越过棋盘平面，
      // 因此不会出现「背景圆环穿过中心时挡在方块前面」。
      ring.rotation.set(rand(-0.12, 0.12), rand(-0.3, 0.3), rand(0, Math.PI));
      ring.position.set(rand(-6, 6), rand(5, 18), -(26 + i * 9));
      this.scene.add(ring);
      this.rings.push(ring);
    }

    const beamMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color(0x5b3dff) },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform vec3 uColor;
        void main() {
          float a = sin(vUv.x * 3.14159) * (0.22 + 0.78 * smoothstep(0.0, 0.45, vUv.y));
          float edge = smoothstep(0.0, 0.2, vUv.x) * smoothstep(1.0, 0.8, vUv.x);
          gl_FragColor = vec4(uColor, a * edge * 0.075);
        }
      `,
    });
    this.beams = [];
    [-1, 1].forEach((side) => {
      const beam = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 34), beamMat.clone());
      beam.material.uniforms.uColor.value = new THREE.Color(side < 0 ? 0xff2bd6 : 0x22e4ff);
      beam.position.set(side * 8.5, 13, -4);
      beam.rotation.y = side * 0.12;
      this.scene.add(beam);
      this.beams.push(beam);
    });
  }

  setupFloor() {
    this.darkFloorMaterial = new THREE.MeshStandardMaterial({
      color: 0x020108,
      metalness: 0.6,
      roughness: 0.48,
      envMapIntensity: 0.22,
    });
    this.inkFloorMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), this.ink ? this.inkFloorMaterial : this.darkFloorMaterial);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -2.4;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.floorMesh = floor;

    const grid = new THREE.GridHelper(80, 80, 0x6b34ff, 0x1b174a);
    grid.position.y = -2.38;
    grid.material.transparent = true;
    grid.material.opacity = 0.22;
    grid.material.depthWrite = false;
    this.scene.add(grid);
    this.floorGrid = grid;

    const glowTex = makeGradientTexture();
    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 18),
      new THREE.MeshBasicMaterial({
        map: glowTex,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = -2.37;
    this.scene.add(glow);
    this.floorGlow = glow;

    const ringA = new THREE.Mesh(
      new THREE.TorusGeometry(6.4, 0.022, 6, 100),
      new THREE.MeshBasicMaterial({ color: 0x22e4ff, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending }),
    );
    ringA.rotation.x = Math.PI / 2;
    ringA.position.y = -2.35;
    this.scene.add(ringA);
    const ringB = ringA.clone();
    ringB.scale.setScalar(1.12);
    ringB.material = ringA.material.clone();
    ringB.material.color.setHex(0xff2bd6);
    ringB.material.opacity = 0.45;
    this.scene.add(ringB);

    this.baseRings = [ringA, ringB];
  }

  setupWell() {
    this.well = new THREE.Group();
    this.scene.add(this.well);

    this.panelTexture = makePanelTexture();
    this.inkPanelTexture = makeInkPanelTexture();
    const back = new THREE.Mesh(
      new THREE.BoxGeometry(BOARD_W + 0.7, BOARD_H + 0.7, 0.36),
      new THREE.MeshBasicMaterial({
        map: this.ink ? this.inkPanelTexture : this.panelTexture,
        transparent: !this.ink,
        opacity: this.ink ? 1 : 0.95,
        depthWrite: false,
      }),
    );
    back.position.set(0, CENTER_Y, -0.55);
    this.well.add(back);
    this.wellBack = back;

    const linePositions = [];
    for (let x = 0; x <= COLS; x += 1) {
      linePositions.push(x - HALF_W, 0, -0.36, x - HALF_W, BOARD_H, -0.36);
    }
    for (let y = 0; y <= ROWS; y += 1) {
      linePositions.push(-HALF_W, y, -0.36, HALF_W, y, -0.36);
    }
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
    this.gridLines = new THREE.LineSegments(
      lineGeo,
      new THREE.LineBasicMaterial({
        color: this.ink ? 0x777777 : 0x5448d8,
        transparent: true,
        opacity: this.ink ? 0.32 : 0.22,
        blending: this.ink ? THREE.NormalBlending : THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.well.add(this.gridLines);

    const railMat = new THREE.MeshPhysicalMaterial({
      color: 0x0c0b20,
      metalness: 0.9,
      roughness: 0.2,
      clearcoat: 1,
      envMapIntensity: 1.3,
    });
    this.railMaterial = railMat;
    this.inkRailMaterial = new THREE.MeshBasicMaterial({ color: 0x1d1d1d });
    this.railMeshes = [];
    const railSkin = this.ink ? this.inkRailMaterial : railMat;
    const railGeo = new RoundedBoxGeometry(0.34, BOARD_H + 0.8, 1.05, 3, 0.09);
    const left = new THREE.Mesh(railGeo, railSkin);
    left.position.set(-HALF_W - 0.25, CENTER_Y, 0);
    left.castShadow = true;
    left.receiveShadow = true;
    this.well.add(left);
    this.railMeshes.push(left);
    const right = left.clone();
    right.position.x = HALF_W + 0.25;
    this.well.add(right);
    this.railMeshes.push(right);

    const stripGeo = new THREE.BoxGeometry(0.075, BOARD_H, 0.09);
    this.inkStripMaterial = new THREE.MeshBasicMaterial({ color: 0x161616 });
    this.stripMaterials = [
      new THREE.MeshBasicMaterial({ color: 0x22e4ff }),
      new THREE.MeshBasicMaterial({ color: 0xff2bd6 }),
      new THREE.MeshBasicMaterial({ map: makeHorizontalGradientTexture() }),
    ];
    this.stripMeshes = [];
    const stripL = new THREE.Mesh(stripGeo, this.ink ? this.inkStripMaterial : this.stripMaterials[0]);
    stripL.position.set(-HALF_W - 0.06, CENTER_Y, 0.56);
    this.well.add(stripL);
    this.stripMeshes.push(stripL);
    const stripR = stripL.clone();
    stripR.material = this.ink ? this.inkStripMaterial : this.stripMaterials[1];
    stripR.position.x = HALF_W + 0.06;
    this.well.add(stripR);
    this.stripMeshes.push(stripR);

    // Bottom glowing floor strip connecting the side rails directly under row 0 (y = 0)
    const stripBottomGeo = new THREE.BoxGeometry(BOARD_W + 0.12, 0.075, 0.09);
    const stripBottom = new THREE.Mesh(
      stripBottomGeo,
      this.ink ? this.inkStripMaterial : this.stripMaterials[2],
    );
    stripBottom.position.set(0, 0, 0.56);
    this.well.add(stripBottom);
    this.stripMeshes.push(stripBottom);

    // Solid well base floor for blocks to rest upon
    const floorBedGeo = new THREE.BoxGeometry(BOARD_W, 0.08, 1.02);
    const floorBed = new THREE.Mesh(floorBedGeo, railSkin);
    floorBed.position.set(0, -0.04, 0);
    floorBed.receiveShadow = true;
    this.well.add(floorBed);
    this.railMeshes.push(floorBed);

    const topRail = new THREE.Mesh(
      new RoundedBoxGeometry(BOARD_W + 0.95, 0.34, 1.05, 3, 0.09),
      railSkin,
    );
    topRail.position.set(0, BOARD_H + 0.2, 0);
    topRail.castShadow = true;
    this.well.add(topRail);
    this.railMeshes.push(topRail);
    const bottomRail = topRail.clone();
    bottomRail.position.y = -0.17;
    this.well.add(bottomRail);
    this.railMeshes.push(bottomRail);

    const capGeo = new THREE.BoxGeometry(0.5, 0.08, 0.12);
    this.capMeshes = [];
    [-1, 1].forEach((side) => {
      [0, BOARD_H].forEach((y) => {
        // 每个角一块独立材质，切换主题时不会被别的对象改到颜色
        const base = new THREE.MeshBasicMaterial({ color: side < 0 ? 0x22e4ff : 0xff2bd6 });
        const cap = new THREE.Mesh(capGeo, this.ink ? this.inkStripMaterial : base);
        cap.position.set(side * (HALF_W - 0.2), y, 0.58);
        this.well.add(cap);
        this.capMeshes.push({ mesh: cap, base });
      });
    });

    const labelGeo = new THREE.PlaneGeometry(3.6, 0.6);
    const labelCanvas = document.createElement('canvas');
    labelCanvas.width = 512;
    labelCanvas.height = 96;
    const lctx = labelCanvas.getContext('2d');
    lctx.clearRect(0, 0, 512, 96);
    lctx.font = '700 44px Arial';
    lctx.textAlign = 'center';
    lctx.textBaseline = 'middle';
    lctx.fillStyle = 'rgba(150,140,255,0.65)';
    lctx.letterSpacing = '12px';
    lctx.fillText('NEON GRID // 10 × 20', 256, 50);
    const labelTex = new THREE.CanvasTexture(labelCanvas);
    labelTex.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Mesh(
      labelGeo,
      new THREE.MeshBasicMaterial({ map: labelTex, transparent: true, opacity: 0.55, depthWrite: false }),
    );
    label.position.set(0, -0.95, 0.6);
    this.well.add(label);
    this.labelMesh = label;

    const topGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(BOARD_W + 1.2, 1.2),
      new THREE.MeshBasicMaterial({
        map: makeGradientTexture(),
        transparent: true,
        opacity: 0.24,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    topGlow.position.set(0, BOARD_H + 0.4, 0.2);
    this.well.add(topGlow);
    this.topGlow = topGlow;

    this.well.traverse((o) => {
      if (o.isMesh && o.geometry && o.geometry.type !== 'PlaneGeometry') o.receiveShadow = true;
    });
    if (this.ink) this.topGlow.visible = false;
  }

  setupBlocks() {
    this.blockGeo = new RoundedBoxGeometry(0.91, 0.91, 0.91, 4, 0.11);
    this.edgeGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(0.9, 0.9, 0.9));
    this.ghostGeo = new THREE.BoxGeometry(0.88, 0.88, 0.88);
    // 墨水屏用直角方块：圆角在正视图下会显得糊，直角更接近印刷感
    this.inkBlockGeo = new THREE.BoxGeometry(0.93, 0.93, 0.93);
    this.inkGhostEdgeGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(0.88, 0.88, 0.88));
    this.inkGhostEdgeMaterial = new THREE.LineBasicMaterial({
      color: 0x5a5a5a,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.inkGhostEdgeMaterial.userData.shared = true;
    // 墨水屏里所有方块同色，正在操作的方块用一圈白描边区分出来
    this.inkActiveEdgeMaterial = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 1,
      depthWrite: false,
    });
    this.inkActiveEdgeMaterial.userData.shared = true;

    this.materials = {};
    this.activeMaterials = {};
    this.edgeMaterials = {};
    this.ghostMaterials = {};
    this.inkMaterials = {};
    this.inkActiveMaterials = {};
    this.inkGhostMaterials = {};
    for (const type of Object.keys(HEX)) {
      const color = new THREE.Color(HEX[type]);
      this.materials[type] = new THREE.MeshPhysicalMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.18,
        metalness: 0.16,
        roughness: 0.3,
        clearcoat: 0.55,
        clearcoatRoughness: 0.12,
        envMapIntensity: 0.35,
      });
      this.activeMaterials[type] = this.materials[type].clone();
      this.activeMaterials[type].emissiveIntensity = 0.3;
      this.edgeMaterials[type] = new THREE.LineBasicMaterial({
        color,
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.ghostMaterials[type] = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.075,
        depthWrite: false,
      });

      // 墨水屏：无光照平面色 + 靠纸白缝隙分辨方块，亮度从深到浅拉开
      const inkGray = new THREE.Color(INK_PALETTE[type]);
      this.inkMaterials[type] = new THREE.MeshBasicMaterial({ color: inkGray });
      // 正在操作的方块压深一点，和已经堆好的方块、以及浅色虚影区分开
      this.inkActiveMaterials[type] = new THREE.MeshBasicMaterial({ color: inkGray.clone().offsetHSL(0, 0, -0.05) });
      this.inkGhostMaterials[type] = new THREE.MeshBasicMaterial({
        color: 0x1f1f1f,
        transparent: true,
        opacity: 0.26,
        depthWrite: false,
      });
    }
  }

  faceMaterial(type, active = false) {
    if (this.ink) return active ? this.inkActiveMaterials[type] : this.inkMaterials[type];
    return active ? this.activeMaterials[type] : this.materials[type];
  }

  ghostMaterial(type) {
    return this.ink ? this.inkGhostMaterials[type] : this.ghostMaterials[type];
  }

  makeBlock(type, { active = false, ghost = false, edge = true, castShadow = true } = {}) {
    const group = new THREE.Group();
    if (ghost) {
      if (this.ink) {
        // 墨水屏的落点提示只画轮廓：实心灰块会被误认成已经落好的方块
        const edgeLine = new THREE.LineSegments(this.inkGhostEdgeGeo, this.inkGhostEdgeMaterial);
        edgeLine.position.z = 0.02;
        group.add(edgeLine);
        return group;
      }
      const mesh = new THREE.Mesh(this.ghostGeo, this.ghostMaterial(type));
      mesh.renderOrder = 1;
      group.add(mesh);
      const edgeLine = new THREE.LineSegments(
        this.edgeGeo,
        new THREE.LineBasicMaterial({
          color: HEX[type],
          transparent: true,
          opacity: 0.25,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      group.add(edgeLine);
      return group;
    }
    const mesh = new THREE.Mesh(this.ink ? this.inkBlockGeo : this.blockGeo, this.faceMaterial(type, active));
    mesh.castShadow = castShadow && !this.ink;
    mesh.receiveShadow = !this.ink;
    group.add(mesh);
    if (edge && !this.ink) {
      const line = new THREE.LineSegments(this.edgeGeo, this.edgeMaterials[type]);
      line.scale.setScalar(1.015);
      line.renderOrder = 2;
      group.add(line);
    } else if (active && this.ink) {
      const line = new THREE.LineSegments(this.edgeGeo, this.inkActiveEdgeMaterial);
      line.renderOrder = 2;
      group.add(line);
    }
    return group;
  }

  setupAttract() {
    this.attractGroup = new THREE.Group();
    this.scene.add(this.attractGroup);
    const layouts = [
      { type: 'T', cells: [[1, 2], [0, 1], [1, 1], [2, 1]], pos: [-8.3, 4.6, -3.2], rot: 0.5, scale: 1.15 },
      { type: 'L', cells: [[2, 2], [0, 1], [1, 1], [2, 1]], pos: [8.1, 15.2, -3.6], rot: -0.35, scale: 1.25 },
      { type: 'S', cells: [[1, 2], [2, 2], [0, 1], [1, 1]], pos: [-8.4, 16.1, -3.4], rot: 0.9, scale: 1.05 },
      { type: 'I', cells: [[0, 1], [1, 1], [2, 1], [3, 1]], pos: [7.8, 6.6, -3.0], rot: 0.2, scale: 1.1 },
    ];
    layouts.forEach((cfg, index) => {
      const g = new THREE.Group();
      cfg.cells.forEach(([x, y]) => {
        const b = this.makeBlock(cfg.type, { active: true });
        b.position.set((x - 1.5) * 0.94, (y - 1.5) * 0.94, 0);
        g.add(b);
      });
      g.position.set(...cfg.pos);
      g.rotation.set(rand(-0.3, 0.3), cfg.rot, rand(-0.2, 0.2));
      g.scale.setScalar(cfg.scale);
      g.userData = { baseY: cfg.pos[1], phase: index * 1.7, speed: 0.5 + index * 0.11 };
      this.attractGroup.add(g);
      this.attract.push(g);
    });

    const cubeGeo = new THREE.BoxGeometry(0.5, 0.5, 0.5);
    for (let i = 0; i < 9; i += 1) {
      const m = new THREE.Mesh(
        cubeGeo,
        new THREE.MeshBasicMaterial({
          color: new THREE.Color().setHSL(rand(0.48, 0.92), 0.9, 0.62),
          wireframe: true,
          transparent: true,
          opacity: 0.16,
          depthWrite: false,
        }),
      );
      m.position.set(rand(-16, 16), rand(1, 22), -rand(6, 16));
      m.rotation.set(rand(0, 3), rand(0, 3), rand(0, 3));
      m.userData = { phase: rand(0, 6), speed: rand(0.2, 0.5) };
      this.attractGroup.add(m);
      this.attract.push(m);
    }
  }

  setMode(mode) {
    this.mode = mode;
    if (this.attractGroup) this.attractGroup.visible = mode === 'title' && !this.ink;
    if (mode !== 'title') this.setBoard(Array.from({ length: ROWS }, () => Array(COLS).fill(null)), { immediate: true });
    this.dirty = true;
  }

  setBoard(board, opts = {}) {
    const { animate = false, oldBoard = null, clearedRows = [], newCells = [], immediate = false } = opts;
    this.lastBoard = board.map((row) => row.slice());
    this.dirty = true;
    while (this.boardGroup.children.length) {
      const child = this.boardGroup.children.pop();
      this.boardGroup.remove(child);
    }
    if (immediate || !animate || !oldBoard) {
      for (let y = 0; y < ROWS; y += 1) {
        for (let x = 0; x < COLS; x += 1) {
          const type = board[y][x];
          if (!type) continue;
          const block = this.makeBlock(type, { edge: false, castShadow: false });
          block.position.set(cellX(x), cellY(y), 0);
          this.boardGroup.add(block);
        }
      }
      return;
    }

    const cleared = new Set(clearedRows);
    for (let x = 0; x < COLS; x += 1) {
      const oldYs = [];
      for (let y = 0; y < ROWS; y += 1) {
        if (oldBoard[y][x] && !cleared.has(y)) oldYs.push(y);
      }
      const newYs = [];
      for (let y = 0; y < ROWS; y += 1) if (board[y][x]) newYs.push(y);
      newYs.forEach((y, i) => {
        const type = board[y][x];
        const block = this.makeBlock(type, { edge: false, castShadow: false });
        const fromY = oldYs[i] != null ? oldYs[i] : y;
        const startY = cellY(fromY);
        const endY = cellY(y);
        block.position.set(cellX(x), startY, 0);
        this.boardGroup.add(block);
        if (fromY !== y) {
          this.tweens.push({
            t: 0,
            dur: 0.14 + Math.min(4, Math.abs(fromY - y)) * 0.012,
            delay: 0,
            obj: block,
            // 注意：p 是「已经过缓动」的 0→1 进度，必须插值到具体坐标，
            // 不能直接当成坐标用（否则整摞方块会塌到最底下一格）。
            apply: (p) => {
              block.position.y = startY + (endY - startY) * p;
            },
            ease: easeOutCubic,
          });
        }
        if (newCells.some(([nx, ny]) => nx === x && ny === y)) {
          block.scale.setScalar(0.4);
          this.tweens.push({
            t: 0,
            dur: 0.24,
            delay: 0.02,
            apply: (p) => { block.scale.setScalar(0.4 + 0.6 * easeOutBack(Math.min(1, p))); },
          });
        }
      });
    }
  }

  clearBoard() {
    while (this.boardGroup.children.length) {
      this.boardGroup.remove(this.boardGroup.children.pop());
    }
    this.dirty = true;
  }

  setActive(piece, { spawn = false } = {}) {
    if (!this.activeGroup) {
      this.activeGroup = new THREE.Group();
      this.scene.add(this.activeGroup);
    }
    if (!piece) {
      this.clearActive();
      return;
    }
    const key = `${piece.type}:${piece.rot}`;
    if (key !== this.activeKey) {
      this.activeKey = key;
      while (this.activeGroup.children.length) this.activeGroup.remove(this.activeGroup.children.pop());
      for (const [cx, cy] of cellsOf(piece)) {
        const block = this.makeBlock(piece.type, { active: true });
        block.position.set(cx + 0.5, cy + 0.5, 0);
        this.activeGroup.add(block);
      }
    }
    this.activeGroup.visible = true;
    const baseX = piece.x - HALF_W;
    const targetY = piece.y;
    if (spawn) {
      // 入场动画改成「位移+缩放衰减」，由 updateActive 每帧推进，
      // 不再用补间，避免和玩家操作抢同一个对象的坐标。
      this.spawnLift = 1.15;
      this.activePulse = 0;
      this.activeVisualY = targetY + this.spawnLift;
      this.activeGroup.scale.setScalar(0.86);
      this.activeGroup.position.set(baseX, this.activeVisualY, 0);
    } else {
      this.spawnLift = 0;
      this.activePulse = 0;
      this.activeVisualY = targetY;
      this.activeGroup.position.set(baseX, targetY, 0);
      this.activeGroup.scale.setScalar(1);
    }
    this.activeGroup.userData.piece = piece;
    this.dirty = true;
  }

  updateActive(piece, dt, { snap = false, ghostY = null } = {}) {
    if (!this.activeGroup || !piece) return;
    const baseX = piece.x - HALF_W;
    const prevX = this.activeGroup.position.x;
    const prevY = this.activeGroup.position.y;
    const prevScale = this.activeGroup.scale.x;
    this.activeGroup.position.x += (baseX - this.activeGroup.position.x) * Math.min(1, dt * 45);

    // 垂直方向严格贴合逻辑行坐标：以前用插值追赶，高等级下会落后 1~3 格，
    // 落锁瞬间「啪」地弹到位，看起来就像方块突然砸下去。
    this.activeVisualY = piece.y;
    if (snap) this.spawnLift = 0;
    if (this.spawnLift > 0) {
      this.spawnLift = Math.max(0, this.spawnLift - dt * 12);
    }
    this.activeGroup.position.y = this.activeVisualY + this.spawnLift;

    const liftT = 1 - Math.min(1, this.spawnLift / 1.15);
    let scale = 0.86 + 0.14 * liftT;
    if (this.activePulse > 0) {
      scale += 0.1 * (this.activePulse / 0.16);
      this.activePulse = Math.max(0, this.activePulse - dt);
    }
    this.activeGroup.scale.setScalar(scale);

    if (this.ink && (Math.abs(this.activeGroup.position.x - prevX) > 0.002
      || Math.abs(this.activeGroup.position.y - prevY) > 0.002
      || Math.abs(scale - prevScale) > 0.002)) {
      this.dirty = true;
    }

    if (ghostY != null) this.setGhost(piece, ghostY);
  }

  pulseActive() {
    this.activePulse = 0.16;
    this.dirty = true;
  }

  clearActive() {
    if (this.activeGroup) {
      this.activeGroup.visible = false;
      this.activeGroup.scale.setScalar(1);
      while (this.activeGroup.children.length) this.activeGroup.remove(this.activeGroup.children.pop());
    }
    this.activeKey = null;
    this.activeVisualY = null;
    this.spawnLift = 0;
    this.activePulse = 0;
    this.hideGhost();
    this.dirty = true;
  }

  setGhost(piece, ghostY) {
    if (!piece) {
      this.hideGhost();
      return;
    }
    if (!this.ghostGroup) {
      this.ghostGroup = new THREE.Group();
      this.scene.add(this.ghostGroup);
    }
    this.ghostY = ghostY;
    const key = `${piece.type}:${piece.rot}`;
    let changed = false;
    if (key !== this.ghostKey) {
      changed = true;
      this.ghostKey = key;
      while (this.ghostGroup.children.length) {
        const child = this.ghostGroup.children.pop();
        this.ghostGroup.remove(child);
        child.traverse((o) => {
          // 共享材质（墨水屏的轮廓线）不能随方块一起释放
          if (o.isLineSegments && o.material && !o.material.userData.shared) o.material.dispose();
        });
      }
      for (const [cx, cy] of cellsOf(piece)) {
        const block = this.makeBlock(piece.type, { ghost: true });
        block.position.set(cx + 0.5, cy + 0.5, 0);
        this.ghostGroup.add(block);
      }
    }
    const gx = piece.x - HALF_W;
    if (!this.ghostGroup.visible
      || Math.abs(this.ghostGroup.position.x - gx) > 1e-4
      || Math.abs(this.ghostGroup.position.y - ghostY) > 1e-4) {
      changed = true;
    }
    this.ghostGroup.visible = true;
    this.ghostGroup.position.set(gx, ghostY, 0);
    if (changed) this.dirty = true;
  }

  hideGhost() {
    if (this.ghostGroup && this.ghostGroup.visible) {
      this.ghostGroup.visible = false;
      this.dirty = true;
    }
  }

  hardDropTrail(piece, fromY, toY) {
    if (!piece || this.ink) return; // 墨水屏上残影会让整屏闪一下，直接省掉
    const count = Math.min(6, Math.max(2, toY - fromY));
    for (let i = 0; i < count; i += 1) {
      const group = new THREE.Group();
      const mat = this.activeMaterials[piece.type].clone();
      mat.transparent = true;
      mat.opacity = 0.22 * (1 - i / count);
      mat.depthWrite = false;
      for (const [cx, cy] of piece.cells) {
        const mesh = new THREE.Mesh(this.blockGeo, mat);
        mesh.position.set(cx + 0.5, cy + 0.5, 0);
        group.add(mesh);
      }
      const y = fromY + ((toY - fromY) * i) / count;
      group.position.set(piece.x - HALF_W, y, 0);
      this.scene.add(group);
      this.effects.push({
        t: 0,
        dur: 0.28 + i * 0.02,
        update: (p, dt, obj) => {
          obj.position.y -= dt * 1.4;
          obj.children.forEach((m) => { m.material.opacity = 0.22 * (1 - p) * (1 - i / count); });
        },
        done: () => {
          mat.dispose();
          this.scene.remove(group);
        },
        obj: group,
      });
    }
  }

  shatter(clearedCells, clearedRows) {
    if (!clearedCells || clearedCells.length === 0) return;
    // 墨水屏：碎屑/粒子会让整屏连续重绘并留下残影，只保留一次轻微闪动
    if (this.ink) {
      this.dirty = true;
      return;
    }
    const pointsPositions = [];
    const pointsColors = [];
    for (const cell of clearedCells) {
      const px = cellX(cell.x);
      const py = cellY(cell.y);
      for (let i = 0; i < 9; i += 1) {
        pointsPositions.push(px + rand(-0.4, 0.4), py + rand(-0.4, 0.4), rand(0.1, 0.7));
        const color = new THREE.Color(HEX[cell.type]);
        pointsColors.push(color.r, color.g, color.b);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pointsPositions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(pointsColors, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.16,
      vertexColors: true,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const points = new THREE.Points(geo, mat);
    this.scene.add(points);
    const velocities = [];
    for (let i = 0; i < pointsPositions.length / 3; i += 1) {
      // 碎片只在棋盘平面附近扩散，不要朝观众/方块前方喷。
      velocities.push(new THREE.Vector3(rand(-5.5, 5.5), rand(1.5, 8.5), rand(-3, 2.2)));
    }
    this.effects.push({
      t: 0,
      dur: 0.9,
      update: (p, dt, obj) => {
        obj.material.opacity = 1 - p;
        const pos = obj.geometry.attributes.position;
        for (let i = 0; i < velocities.length; i += 1) {
          velocities[i].y -= dt * 9;
          pos.array[i * 3] += velocities[i].x * dt;
          pos.array[i * 3 + 1] += velocities[i].y * dt;
          pos.array[i * 3 + 2] += velocities[i].z * dt;
        }
        pos.needsUpdate = true;
        obj.material.size = 0.2 * (1 - p) + 0.02;
      },
      done: () => {
        geo.dispose();
        mat.dispose();
        this.scene.remove(points);
      },
      obj: points,
    });

    for (const cell of clearedCells) {
      const block = this.makeBlock(cell.type, { edge: false, castShadow: false });
      block.position.set(cellX(cell.x), cellY(cell.y), 0);
      const mesh = block.children[0];
      const matClone = mesh.material.clone();
      matClone.transparent = true;
      matClone.opacity = 1;
      matClone.depthWrite = false;
      mesh.material = matClone;
      const vel = new THREE.Vector3(rand(-3.2, 3.2), rand(1.8, 6.5), rand(-1.8, 0.9));
      const spin = new THREE.Vector3(rand(-6, 6), rand(-6, 6), rand(-8, 8));
      this.scene.add(block);
      this.effects.push({
        t: 0,
        dur: rand(0.55, 0.85),
        update: (p, dt, obj) => {
          vel.y -= dt * 10;
          obj.position.x += vel.x * dt;
          obj.position.y += vel.y * dt;
          obj.position.z += vel.z * dt;
          obj.rotation.x += spin.x * dt;
          obj.rotation.y += spin.y * dt;
          obj.rotation.z += spin.z * dt;
          obj.scale.setScalar(Math.max(0.01, 1 - easeOutCubic(p)));
          obj.children.forEach((child) => {
            if (child.material) child.material.opacity = 1 - p;
          });
        },
        done: () => {
          matClone.dispose();
          this.scene.remove(block);
        },
        obj: block,
      });
    }

    for (const y of clearedRows) {
      const ringGeo = new THREE.RingGeometry(0.4, 0.52, 48);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xbff7ff,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.set(0, cellY(y), 1.6);
      this.scene.add(ring);
      this.effects.push({
        t: 0,
        dur: 0.5,
        update: (p, dt, obj) => {
          obj.scale.setScalar(1 + p * 10);
          obj.material.opacity = 0.9 * (1 - p);
        },
        done: () => {
          ringGeo.dispose();
          ringMat.dispose();
          this.scene.remove(ring);
        },
        obj: ring,
      });
    }
    this.shake(0.22 + Math.min(clearedCells.length, 40) * 0.008);
  }

  flash() {
    if (this.ink) return;
    // small sparkle on the board rim, used for level ups
    const geo = new THREE.RingGeometry(2, 2.1, 64);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.7,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(0, CENTER_Y, 1.4);
    this.scene.add(mesh);
    this.effects.push({
      t: 0,
      dur: 0.6,
      update: (p, dt, obj) => {
        obj.scale.setScalar(1 + p * 5);
        obj.material.opacity = 0.7 * (1 - p);
      },
      done: () => {
        geo.dispose(); mat.dispose(); this.scene.remove(mesh);
      },
      obj: mesh,
    });
  }

  shake(amount) {
    if (this.ink) return; // 墨水屏抖动会留下整屏残影
    this.screenShake = Math.max(this.screenShake, amount);
    this.shakeTime = 0.3;
  }

  clearEffects() {
    const fx = this.effects.slice();
    this.effects.length = 0;
    for (const effect of fx) {
      try { effect.done?.(); } catch (_) { /* ignore cleanup errors */ }
    }
    this.tweens.length = 0;
    this.screenShake = 0;
    this.shakeTime = 0;
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const aspect = w / h;
    this.camera.aspect = aspect;
    if (this.ink) {
      // 墨水屏用「正视图 + 小视角」：近似正交投影，方块变成横平竖直的方块，
      // 没有透视倾斜和上半面的灰阶渐变，在 300PPI 上边缘最锐利。
      this.camera.fov = 11;
      this.cameraBase = { yaw: 0, radius: 104, height: 0, lookY: 10, fov: 11 };
    } else {
      this.camera.fov = aspect < 0.75 ? 47 : 43;
      if (aspect < 0.75) {
        this.cameraBase = { yaw: 0.18, radius: 34.5, height: 1.7, lookY: 9.8, fov: 47 };
      } else if (aspect < 1.15) {
        this.cameraBase = { yaw: 0.23, radius: 33.5, height: 2.1, lookY: 9.8, fov: 45 };
      } else if (window.innerHeight < 520) {
        this.cameraBase = { yaw: 0.2, radius: 42, height: 1.8, lookY: 10.2, fov: 43 };
      } else {
        this.cameraBase = { yaw: 0.26, radius: 33, height: 2.3, lookY: 10, fov: 43 };
      }
    }
    if (this.ink) this.fitInkCamera();
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio((this.basePixelRatio || this.renderer.getPixelRatio()) * this.qualityPresets[this.quality].scale);
    this.composer.setSize(w, h);
    this.dirty = true;
  }

  updateCamera(dt, elapsed = 0) {
    const target = this.cameraBase;
    if (this.ink) {
      // 墨水屏：镜头完全静止，只在 resize 时换一次机位
      this.cameraState.yaw = target.yaw;
      this.cameraState.height = target.height;
      this.cameraState.radius = target.radius;
      this.cameraState.lookY = target.lookY;
      const look = new THREE.Vector3(0, target.lookY, 0);
      this.camera.position.set(
        Math.sin(target.yaw) * target.radius,
        look.y + target.height,
        Math.cos(target.yaw) * target.radius,
      );
      this.camera.lookAt(look);
      return;
    }
    const k = dt > 0 ? Math.min(1, dt * 2.5) : 1;
    this.mouse.x += (this.targetMouse.x - this.mouse.x) * (dt > 0 ? Math.min(1, dt * 3) : 1);
    this.mouse.y += (this.targetMouse.y - this.mouse.y) * (dt > 0 ? Math.min(1, dt * 3) : 1);
    let yaw = target.yaw;
    let height = target.height;
    let radius = target.radius;
    if (this.mode === 'title') {
      yaw += Math.sin(elapsed * 0.18) * 0.12;
      height += Math.sin(elapsed * 0.33) * 0.25;
    } else {
      yaw += Math.sin(elapsed * 0.23) * 0.012;
      height += Math.sin(elapsed * 0.5) * 0.06;
      yaw += this.mouse.x * 0.035;
      height += this.mouse.y * -0.5;
      radius += this.mouse.y * 0.4;
    }
    this.cameraState.yaw += (yaw - this.cameraState.yaw) * k;
    this.cameraState.height += (height - this.cameraState.height) * k;
    this.cameraState.radius += (radius - this.cameraState.radius) * k;
    this.cameraState.lookY += (target.lookY - this.cameraState.lookY) * k;
    const look = new THREE.Vector3(0, this.cameraState.lookY, 0);
    this.camera.position.set(
      Math.sin(this.cameraState.yaw) * this.cameraState.radius,
      look.y + this.cameraState.height,
      Math.cos(this.cameraState.yaw) * this.cameraState.radius,
    );
    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeTime > 0) {
      const amp = this.screenShake * (this.shakeTime / 0.3);
      shakeX = rand(-amp, amp);
      shakeY = rand(-amp, amp);
      this.camera.position.x += shakeX;
      this.camera.position.y += shakeY;
    }
    this.camera.lookAt(look);
  }

  update(dt, elapsed) {
    this.clockTime = elapsed;
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
      this.screenShake *= 0.9;
    }
    if (this.ink) {
      // 墨水屏：背景/星光全部静止，只有真正需要动的东西才重绘
      if (this.tweens.length || this.effects.length) this.dirty = true;
    } else {
      this.sky.material.uniforms.uTime.value = elapsed;
      // 绕 z 轴缓慢旋转：z 坐标保持不变，星星永远待在棋盘后面。
      this.stars.rotation.z = elapsed * 0.01;
      this.floorGrid.material.opacity = 0.18 + Math.sin(elapsed * 0.5) * 0.04;
      this.baseRings.forEach((ring, i) => {
        ring.rotation.z = elapsed * (i === 0 ? 0.05 : -0.03);
      });
      for (const ring of this.rings) {
        ring.rotation.z += dt * 0.01;
      }
      if (this.mode === 'title') {
        for (const obj of this.attract) {
          if (!obj.userData || !obj.userData.speed) continue;
          if (obj.userData.baseY != null) {
            obj.position.y = obj.userData.baseY + Math.sin(elapsed * obj.userData.speed + obj.userData.phase) * 0.35;
            obj.rotation.y += dt * 0.13;
            obj.rotation.z = Math.sin(elapsed * 0.45 + obj.userData.phase) * 0.12;
          } else {
            obj.rotation.x += dt * 0.15;
            obj.rotation.y += dt * 0.2;
          }
        }
      }
    }

    for (let i = this.tweens.length - 1; i >= 0; i -= 1) {
      const tw = this.tweens[i];
      // 目标对象已经从场景里移除（比如棋盘重建过），立刻丢弃这条补间，
      // 避免残留动画继续往已销毁的方块上写坐标。
      if (tw.obj && !tw.obj.parent) {
        this.tweens.splice(i, 1);
        continue;
      }
      if (tw.delay > 0) { tw.delay -= dt; continue; }
      tw.t += dt;
      const raw = Math.min(1, tw.t / tw.dur);
      const p = tw.ease ? tw.ease(raw) : raw;
      tw.apply(p, raw);
      if (raw >= 1) this.tweens.splice(i, 1);
    }
    for (let i = this.effects.length - 1; i >= 0; i -= 1) {
      const fx = this.effects[i];
      fx.t += dt;
      const p = Math.min(1, fx.t / fx.dur);
      fx.update?.(p, dt, fx.obj);
      if (p >= 1) {
        fx.done?.();
        this.effects.splice(i, 1);
      }
    }
    this.updateCamera(dt, elapsed);
  }

  /**
   * 普通设备：每帧走 EffectComposer（光晕+后处理）。
   * 墨水屏：只在场景真的变化时才重绘，避免持续刷新带来的闪烁和残影。
   */
  render() {
    if (this.ink) {
      if (!this.dirty) return;
      this.renderer.render(this.scene, this.camera);
      this.dirty = false;
      return;
    }
    this.composer.render();
  }
}

/**
 * Small secondary renderer used by the HOLD / NEXT cards.
 */
export class PreviewRenderer {
  constructor(canvas, { rows = 3, ink = false } = {}) {
    this.canvas = canvas;
    this.rows = rows;
    this.ink = !!ink;
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.setPixelRatio(this.ink ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = this.ink ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 60);
    this.camera.position.set(4.2, 3, 8);
    this.camera.lookAt(0, 0, 0);
    this.scene.add(new THREE.HemisphereLight(0xd8d4ff, 0x180a2a, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 3.2);
    key.position.set(4, 8, 6);
    this.scene.add(key);
    const rim = new THREE.PointLight(0xff38d0, 18, 20, 2);
    rim.position.set(-5, 2, 3);
    this.scene.add(rim);
    const rim2 = new THREE.PointLight(0x30e6ff, 14, 20, 2);
    rim2.position.set(5, -2, 2);
    this.scene.add(rim2);

    this.geo = new RoundedBoxGeometry(0.74, 0.74, 0.74, 3, 0.085);
    this.edgeGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(0.73, 0.73, 0.73));
    this.materials = {};
    this.inkMaterials = {};
    this.edgeMaterials = {};
    this.inkEdgeMaterials = {};
    for (const type of Object.keys(HEX)) {
      const color = new THREE.Color(HEX[type]);
      this.materials[type] = new THREE.MeshPhysicalMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.35,
        metalness: 0.3,
        roughness: 0.18,
        clearcoat: 1,
        clearcoatRoughness: 0.1,
      });
      this.inkMaterials[type] = new THREE.MeshBasicMaterial({ color: new THREE.Color(INK_PALETTE[type]) });
      this.edgeMaterials[type] = new THREE.LineBasicMaterial({
        color,
        transparent: true,
        opacity: 0.6,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.inkEdgeMaterials[type] = new THREE.LineBasicMaterial({
        color: 0x1a1a1a,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      });
    }
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.currentKey = '';
    this.resize();
  }

  addPiece(type, offsetY, cells, scale = 1.0) {
    const g = new THREE.Group();
    const xs = cells.map((c) => c[0]);
    const ys = cells.map((c) => c[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    cells.forEach(([x, y]) => {
      const block = new THREE.Group();
      const mesh = new THREE.Mesh(this.geo, this.ink ? this.inkMaterials[type] : this.materials[type]);
      block.add(mesh);
      if (!this.ink) {
        const line = new THREE.LineSegments(this.edgeGeo, this.edgeMaterials[type]);
        line.scale.setScalar(1.02);
        block.add(line);
      }
      block.position.set((x - cx) * 0.92, (y - cy) * 0.92, 0);
      g.add(block);
    });
    g.scale.setScalar(scale);
    g.position.y = offsetY;
    this.group.add(g);
  }

  render(types, cellsByType) {
    this.lastTypes = types;
    this.lastCells = cellsByType;
    const key = types.join(',');
    if (key === this.currentKey) return;
    this.currentKey = key;
    while (this.group.children.length) this.group.remove(this.group.children.pop());
    const count = types.length;
    const isMulti = count > 1;
    const scale = isMulti ? 0.78 : 1.0;
    const gap = isMulti ? 2.18 : 1.82;
    types.forEach((type, i) => {
      const offsetY = ((count - 1) / 2 - i) * gap;
      this.addPiece(type, offsetY, cellsByType[type], scale);
    });
    this.renderer.render(this.scene, this.camera);
  }

  /** 原地切换霓虹 / 墨水屏外观，不重建 WebGL 上下文。 */
  setInk(on) {
    this.ink = !!on;
    this.renderer.setPixelRatio(this.ink ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = this.ink ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
    this.currentKey = '';
    if (this.lastTypes) this.render(this.lastTypes, this.lastCells);
  }

  resize() {
    const w = this.canvas.clientWidth || 180;
    const h = this.canvas.clientHeight || 260;
    if (w === 0 || h === 0) return;
    const aspect = w / h;
    const halfH = this.rows === 3 ? 3.3 : 2.08;
    const halfW = halfH * aspect;
    this.camera.left = -halfW;
    this.camera.right = halfW;
    this.camera.top = halfH;
    this.camera.bottom = -halfH;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.currentKey = '';
  }

  renderStatic(types, cellsByType) {
    this.currentKey = '';
    this.render(types, cellsByType);
  }

  dispose() {
    try {
      this.renderer.dispose();
      this.renderer.forceContextLoss?.();
    } catch (_) { /* ignore */ }
  }
}
