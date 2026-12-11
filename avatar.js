import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';

/**
 * Сцена с VRM-персонажем: поза "голова и плечи", камера, выражения, брови (через morph targets модели).
 * Все обращения к выражениям проверяют, что оно есть в модели.
 */
export class Avatar {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.05, 30);
    this.light = new THREE.DirectionalLight(0xffffff, Math.PI);
    this.light.position.set(0.5, 0.9, 1.2);
    this.scene.add(this.light);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.15));

    this.vrm = null;
    this.exprNames = new Set();
    this.brow = { up: [], down: [] };
    this.settings = null;
    this.center = 1.5;
    this.baseDist = 1;
    this.baseRotY = 0;
    this._e = new THREE.Euler();
    this._pr = 1;
    this.resize();
  }

  setPixelRatio(pr) {
    if (Math.abs(pr - this._pr) < 0.01) return;
    this._pr = pr;
    this.renderer.setPixelRatio(pr);
    this.resize();
  }

  resize() {
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  has(name) {
    return this.exprNames.has(name);
  }

  unload() {
    if (!this.vrm) return;
    this.scene.remove(this.vrm.scene);
    try { VRMUtils.deepDispose(this.vrm.scene); } catch (e) { /* ignore */ }
    this.vrm = null;
    this.exprNames = new Set();
    this.brow = { up: [], down: [] };
  }

  async loadModel(url) {
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));
    const gltf = await loader.loadAsync(url);
    const vrm = gltf.userData.vrm;
    if (!vrm) throw new Error('в файле нет данных VRM (это обычный GLB/glTF)');

    this.unload();
    if (VRMUtils.removeUnnecessaryVertices) VRMUtils.removeUnnecessaryVertices(gltf.scene);
    if (VRMUtils.combineSkeletons) VRMUtils.combineSkeletons(gltf.scene);
    else if (VRMUtils.removeUnnecessaryJoints) VRMUtils.removeUnnecessaryJoints(gltf.scene);
    VRMUtils.rotateVRM0(vrm); // VRM 0.x смотрит в -Z, разворачиваем к камере
    vrm.scene.traverse((o) => { o.frustumCulled = false; });

    this.vrm = vrm;
    this.baseRotY = vrm.scene.rotation.y;
    this.scene.add(vrm.scene);
    this._inspect();
    this.applyPose(0);
    this._fitCamera();
    this.updateCamera();
  }

  _inspect() {
    const em = this.vrm.expressionManager;
    this.exprNames = new Set(em ? Object.keys(em.expressionMap) : []);
    this.presetNames = em && em.presetExpressionMap ? Object.keys(em.presetExpressionMap) : [];

    // Брови: ищем morph targets с "BRW"/"brow" в названии (VRoid: Fcl_BRW_*)
    const up = [];
    const down = [];
    this.vrm.scene.traverse((o) => {
      if (!o.isMesh || !o.morphTargetDictionary) return;
      for (const [key, idx] of Object.entries(o.morphTargetDictionary)) {
        if (!/brw|brow/i.test(key)) continue;
        if (/surprised|raise|up/i.test(key)) up.push({ mesh: o, idx, key });
        else if (/angry|down|furrow/i.test(key)) down.push({ mesh: o, idx, key });
      }
    });
    this.brow = { up, down };
  }

  browInfo() {
    const names = [...this.brow.up, ...this.brow.down].map((b) => b.key);
    return { supported: names.length > 0, names };
  }

  expressionList() {
    const preset = new Set(this.presetNames || []);
    return [...this.exprNames].map((n) => ({ name: n, preset: preset.has(n) }));
  }

  _fitCamera() {
    this.vrm.scene.updateMatrixWorld(true);
    const head = this.vrm.humanoid.getRawBoneNode('head');
    const p = new THREE.Vector3();
    if (head) head.getWorldPosition(p);
    else p.set(0, 1.5, 0);
    const k = Math.max(0.3, p.y / 1.738); // 1.738 - высота головы эталонной модели
    this.center = p.y - 0.02 * k;
    const span = 0.56 * k;
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    this.baseDist = span / 2 / Math.tan(fov / 2);
  }

  setSettings(m) {
    this.settings = m;
    this.light.intensity = Math.PI * m.light;
    this.updateCamera();
  }

  updateCamera() {
    const m = this.settings;
    if (!m) return;
    const z = this.baseDist / Math.max(0.2, m.zoom);
    this.camera.position.set(-m.x, this.center - m.y, z);
    this.camera.lookAt(-m.x, this.center - m.y, 0);
    if (this.vrm) this.vrm.scene.rotation.y = this.baseRotY + (m.rotY * Math.PI) / 180;
  }

  /** Метры в мире на один пиксель экрана (для перетаскивания пальцем). */
  worldPerPixel() {
    const m = this.settings || { zoom: 1 };
    const z = this.baseDist / Math.max(0.2, m.zoom);
    const viewH = 2 * z * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    return viewH / Math.max(1, this.canvas.clientHeight);
  }

  /** Руки вниз (по умолчанию VRM в T-позе). */
  applyPose() {
    if (!this.vrm || !this.settings) return;
    const h = this.vrm.humanoid;
    const a = this.settings.armAngle;
    const lu = h.getNormalizedBoneNode('leftUpperArm');
    const ru = h.getNormalizedBoneNode('rightUpperArm');
    if (lu) lu.rotation.z = -a;
    if (ru) ru.rotation.z = a;
    const ll = h.getNormalizedBoneNode('leftLowerArm');
    const rl = h.getNormalizedBoneNode('rightLowerArm');
    if (ll) ll.rotation.z = -0.12;
    if (rl) rl.rotation.z = 0.12;
  }

  /**
   * f: сглаженные значения кадра:
   *  yaw,pitch,roll (рад, в пространстве персонажа), px,py (м), aa,ih,ou,ee,oh,
   *  blinkL,blinkR (глаза персонажа), happy, browUp, browDown, breathe
   */
  update(f, dt) {
    const vrm = this.vrm;
    if (!vrm) return;
    const h = vrm.humanoid;
    const e = this._e;
    this.applyPose();

    const neck = h.getNormalizedBoneNode('neck');
    const head = h.getNormalizedBoneNode('head');
    const chest = h.getNormalizedBoneNode('upperChest') || h.getNormalizedBoneNode('chest');
    if (head) { e.set(f.pitch * 0.62, f.yaw * 0.62, f.roll * 0.62, 'YXZ'); head.quaternion.setFromEuler(e); }
    if (neck) { e.set(f.pitch * 0.38, f.yaw * 0.38, f.roll * 0.38, 'YXZ'); neck.quaternion.setFromEuler(e); }
    if (chest) {
      const follow = f.follow ? 0.12 : 0;
      e.set(f.breathe + f.pitch * follow * 0.5, f.yaw * follow, f.roll * follow, 'YXZ');
      chest.quaternion.setFromEuler(e);
    }
    vrm.scene.position.set(f.px, f.py, 0);

    // Брови: перед vrm.update обнуляем наши morph targets, после - добавляем (иначе они копились бы)
    for (const b of this.brow.up) b.mesh.morphTargetInfluences[b.idx] = 0;
    for (const b of this.brow.down) b.mesh.morphTargetInfluences[b.idx] = 0;

    const em = vrm.expressionManager;
    if (em) {
      const set = (name, v) => { if (this.exprNames.has(name)) em.setValue(name, v); };
      set('aa', f.aa);
      set('ih', f.ih);
      set('ou', f.ou);
      set('ee', f.ee);
      set('oh', f.oh);
      if (this.exprNames.has('blinkLeft') && this.exprNames.has('blinkRight')) {
        em.setValue('blinkLeft', f.blinkL);
        em.setValue('blinkRight', f.blinkR);
      } else if (this.exprNames.has('blink')) {
        em.setValue('blink', (f.blinkL + f.blinkR) / 2);
      }
      set('happy', f.happy);
    }

    vrm.update(Math.min(dt, 0.05));

    if (this.brow.up.length || this.brow.down.length) {
      for (const b of this.brow.up) {
        const arr = b.mesh.morphTargetInfluences;
        arr[b.idx] = Math.min(1, arr[b.idx] + f.browUp * 0.9);
      }
      for (const b of this.brow.down) {
        const arr = b.mesh.morphTargetInfluences;
        arr[b.idx] = Math.min(1, arr[b.idx] + f.browDown * 0.8);
      }
    }
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.unload();
    this.renderer.dispose();
  }
}
