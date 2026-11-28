# 霓虹立方 · NEON TETRIS 3D

一个纯手工打造的**彩色 3D 网页俄罗斯方块**：three.js + WebGL、真实 3D 方块、霓虹辉光、粒子爆裂、屏幕震动，以及完全由 WebAudio 实时合成的音效与 Synthwave 背景音乐。

![NEON TETRIS 3D 标题画面](shots/final-title.png)

![游戏画面](shots/final-game.png)

## 马上玩

**方式一：直接双击 `index.html`**  
所有代码已经打包进 `app.js`，字体与图标都在本地，**无需联网、无需安装**，离线也能玩。

**方式二：本地服务器**

```bash
npm run serve
# 打开 http://127.0.0.1:4173
```

> 推荐最新版 Chrome / Edge / Firefox，并开启硬件加速。游戏会根据实际帧率自动调整内部渲染分辨率，尽量保持顺滑。

## 操作

| 按键 | 功能 |
| --- | --- |
| `←` `→` / `A` `D` | 左右移动（支持 DAS 连续移动） |
| `↑` / `X` | 顺时针旋转（SRS 踢墙） |
| `Z` | 逆时针旋转 |
| `↓` / `S` | 软降 |
| `Space` | 瞬降 |
| `C` / `Shift` | 暂存（Hold） |
| `P` / `Esc` | 暂停 / 继续 |
| `M` | 静音 |
| `Enter` | 开始 / 再来一局 |

手机 / 平板：底部有触控按钮；也可以直接在画面上操作 —— 左右滑动移动、下滑瞬降、上滑暂存、点按旋转。

## 玩法细节

- 经典 **10 × 20** 场地，**SRS** 旋转与踢墙，锁延迟（Lock Delay）和 DAS。
- **7-Bag** 随机器：每 7 个方块为一轮，不会长时间不出某个方块。
- 单行 / 双行 / 三行 / **TETRIS**（四行）计分。
- **T-Spin**（含 Mini）、**Back-to-Back ×1.5**、**Combo**、**Perfect Clear**。
- 每消除 10 行升级，重力阶梯式加快：L1 ≈ 0.95 秒/格，L5 ≈ 0.58 秒，L10 ≈ 0.32 秒，之后收在 0.12 秒/格的下限。
- 新方块出场有约 0.15 秒入场缓冲，且任何一帧最多只落一格，掉帧也不会出现「瞬间连掉好几格」。
- 瞬降有冷却（桌面 0.16s / 电子书 0.45s），连点 DROP 不会一下砸好几块。
- Ghost 落点预览、3 个 Next 预览、Hold 暂存、硬降残影。
- 本地最高分保存在 `localStorage`。
- 音效与背景音乐全部实时合成，没有加载任何音频文件。

## 墨水屏模式（电纸书）

针对 **汉王 Clear7 Turbo**（7 英寸、E Ink Carta 1300、1680×1264 / 300PPI、Android 14）这类 Android 电纸书做了专门优化：

- **纸白 + 纯黑**：白井道、纯黑方块、白缝隙分格；不再用灰阶区分方块，对比度拉满。
- **正视图**：墨水屏用小视角近似正交投影，方块横平竖直、边缘锐利，没有透视倾斜和上半面灰阶。
- **落点提示只画轮廓**，不会和已经落好的方块混淆。
- **纯 Canvas2D**：墨水屏完全不用 WebGL，按设备像素画矩形，边缘干净、零光晕；静止时不重绘一帧。
- **关光晕、关阴影、关抖动、关粒子**：去掉 EffectComposer/UnrealBloom，像素比锁定 1。
- **UI 放大 + 虚拟按键常驻**：◀ ▼ ▶ / HOLD ⟳ 暂停 DROP，最小 58px，触屏一点就中。
- **棋盘自动缩进安全区**：不会被顶部状态栏和底部按键挡住出块区。

打开方式（任选其一）：

