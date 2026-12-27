// 三维世界：渲染器、镜头、森林与各种环境元素，以及与声音引擎的同步。

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { makeShared } from './glsl.js';
import { createMaterials, createBirdMaterial, createRingMaterial } from './materials.js';
import { leafTexture, clusterTexture, TEXTURE_SIZES } from './textures.js';
import { leafGeometryData } from './leafgeo.js';
import {
  groundShadowTexture,
  GROUND_SHADOW_SIZE,
  GROUND_SHADOW_RADIUS,
  SHADOW_MAP_SIZE,
  SHADOW_RADIUS,
  SHADOW_CENTER,
  WHITE_RGBA,
  makeShadowCamera,
  makeShadowMatrix,
  createShadowTarget,
} from './shadows.js';
import { buildForest, SPECIES } from './forest.js';
import { groundY, creekX, WATER_LEVEL } from './terrain.js';
import { mulberry32 } from '../audio/buffers.js';
import { clamp, lerp } from '../util/math.js';

export const QUALITY = {
  low: { pixelRatio: 1, leaf: 0.45, grass: 0.4, rain: 0.5, bloom: false, shadows: false },
  medium: { pixelRatio: 1.5, leaf: 0.75, grass: 0.7, rain: 0.8, bloom: true, shadows: false },
  high: { pixelRatio: 2, leaf: 1, grass: 1, rain: 1, bloom: true, shadows: true },
};

const TAU = Math.PI * 2;
const BURST = 44;
const MAX_FALL = 180;
const RAIN_MAX = 3600;
const _v = new THREE.Vector3();
const _ndc = new THREE.Vector2();
const _clearCol = new THREE.Color();

