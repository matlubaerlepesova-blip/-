// Упрощённые заглушки three.js ТОЛЬКО для автотестов логики (без WebGL).
const S = (window.__stub = window.__stub || { renders: 0, expr: {}, pr: 1, eulers: {}, camera: null, nextResult: null, failGpu: false, delegate: '' });
export const MathUtils = { degToRad: (d) => (d * Math.PI) / 180 };
export class Vector3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } }
export class Euler { constructor() { this.x = 0; this.y = 0; this.z = 0; } set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } }
export class WebGLRenderer {
  constructor() {}
  setClearColor() {} setSize() {} dispose() {}
  setPixelRatio(v) { S.pr = v; }
  render() { S.renders++; }
}
export class Scene { constructor() { this.c = []; } add(o) { this.c.push(o); } remove(o) { this.c = this.c.filter((x) => x !== o); } }
export class PerspectiveCamera {
  constructor(fov) { this.fov = fov; this.aspect = 1; this.position = new Vector3(); S.camera = this; }
  updateProjectionMatrix() {} lookAt() {}
}
export class DirectionalLight { constructor(c, i) { this.intensity = i; this.position = new Vector3(); } }
export class AmbientLight { constructor() {} }