- 右上角点 **「墨」** 按钮手动切换，选择会记在 `localStorage`
- 网址加参数：`?ink=1` 强制墨水屏 / `?ink=0` 强制霓虹
- UA 命中汉王、BOOX、Kindle、iReader 等电纸书机型时自动开启

## PWA（可安装到桌面）

已内置 manifest.webmanifest + sw.js：

- Android Chrome / 电纸书浏览器里「添加到主屏幕」，就有独立图标和全屏无地址栏的体验
- Service worker 联网优先、断网回退缓存，没网也能继续玩
- 图标是纯黑白 T 字块，和墨水屏主题一致
- 顶栏内置两个兜底按钮：**⤓ 安装到桌面**（浏览器允许安装时出现）、**⛶ 全屏**（任何支持 Fullscreen API 的浏览器都能用，电纸书上浏览器菜单藏了安装项时用这个）

## 部署

静态文件发布到 Cloudflare Pages：

```bash
npm run deploy           # 构建 + 发布到生产
npm run deploy:preview   # 发预览环境
```

线上地址：<https://e.1000rocks.com/>（Pages 项目 `neon-tetris`）

## 技术栈

- **three.js r187**：PBR 方块、环境反射、阴影、UnrealBloom 后处理、自适应画质。
- **纯 WebAudio**：移动 / 旋转 / 锁定 / 消行 / 升级音效 + 生成式 Synthwave 循环。
- **零运行时依赖**：esbuild 打包成经典 IIFE 脚本，直接 `file://` 打开也能运行。
- **纯游戏逻辑**：`src/tetris.js` 不依赖 DOM 与 three.js，可直接在 Node 中测试。

## 目录

```
index.html              页面与 UI
styles.css              霓虹视觉样式
src/tetris.js           游戏规则（SRS、T-Spin、计分、7-Bag）
src/stage.js            three.js 场景、方块、特效、预览渲染（霓虹模式）
src/flat.js             纯 Canvas2D 渲染器（墨水屏模式）
sw.js                   service worker（PWA 离线缓存）
manifest.webmanifest    PWA 清单
src/audio.js            WebAudio 合成器与背景音乐
src/main.js             游戏循环、输入、UI 粘合
app.js                  构建产物（index.html 直接引用）
assets/                 字体、图标、第三方许可证
build.mjs               esbuild 构建脚本
server.mjs              静态服务器
test/logic.test.mjs     规则单元测试
test/pacing.test.mjs    下落节奏 / 入场缓冲 / 单帧不越格
test/scenecheck.mjs     消行重排、虚影贴合、背景遮挡（需 WebGL）
test/inkcheck.mjs       墨水屏模式：汉王 1680×1264 与 1264×1680 双视口
test/pwacheck.mjs       PWA：manifest / service worker / 断网可打开
test/smoke.mjs          浏览器冒烟测试（Playwright）
test/layout.test.mjs    响应式布局 / file:// / 触控测试
test/capture.mjs        生成项目截图
scripts/deploy.mjs      打包 dist/ 并发布到 Cloudflare Pages
shots/                  最终截图
```

## 开发

```bash
npm install
npm run build              # 压缩构建 app.js
npm run build:dev          # 不压缩构建 app.js
npm run serve              # http://127.0.0.1:4173
npm test                   # 规则 + 节奏 + 浏览器冒烟测试
npm run test:layout        # 多分辨率布局、触控与 file:// 测试
npm run test:scene         # 消行/虚影/背景渲染回归
npm run test:ink           # 墨水屏模式回归
npm run test:pwa           # PWA 与离线缓存回归
npm run push:api          # github.com 直连不通时，用 API 提交
```

想调画面？主要参数集中在 `src/stage.js`：相机 `cameraBase`、色板 `HEX`、辉光 `UnrealBloomPass`、画质档位 `qualityPresets`；墨水屏配色在 `INK_PALETTE`。手感参数在 `src/tetris.js` 顶部（`BASE_DROP_INTERVAL` / `DROP_CURVE` / `SPAWN_DELAY` / `LOCK_DELAY`）。

## 许可

本项目代码与自制素材可自由使用与修改。第三方库 / 字体许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