function quad() {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

function instAttr(g, name, arr, size) {
  const a = new THREE.InstancedBufferAttribute(arr, size);
  g.setAttribute(name, a);
  return a;
}

function leafGeometry() {
  const d = leafGeometryData();
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(d.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(d.normal, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(d.uv, 2));
  g.setIndex(new THREE.BufferAttribute(d.index, 1));
  return g;
}

function attachLeafInstances(g, src) {
  instAttr(g, 'aCenter', src.center, 3);
  instAttr(g, 'aNormal', src.normal, 3);
  instAttr(g, 'aAxis', src.axis, 3);
  instAttr(g, 'aParams', src.params, 4);
  instAttr(g, 'aColor', src.color, 3);
  instAttr(g, 'aTree', src.tree, 4);
  g.instanceCount = src.count;
}

export class World {
  constructor(canvas, { quality = 'high', reducedMotion = false, autoQuality = true } = {}) {
    this.canvas = canvas;
    this.reducedMotion = reducedMotion;
    this.autoQuality = autoQuality;
    this.level = QUALITY[quality] ? quality : 'high';
    this.tier = this.level;
    this.q = { ...QUALITY[this.level] };
    this.baseWet = 0;
    this.groundShadowTex = null;
    this.shadowRT = null;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer = renderer;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.08, 700);
    this.camera.rotation.order = 'YXZ';
    this.eyeY = groundY(0, 0) + 1.66;

    this.shared = makeShared();
    this.mats = createMaterials(this.shared);

    this.time = 0;
    this.gust = 0.3;
    this.wind = 0.5;
    this.rainAmt = 0;
    this.fade = 1;
    this.fadeTarget = 0;
    this.fadeRate = 1 / 2.6;
    this.pending = null;
    this.sceneCfg = null;
    this.forest = null;
    this.trees = [];
    this.yaw = 0;
    this.pitch = 0.03;
    this.yawT = 0;
    this.pitchT = 0.03;
    this.parX = 0;
    this.parY = 0;
    this.parTX = 0;
    this.parTY = 0;
    this.lastDrag = -100;
    this.flashAt = -100;
    this.fps = 60;
    this._ft = 0;
    this._fn = 0;
    this._degrades = 0;
    this.onTap = null;
    this.raycaster = new THREE.Raycaster();

    this._buildStatic();
    this._bindInput();
    this.resize();
  }

  // ---------- 构建 ----------

  _buildStatic() {
    const s = this.scene;
    const M = this.mats;
    const rng = mulberry32(4242);

    this.sky = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 3), M.sky);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    s.add(this.sky);

    const gg = new THREE.PlaneGeometry(240, 240, 200, 200);
    gg.rotateX(-Math.PI / 2);
    const pos = gg.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setY(i, groundY(pos.getX(i), pos.getZ(i)));
    gg.computeVertexNormals();
    this.ground = new THREE.Mesh(gg, M.ground);
    this.ground.frustumCulled = false;
    s.add(this.ground);

    const wv = [];
    const wuv = [];
    const wi = [];
    const wn = 90;
    for (let i = 0; i <= wn; i++) {
      const z = lerp(10, -80, i / wn);
      const cx = creekX(z);
      wv.push(cx - 2.8, WATER_LEVEL, z, cx + 2.8, WATER_LEVEL, z);
      wuv.push(0, i / wn, 1, i / wn);
      if (i < wn) {
        const a = i * 2;
        wi.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wv, 3));
    wg.setAttribute('uv', new THREE.Float32BufferAttribute(wuv, 2));
    wg.setIndex(wi);
    this.water = new THREE.Mesh(wg, M.water);
    this.water.frustumCulled = false;
    s.add(this.water);

    // 草
    const GN = 28000;
    const blade = new THREE.InstancedBufferGeometry();
    blade.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, -0.4, 0.35, 0, 0.4, 0.35, 0, -0.22, 0.7, 0, 0.22, 0.7, 0, 0, 1, 0], 3));
    blade.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 4, 5, 6]);
    const gp = new Float32Array(GN * 3);
    const gpr = new Float32Array(GN * 3);
    const gc = new Float32Array(GN * 3);
    let gi = 0;
    for (let i = 0; i < GN * 3 && gi < GN; i++) {
      const r = 23 * Math.pow(rng(), 0.62);
      const a = rng() * TAU;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const cd = Math.abs(x - creekX(z));
      if (cd < 2.5) continue;
      if (cd < 3.4 && rng() < 0.6) continue;
      gp[gi * 3] = x;
      gp[gi * 3 + 1] = groundY(x, z) - 0.02;
      gp[gi * 3 + 2] = z;
      gpr[gi * 3] = 0.6 + rng() * 0.8;
      gpr[gi * 3 + 1] = rng() * TAU;
      gpr[gi * 3 + 2] = rng() * TAU;
      gc[gi * 3] = rng();
      gc[gi * 3 + 1] = rng();
      gc[gi * 3 + 2] = rng();
      gi++;
    }
    instAttr(blade, 'aPos', gp, 3);
    instAttr(blade, 'aParams', gpr, 3);
    instAttr(blade, 'aColor', gc, 3);
    this.grassCount = gi;
    this.grass = new THREE.Mesh(blade, M.grass);
    this.grass.frustumCulled = false;
    s.add(this.grass);

    // 光柱
    const SN = 14;
    const sg = quad();
    this.shaftCenter = new Float32Array(SN * 3);
    this.shaftParams = new Float32Array(SN * 3);
    for (let i = 0; i < SN; i++) {
      this.shaftCenter[i * 3 + 1] = 4.5 + rng() * 3;
      this.shaftParams[i * 3] = 1.2 + rng() * 2.6;
      this.shaftParams[i * 3 + 1] = 16 + rng() * 8;
      this.shaftParams[i * 3 + 2] = rng();
    }
    instAttr(sg, 'aCenter', this.shaftCenter, 3);
    instAttr(sg, 'aParams', this.shaftParams, 3);
    sg.instanceCount = SN;
    this.shafts = new THREE.Mesh(sg, M.shaft);
    this.shafts.frustumCulled = false;
    this.shafts.renderOrder = 1;
    s.add(this.shafts);

    // 薄雾
    const MN = 9;
    const mg = quad();
    const mc = new Float32Array(MN * 3);
    const mpr = new Float32Array(MN * 3);
    for (let i = 0; i < MN; i++) {
      const a = (i / MN) * TAU + rng() * 0.5;
      const d = 11 + rng() * 26;
      mc[i * 3] = Math.cos(a) * d;
      mc[i * 3 + 1] = 2.6 + rng() * 1.4;
      mc[i * 3 + 2] = Math.sin(a) * d;
      mpr[i * 3] = 30 + rng() * 16;
      mpr[i * 3 + 1] = 7 + rng() * 4;
      mpr[i * 3 + 2] = rng();
    }
    instAttr(mg, 'aCenter', mc, 3);
    instAttr(mg, 'aParams', mpr, 3);
    mg.instanceCount = MN;
    this.mist = new THREE.Mesh(mg, M.mist);
    this.mist.frustumCulled = false;
    this.mist.renderOrder = 2;
    s.add(this.mist);

    // 光尘
    const PN = 420;
    const pp = new Float32Array(PN * 3);
    const ps = new Float32Array(PN * 4);
    for (let i = 0; i < PN; i++) {
      pp[i * 3] = (rng() * 2 - 1) * 9;
      pp[i * 3 + 1] = 0.3 + rng() * 5.5;
      pp[i * 3 + 2] = (rng() * 2 - 1) * 9;
      for (let j = 0; j < 4; j++) ps[i * 4 + j] = rng();
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pp, 3));
    pg.setAttribute('aSeed', new THREE.BufferAttribute(ps, 4));
    this.motes = new THREE.Points(pg, M.motes);
    this.motes.frustumCulled = false;
    this.motes.renderOrder = 3;
    s.add(this.motes);

    // 萤火
    const FN = 130;
    const fp = new Float32Array(FN * 3);
    const fs = new Float32Array(FN * 4);
    for (let i = 0; i < FN; i++) {
      const r = 3 + 21 * Math.sqrt(rng());
      const a = rng() * TAU;
      fp[i * 3] = Math.cos(a) * r;
      fp[i * 3 + 1] = 0.4 + rng() * 3.2;
      fp[i * 3 + 2] = Math.sin(a) * r;
      fs[i * 4] = rng();
      fs[i * 4 + 1] = rng();
      fs[i * 4 + 2] = rng();
      fs[i * 4 + 3] = rng();
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.BufferAttribute(fp, 3));
    fg.setAttribute('aSeed', new THREE.BufferAttribute(fs, 4));
    this.fireflies = new THREE.Points(fg, M.fireflies);
    this.fireflies.frustumCulled = false;
    this.fireflies.renderOrder = 3;
    s.add(this.fireflies);

    // 雨丝
    const rg = quad();
    const rs = new Float32Array(RAIN_MAX * 4);
    for (let i = 0; i < rs.length; i++) rs[i] = rng();
    instAttr(rg, 'aSeed', rs, 4);
    rg.instanceCount = 0;
    this.rain = new THREE.Mesh(rg, M.rain);
    this.rain.frustumCulled = false;
    this.rain.renderOrder = 4;
    s.add(this.rain);

    // 落叶（复用弯曲叶片几何）
    const fl = leafGeometry();
    const fseed = new Float32Array((MAX_FALL + BURST) * 4);
    for (let i = 0; i < fseed.length; i++) fseed[i] = rng();
    this.fallBurst = new Float32Array((MAX_FALL + BURST) * 4);
    this.fallBurst.fill(-1, 0, MAX_FALL * 4);
    this.fallBurst.fill(1e9, MAX_FALL * 4);
    this.fallColor = new Float32Array((MAX_FALL + BURST) * 3);
    instAttr(fl, 'aSeed', fseed, 4);
    this.fallBurstAttr = instAttr(fl, 'aBurst', this.fallBurst, 4);
    this.fallColorAttr = instAttr(fl, 'aColor', this.fallColor, 3);
    fl.instanceCount = MAX_FALL + BURST;
    this.falling = new THREE.Mesh(fl, M.falling);
    this.falling.frustumCulled = false;
    s.add(this.falling);

    // 飞鸟
    const bg = new THREE.BufferGeometry();
    bg.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [0, 0, 0.5, 0, 0, -0.5, -0.08, 0, 0.05, 0.08, 0, 0.05, -0.06, 0, 0.2, -0.06, 0, -0.18, -0.6, 0, -0.02, 0.06, 0, 0.2, 0.06, 0, -0.18, 0.6, 0, -0.02],
        3,
      ),
    );
    bg.setAttribute('aWing', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 1, 0, 0, 1], 1));
    bg.setIndex([0, 2, 1, 0, 1, 3, 4, 5, 6, 7, 9, 8]);
    this.birds = [];
    for (let i = 0; i < 5; i++) {
      const mesh = new THREE.Mesh(bg, createBirdMaterial(this.shared));
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = 5;
      s.add(mesh);
      this.birds.push({ mesh, active: false, t0: 0, dur: 1, end: 0, from: null, to: null, vel: new THREE.Vector3() });
    }

    // 颂钵光环
    const plane = new THREE.PlaneGeometry(1, 1);
    this.rings = [];
    for (let i = 0; i < 4; i++) {
      const mesh = new THREE.Mesh(plane, createRingMaterial());
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = 6;
      s.add(mesh);
      this.rings.push({ mesh, active: false, t0: 0, scale: 3 });
    }
  }

  _buildForest(sc) {
    if (this.forest) {
      for (const m of [this.forest.trunks, this.forest.leaves, this.forest.clusters, this.forest.litter]) {
        if (!m) continue;
        this.scene.remove(m);
        m.geometry.dispose();
      }
      this.forest = null;
    }
    const vis = sc.visual;
    const t0 = performance.now();
    const data = buildForest(vis.species, this.q.leaf, vis.water, this.tier);
    const buildMs = performance.now() - t0;
    this.trees = data.trees;

    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(data.trunks.position, 3));
    tg.setAttribute('normal', new THREE.BufferAttribute(data.trunks.normal, 3));
    tg.setAttribute('uv', new THREE.BufferAttribute(data.trunks.uv, 2));
    tg.setAttribute('aTree', new THREE.BufferAttribute(data.trunks.tree, 4));
    tg.setAttribute('aBark', new THREE.BufferAttribute(data.trunks.bark, 2));
    tg.setAttribute('aFlow', new THREE.BufferAttribute(data.trunks.flow, 2));
    tg.setIndex(new THREE.BufferAttribute(data.trunks.index, 1));
    const trunks = new THREE.Mesh(tg, this.mats.trunk);
    trunks.frustumCulled = false;

    const lg = leafGeometry();
    attachLeafInstances(lg, data.leaves);
    const leaves = new THREE.Mesh(lg, this.mats.leaf);
    leaves.frustumCulled = false;
    leaves.visible = data.leaves.count > 0;

    const cg = quad();
    attachLeafInstances(cg, data.clusters);
    instAttr(cg, 'aKind', data.clusters.kind, 1);
    const clusters = new THREE.Mesh(cg, this.mats.cluster);
    clusters.frustumCulled = false;
    clusters.visible = data.clusters.count > 0;

    const litG = leafGeometry();
    attachLeafInstances(litG, data.litter);
    const litter = new THREE.Mesh(litG, this.mats.leaf);
    litter.frustumCulled = false;
    litter.visible = data.litter.count > 0;

    this.scene.add(trunks, leaves, clusters, litter);
    this.forest = {
      trunks,
      leaves,
      clusters,
      litter,
      counts: {
        trunks: data.trunks.count,
        leaves: data.leaves.count,
        clusters: data.clusters.count,
        litter: data.litter.count,
      },
      buildMs,
    };
    this._buildSunShadow();
    return data;
  }

  // 每场景只渲染一次的静态太阳阴影图；降级/中低画质/RT 异常时安全回退烘焙地面树影，绝不向外抛异常
  _buildSunShadow() {
    const sh = this.shared;
    sh.uShadowMap.value = WHITE_RGBA;
    if (this.shadowRT) {
      this.shadowRT.dispose();
      this.shadowRT = null;
    }
    if (this.tier !== 'high' || !this.q.shadows) return;

    const r = this.renderer;
    const prevTarget = r.getRenderTarget();
    const prevClear = r.getClearColor(_clearCol).clone();
    const prevAlpha = r.getClearAlpha();
    const prevAuto = r.autoClear;
    let rt = null;
    const ss = new THREE.Scene();
    let ok = false;
    try {
      rt = createShadowTarget(SHADOW_MAP_SIZE);
      const cam = makeShadowCamera(sh.uSunDir.value, SHADOW_CENTER, SHADOW_RADIUS);
      const M = this.mats;
      const f = this.forest;
      const casters = [
        [f.trunks, M.shadowSolid],
        [f.leaves, M.shadowLeaf],
        [f.clusters, M.shadowCluster],
      ];
      for (const [mesh, mat] of casters) {
        if (!mesh.visible) continue;
        if (mesh.geometry.isInstancedBufferGeometry && mesh.geometry.instanceCount === 0) continue;
        const m = new THREE.Mesh(mesh.geometry, mat);
        m.frustumCulled = false;
        ss.add(m);
      }

      r.autoClear = false;
      r.setRenderTarget(rt);
      const gl = r.getContext();
      const fboOk = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      if (fboOk) {
        r.setClearColor(0xffffff, 1);
        r.clear(true, true, false);
        r.render(ss, cam);
        ok = true;
      }
    } catch {
      ok = false;
    } finally {
      try {
        r.setRenderTarget(prevTarget);
        r.setClearColor(prevClear, prevAlpha);
        r.autoClear = prevAuto;
      } catch {
        /* 渲染器已处于异常状态时忽略恢复失败 */
      }
      ss.clear();
    }

    if (!ok || !rt) {
      if (rt) rt.dispose();
      this.shadowRT = null;
      sh.uShadowMap.value = WHITE_RGBA;
      return;
    }

    sh.uShadowMap.value = rt.texture;
    sh.uShadowMatrix.value.copy(makeShadowMatrix(sh.uSunDir.value, SHADOW_CENTER, SHADOW_RADIUS));
    sh.uShadowTexel.value = 1 / SHADOW_MAP_SIZE;
    this.shadowRT = rt;
  }

  _applyShadowState() {
    const sh = this.shared;
    const real = this.tier === 'high' && this.q.shadows && !!this.shadowRT;
    sh.uShadowOn.value = real ? 1 : 0;
    sh.uGroundShadowAmt.value = real ? 0 : 1;
    sh.uDappleAmt.value = real ? 0.35 : 1;
    sh.uShadowAmount.value = real ? 0.85 : 0.72;
  }

  _layoutShafts(sunDir) {
    const az = Math.atan2(sunDir.z, sunDir.x);
    const rng = mulberry32(977);
    const n = this.shaftCenter.length / 3;
    for (let i = 0; i < n; i++) {
      const a = az + (rng() - 0.5) * 2.0;
      const d = 6 + rng() * 22;
      this.shaftCenter[i * 3] = Math.cos(a) * d;
      this.shaftCenter[i * 3 + 2] = Math.sin(a) * d;
    }
    this.shafts.geometry.attributes.aCenter.needsUpdate = true;
  }

  // ---------- 场景 ----------

  /** 切换森林。instant=false 时先淡入薄雾，换好场景再散开。 */
  setScene(sc, { instant = false } = {}) {
    if (instant || !this.sceneCfg) {
      this.pending = null;
      this._applyScene(sc);
      this.shared.uFadeColor.value.set(sc.visual.fog.color);
      this.fade = 1;
      this.fadeTarget = 0;
      this.fadeRate = 1 / 2.6;
      return;
    }
    if (this.pending && this.pending.id === sc.id) return;
    if (this.sceneCfg.id === sc.id && !this.pending) return;
    this.pending = sc;
    this.fadeFrom = this.shared.uFadeColor.value.clone();
    this.fadeTo = new THREE.Color(sc.visual.fog.color);
    this.fadeTarget = 1;
    this.fadeRate = 1 / 1.5;
  }

  /** 定时结束：缓缓沉入薄雾。 */
  fadeOut(seconds) {
    this.pending = null;
    this.fadeTarget = 1;
    this.fadeRate = 1 / seconds;
  }

  fadeIn(seconds) {
    this.fadeTarget = 0;
    this.fadeRate = 1 / seconds;
  }

  _applyScene(sc) {
    const vis = sc.visual;
    const S = SPECIES[vis.species];
    const sh = this.shared;
    const M = this.mats;
    this.sceneCfg = sc;

    sh.uSunDir.value.set(vis.sunDir[0], vis.sunDir[1], vis.sunDir[2]).normalize();
    sh.uSunColor.value.set(vis.light.sun).multiplyScalar(vis.light.sunI);
    sh.uSkyColor.value.set(vis.light.sky);
    sh.uGroundColor.value.set(vis.light.ground);
    sh.uAmbient.value = vis.light.ambI;
    sh.uFogColor.value.set(vis.fog.color);
    sh.uFogSun.value.set(vis.fog.sun);
    sh.uFogDensity.value = vis.fog.density;
    sh.uFogFalloff.value = vis.fog.falloff;
    sh.uCanopy.value = vis.canopy;
    sh.uFlex.value = S.flex;
    sh.uZenith.value.set(vis.sky.zenith);
    sh.uHorizon.value.set(vis.sky.horizon);
    this.fogDensity = vis.fog.density;

    M.sky.uniforms.uSunDisc.value.set(vis.sky.sun);
    M.sky.uniforms.uSunGlow.value = vis.sky.glow;
    M.sky.uniforms.uStars.value = vis.sky.stars;
    M.sky.uniforms.uCloud.value = vis.sky.cloud;

    const g = M.ground.uniforms;
    g.uMoss.value.set(vis.ground.moss);
    g.uSoil.value.set(vis.ground.soil);
    g.uPath.value.set(vis.ground.path);
    g.uWet.value = vis.ground.wet;
    this.baseWet = vis.ground.wet;
    g.uLitter.value = vis.ground.litter;
    g.uLitterCol.value.setHSL((S.litterHue[0] + S.litterHue[1]) / 2 / 360, 0.55, 0.36, THREE.SRGBColorSpace);

    this.water.visible = vis.water;
    M.water.uniforms.uWaterDeep.value.set(vis.ground.path).multiplyScalar(0.32);

    const t = M.trunk.uniforms;
    t.uBarkType.value = S.barkType;
    t.uBarkA.value.set(S.bark[0]);
    t.uBarkB.value.set(S.bark[1]);
    t.uBarkC.value.set(S.bark[2]);

    const size = TEXTURE_SIZES[this.tier];
    const tex = leafTexture(vis.species, size);
    const ctex = clusterTexture(vis.species, size);
    M.leaf.uniforms.uLeaf.value = tex;
    M.leaf.uniforms.uAspect.value = S.leaf.aspect;
    M.leaf.uniforms.uTexSize.value = size;
    M.cluster.uniforms.uLeaf.value = ctex;
    M.cluster.uniforms.uTexSize.value = size;
    M.shadowLeaf.uniforms.uLeaf.value = tex;
    M.shadowLeaf.uniforms.uAspect.value = S.leaf.aspect;
    M.shadowCluster.uniforms.uLeaf.value = ctex;
    M.shadowLeaf.uniforms.uTexSize.value = size;
    M.shadowCluster.uniforms.uTexSize.value = size;
    const f = M.falling.uniforms;
    f.uLeaf.value = tex;
    f.uAspect.value = S.leaf.aspect;
    f.uTexSize.value = size;
    f.uFallSpeed.value = vis.fall.speed;
    f.uFallSize.value = ((S.leaf.w[0] + S.leaf.w[1]) / 2) * (S.leaf.aspect > 2 ? 1.6 : 1.2);

    M.grass.uniforms.uGrassA.value.set(vis.grass.a);
    M.grass.uniforms.uGrassB.value.set(vis.grass.b);
    M.grass.uniforms.uGrassH.value = vis.grass.height;
    this.grass.geometry.instanceCount = Math.floor(this.grassCount * vis.grass.density * this.q.grass);

    this._layoutShafts(sh.uSunDir.value);
    M.shaft.uniforms.uShafts.value = vis.shafts;
    M.mist.uniforms.uMist.value = vis.mist;
    M.motes.uniforms.uAmount.value = vis.motes * 0.45;
    this.motes.visible = vis.motes > 0;
    this.fireflies.visible = vis.fireflies > 0;

    // 落叶的颜色与数量：所有实例（含点击树木时落下的那一批）都用当前场景的颜色
    const n = Math.min(MAX_FALL, vis.fall.count);
    const c = new THREE.Color();
    for (let i = 0; i < MAX_FALL + BURST; i++) {
      c.set(vis.fall.colors[i % vis.fall.colors.length]);
      this.fallColor[i * 3] = c.r;
      this.fallColor[i * 3 + 1] = c.g;
      this.fallColor[i * 3 + 2] = c.b;
    }
    this.fallColorAttr.needsUpdate = true;
    this.fallBurst.fill(-1, 0, MAX_FALL * 4);
    this.fallBurst.fill(1e9, MAX_FALL * 4);
    this.fallBurstAttr.needsUpdate = true;
    M.falling.uniforms.uFallCount.value = n;
    this.falling.geometry.instanceCount = MAX_FALL + BURST;

    this.renderer.toneMappingExposure = vis.exposure;
    if (this.bloom) this.bloom.strength = vis.bloom;
    for (const r of this.rings) r.mesh.material.uniforms.uColor.value.set(vis.orb);

    const data = this._buildForest(sc);
    if (this.groundShadowTex) this.groundShadowTex.dispose();
    this.groundShadowTex = groundShadowTexture(data.trees, sh.uSunDir.value, { size: GROUND_SHADOW_SIZE, radius: GROUND_SHADOW_RADIUS });
    sh.uGroundShadow.value = this.groundShadowTex;
    sh.uGroundShadowSize.value = GROUND_SHADOW_RADIUS * 2;
    this._applyShadowState();
  }

  // ---------- 来自声音引擎的事件 ----------

  onBird(e, audioNow) {
    if (e.species === 'owl') return;
    const b = this.birds.find((x) => !x.active) || this.birds[0];
    const dur = Math.max(e.dur, 0.8);
    b.active = true;
    b.t0 = this.time + Math.max(0, e.t - audioNow);
    b.dur = dur;
    b.end = b.t0 + dur + 3.5;
    b.from = e.from;
    b.to = e.to;
    b.vel.set((e.to.x - e.from.x) / dur, (e.to.y - e.from.y) / dur, (e.to.z - e.from.z) / dur);
    b.mesh.scale.setScalar(e.species === 'cuckoo' ? 1.25 : e.species === 'tit' ? 0.8 : 0.9);
    b.mesh.material.uniforms.uFlap.value = e.species === 'cuckoo' ? 7 : 11 + Math.random() * 3;
    b.mesh.material.uniforms.uPhase.value = Math.random() * TAU;
  }

  /** 蟋蟀一叫，对应的那群萤火虫就闪一下。 */
  onCricket(e, audioNow) {
    this.mats.fireflies.uniforms.uPulse.value[e.index] = this.time + Math.max(0, e.t - audioNow);
  }

  onTrill(e, audioNow) {
    this.mats.fireflies.uniforms.uPulse.value[3 + e.index] = this.time + Math.max(0, e.t - audioNow);
  }

  onBowl(e, audioNow) {
    const r = this.rings.find((x) => !x.active) || this.rings[0];
    r.active = true;
    r.t0 = this.time + Math.max(0, e.t - audioNow);
    r.scale = 1.6 + Math.hypot(e.pos.x, e.pos.z) * 0.16;
    r.mesh.material.uniforms.uCenter.value.set(e.pos.x, e.pos.y, e.pos.z);
  }

  onThunder(e, audioNow) {
    this.flashAt = this.time + Math.max(0, e.t - audioNow) + 0.25;
  }

  /** 轻点树木：树冠处落下一阵叶子。 */
  leafBurst(tree) {
    const c = tree.crown;
    if (!c) return;
    for (let i = 0; i < BURST; i++) {
      const k = (MAX_FALL + i) * 4;
      this.fallBurst[k] = c.x + (Math.random() - 0.5) * c.r * 1.2;
      this.fallBurst[k + 1] = c.y + (Math.random() - 0.5) * c.r * 0.9;
      this.fallBurst[k + 2] = c.z + (Math.random() - 0.5) * c.r * 1.2;
      this.fallBurst[k + 3] = this.time + Math.random() * 0.6;
    }
    this.fallBurstAttr.needsUpdate = true;
  }

  /** 找出点击处最近的树（射线穿过树冠）。 */
  pickTree(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    _ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(_ndc, this.camera);
    const o = this.raycaster.ray.origin;
    const d = this.raycaster.ray.direction;
    let best = null;
    let bestT = Infinity;
    for (const t of this.trees) {
      const c = t.crown;
      if (!c) continue;
      _v.set(c.x - o.x, c.y - o.y, c.z - o.z);
      const along = _v.dot(d);
      if (along < 2 || along > 70) continue;
      const dist2 = _v.lengthSq() - along * along;
      const rad = c.r * 1.25 + along * 0.03;
      if (dist2 < rad * rad && along < bestT) {
        best = t;
        bestT = along;
      }
    }
    return best;
  }

  // ---------- 输入 ----------

  _bindInput() {
    const el = this.canvas;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let moved = 0;
    el.addEventListener('pointerdown', (e) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      moved = 0;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* 合成事件没有可捕获的指针 */
      }
    });
    el.addEventListener('pointermove', (e) => {
      this.parTX = (e.clientX / window.innerWidth) * 2 - 1;
      this.parTY = (e.clientY / window.innerHeight) * 2 - 1;
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      moved += Math.abs(dx) + Math.abs(dy);
      this.yawT -= dx * 0.0032;
      this.pitchT = clamp(this.pitchT - dy * 0.0026, -0.6, 0.75);
      this.lastDrag = this.time;
    });
    const up = (e) => {
      if (dragging && e.type === 'pointerup' && moved < 7 && this.onTap) this.onTap(e.clientX, e.clientY);
      dragging = false;
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', () => {
      this.parTX = 0;
      this.parTY = 0;
    });
  }

  // ---------- 每帧 ----------

  update(dt, eng) {
    const sh = this.shared;
    const M = this.mats;
    const v = eng ? eng.vis : null;
    // 声音启动后，画面时间直接取声音时钟：暂停时一起停，帧率再低音画也不会错位
    this.time = eng && eng.started ? eng.now : this.time + dt;
    const t = this.time;
    sh.uTime.value = t;

    // 风：声音引擎的阵风值 → 着色器
    this.gust += ((v ? v.gust : 0.3) - this.gust) * (1 - Math.exp(-dt * 3.5));
    this.wind += ((v ? v.wind : 0.5) - this.wind) * (1 - Math.exp(-dt * 2));
    sh.uGust.value = this.gust;
    sh.uWind.value = this.wind;

    const rain = v ? v.rain : 0;
    const insects = v ? v.insects : 0;
    const leaves = v ? v.leaves : 0.5;
    this.rainAmt += (rain - this.rainAmt) * (1 - Math.exp(-dt * 1.5));
    M.rain.uniforms.uRain.value = Math.min(1, this.rainAmt * 1.3);
    M.ground.uniforms.uRain.value = this.rainAmt;
    M.water.uniforms.uRain.value = this.rainAmt;
    const wet = Math.min(1, this.baseWet + this.rainAmt * 0.45);
    M.leaf.uniforms.uWet.value = wet;
    M.cluster.uniforms.uWet.value = wet;
    M.falling.uniforms.uWet.value = wet;
    M.trunk.uniforms.uWet.value = wet;
    this.rain.geometry.instanceCount = Math.floor(RAIN_MAX * this.q.rain * Math.min(1, this.rainAmt * 1.4));
    M.fireflies.uniforms.uAmount.value = Math.min(1, insects * 1.4) * (this.sceneCfg ? this.sceneCfg.visual.fireflies : 0);
    M.falling.uniforms.uFallActive.value = clamp(0.3 + 0.7 * leaves, 0, 1) * (0.55 + 0.45 * this.gust);

    // 远雷的闪光
    const fl = t - this.flashAt;
    sh.uFlash.value = fl > 0 && fl < 4 ? Math.exp(-fl * 6) * 0.5 + Math.exp(-Math.max(0, fl - 0.35) * 3) * 0.35 * (fl > 0.35 ? 1 : 0) : 0;

    // 镜头：缓慢环顾 + 拖动 + 鼠标视差
    if (t - this.lastDrag > 8 && !this.reducedMotion) this.yawT += dt * 0.011;
    const k = 1 - Math.exp(-dt * 5);
    this.yaw += (this.yawT - this.yaw) * k;
    this.pitch += (this.pitchT - this.pitch) * k;
    const kp = 1 - Math.exp(-dt * 2);
    this.parX += (this.parTX - this.parX) * kp;
    this.parY += (this.parTY - this.parY) * kp;
    const sway = this.reducedMotion ? 0 : Math.sin(t * 0.045) * 0.09 + Math.sin(t * 0.021 + 1.3) * 0.05;
    const bob = this.reducedMotion ? 0 : Math.sin(t * 0.5) * 0.012;
    this.camera.position.set(Math.sin(t * 0.13) * 0.05, this.eyeY + bob, Math.cos(t * 0.11) * 0.05);
    this.camera.rotation.set(this.pitch + (this.reducedMotion ? 0 : Math.sin(t * 0.06) * 0.02) - this.parY * 0.03, this.yaw + sway - this.parX * 0.06, 0);

    this.camera.updateMatrixWorld();

    // 飞鸟
    for (const b of this.birds) {
      if (!b.active) continue;
      const bt = t - b.t0;
      if (bt < 0) {
        b.mesh.visible = false;
        continue;
      }
      const s = Math.min(1, bt / b.dur);
      const extra = Math.max(0, bt - b.dur);
      b.mesh.position.set(lerp(b.from.x, b.to.x, s) + b.vel.x * extra, lerp(b.from.y, b.to.y, s) + b.vel.y * extra + Math.sin(Math.min(1, bt / (b.dur + 3.5)) * Math.PI) * 0.8, lerp(b.from.z, b.to.z, s) + b.vel.z * extra);
      _v.copy(b.mesh.position).add(b.vel);
      b.mesh.lookAt(_v);
      const out = clamp((b.end - t) / 0.8, 0, 1);
      b.mesh.material.uniforms.uOpacity.value = out;
      b.mesh.visible = out > 0.01;
      if (t > b.end) {
        b.active = false;
        b.mesh.visible = false;
      }
    }

    // 颂钵光环
    for (const r of this.rings) {
      if (!r.active) continue;
      const p = (t - r.t0) / 2.8;
      if (p < 0 || p >= 1) {
        if (p >= 1) r.active = false;
        r.mesh.visible = false;
        continue;
      }
      r.mesh.visible = true;
      const u = r.mesh.material.uniforms;
      u.uProgress.value = p;
      u.uScale.value = r.scale * (0.6 + p * 1.2);
      u.uOpacity.value = 1 - this.fade;
    }

    // 场景切换的薄雾
    if (this.fade !== this.fadeTarget) {
      const step = dt * this.fadeRate;
      this.fade = this.fade < this.fadeTarget ? Math.min(this.fadeTarget, this.fade + step) : Math.max(this.fadeTarget, this.fade - step);
      if (this.pending) {
        const x = this.fade;
        sh.uFadeColor.value.copy(this.fadeFrom).lerp(this.fadeTo, x * x * (3 - 2 * x));
        if (this.fade >= 1) {
          const sc = this.pending;
          this.pending = null;
          this._applyScene(sc);
          this.fadeTarget = 0;
          this.fadeRate = 1 / 2.6;
        }
      }
    }
    sh.uFade.value = this.fade * this.fade * (3 - 2 * this.fade);

    this._measure(dt);
    if (this.q.bloom && this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  /** 帧率过低时逐级降低分辨率并关闭辉光。 */
  _measure(dt) {
    if (dt > 0.25) return;
    this._ft += dt;
    this._fn++;
    if (this._fn < 90) return;
    const avg = this._ft / this._fn;
    this._ft = 0;
    this._fn = 0;
    this.fps = 1 / avg;
    if (!this.autoQuality || this.time < 5 || avg < 1 / 24 || this._degrades >= 4) return;
    this._degrades++;
    const pr = Math.max(0.6, this.q.pixelRatio * 0.75);
    this.q = { ...this.q, pixelRatio: pr, bloom: pr >= 1.5, shadows: false };
    this._applyShadowState();
    this.resize();
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    const pr = Math.min(window.devicePixelRatio || 1, this.q.pixelRatio);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.q.bloom && !this.composer) {
      const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 });
      this.composer = new EffectComposer(this.renderer, rt);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.3, 0.7, 0.85);
      this.composer.addPass(this.bloom);
      this.composer.addPass(new OutputPass());
      if (this.sceneCfg) this.bloom.strength = this.sceneCfg.visual.bloom;
    }
    if (this.composer) {
      this.composer.setPixelRatio(pr);
      this.composer.setSize(w, h);
    }
    const scale = (h * pr) / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    this.mats.motes.uniforms.uScale.value = scale;
    this.mats.fireflies.uniforms.uScale.value = scale;
  }
}
