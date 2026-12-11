const S = window.__stub;
function node(name, y = 0) {
  return {
    name, rotation: { x: 0, y: 0, z: 0 },
    quaternion: { setFromEuler(e) { S.eulers[name] = { x: e.x, y: e.y, z: e.z }; } },
    getWorldPosition(p) { p.set(0, y, 0); },
  };
}
export class GLTFLoader {
  register() {}
  async loadAsync(url) {
    if (/missing/.test(url)) throw new Error('404');
    if (/plain/.test(url)) return { scene: {}, userData: {} };
    const bones = { head: node('head', 1.738), neck: node('neck', 1.62), upperChest: node('upperChest'), leftUpperArm: node('lU'), rightUpperArm: node('rU') };
    const mesh = { isMesh: true, morphTargetDictionary: { Fcl_BRW_Surprised: 0, Fcl_BRW_Angry: 1, Fcl_EYE_Close: 2 }, morphTargetInfluences: [0, 0, 0] };
    S.mesh = mesh;
    const noBlinkLR = /simple/.test(url);
    const map = { aa: {}, ih: {}, ou: {}, ee: {}, oh: {}, blink: {}, happy: {}, angry: {}, neutral: {} };
    if (!noBlinkLR) { map.blinkLeft = {}; map.blinkRight = {}; }
    const vrm = {
      scene: {
        rotation: { y: Math.PI }, position: { set(x, y) { S.pos = { x, y }; } },
        updateMatrixWorld() {}, traverse(fn) { fn(mesh); fn(this); },
      },
      humanoid: { getNormalizedBoneNode: (n) => bones[n] || null, getRawBoneNode: (n) => bones[n] || null },
      expressionManager: {
        expressionMap: map, presetExpressionMap: map,
        setValue(n, v) { if (!(n in map)) throw new Error('нет выражения ' + n); S.expr[n] = v; },
      },
      update() {},
    };
    return { scene: vrm.scene, userData: { vrm } };
  }
}
