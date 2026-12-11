import assert from 'node:assert/strict';
import { poseFromMatrix, mapFace, approach, smoothRate, clamp01 } from '../src/math.js';
import { DEFAULTS, clone, merge } from '../src/settings.js';

// Построение column-major матрицы вращения R = Ry(yaw) * Rx(pitch) * Rz(roll) + перенос
function rotMatrix(yaw, pitch, roll, t = [0, 0, 0], scale = 1) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cx = Math.cos(pitch), sx = Math.sin(pitch);
  const cz = Math.cos(roll), sz = Math.sin(roll);
  const Ry = [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]];
  const Rx = [[1, 0, 0], [0, cx, -sx], [0, sx, cx]];
  const Rz = [[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]];
  const mul = (A, B) => A.map((r, i) => B[0].map((_, j) => r.reduce((s, _, k) => s + A[i][k] * B[k][j], 0)));
  const R = mul(mul(Ry, Rx), Rz);
  const d = new Array(16).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) d[i + j * 4] = R[i][j] * scale;
  d[12] = t[0]; d[13] = t[1]; d[14] = t[2]; d[15] = 1;
  return { d, R };
}
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

// 1) обратимость
for (const [y, p, r] of [[0, 0, 0], [0.5, 0.2, -0.3], [-0.7, -0.4, 0.2], [0.2, 0.6, 0.5]]) {
  const { d } = rotMatrix(y, p, r, [1, 2, -30], 1.0);
  const o = poseFromMatrix(d);
  near(o.yaw, y); near(o.pitch, p); near(o.roll, r);
  near(o.tx, 1); near(o.ty, 2); near(o.tz, -30);
}
// 2) масштаб в матрице не мешает
{ const o = poseFromMatrix(rotMatrix(0.3, 0.1, 0.05, [0, 0, 0], 1.7).d); near(o.yaw, 0.3); near(o.pitch, 0.1); near(o.roll, 0.05); }

// 3) смысл знаков: forward = R*(0,0,1)
{
  const { R } = rotMatrix(0.5, 0, 0);
  assert.ok(R[0][2] > 0, 'yaw>0 => нос смотрит к правому краю кадра (x>0)');
  const { R: Rp } = rotMatrix(0, 0.5, 0);
  assert.ok(Rp[1][2] < 0, 'pitch>0 => взгляд вниз (y<0)');
  const { R: Rr } = rotMatrix(0, 0, 0.5);
  assert.ok(Rr[0][1] < 0, 'roll>0 => верх головы к левому краю (x<0)');
}

// 4) сглаживание: не зависит от dt и сходится
{
  let a = 0; for (let i = 0; i < 60; i++) a = approach(a, 1, 10, 1 / 60);
  let b = 0; for (let i = 0; i < 30; i++) b = approach(b, 1, 10, 1 / 30);
  near(a, b, 1e-9); assert.ok(a > 0.99);
  assert.ok(smoothRate(0) > smoothRate(1));
}

// 5) blendshape -> параметры
{
  const t = { mouthGain: 1, blinkGain: 1, browGain: 1, smile: true, mirror: true, swapEyes: false };
  const closed = mapFace({}, t);
  for (const v of Object.values(closed)) assert.equal(v, 0);
  const open = mapFace({ jawOpen: 0.6 }, t);
  assert.ok(open.aa > 0.9);
  // зеркало: левый глаз пользователя -> правый глаз персонажа
  const winkL = mapFace({ eyeBlinkLeft: 0.9, eyeBlinkRight: 0 }, t);
  assert.equal(winkL.blinkR, 1); assert.equal(winkL.blinkL, 0);
  const winkL2 = mapFace({ eyeBlinkLeft: 0.9 }, { ...t, mirror: false });
  assert.equal(winkL2.blinkL, 1); assert.equal(winkL2.blinkR, 0);
  const winkL3 = mapFace({ eyeBlinkLeft: 0.9 }, { ...t, swapEyes: true });
  assert.equal(winkL3.blinkL, 1);
  const smile = mapFace({ mouthSmileLeft: 0.9, mouthSmileRight: 0.9 }, t);
  assert.ok(smile.happy > 0.5 && smile.happy <= 0.7);
  assert.equal(mapFace({ mouthSmileLeft: 0.9, mouthSmileRight: 0.9 }, { ...t, smile: false }).happy, 0);
  const brow = mapFace({ browInnerUp: 0.8, browDownLeft: 0.8, browDownRight: 0.8 }, t);
  assert.ok(brow.browUp > 0.9 && brow.browDown > 0.9);
  assert.equal(clamp01(2), 1);
  // чувствительность
  assert.ok(mapFace({ jawOpen: 0.2 }, { ...t, mouthGain: 2 }).aa > mapFace({ jawOpen: 0.2 }, t).aa);
}

// 6) настройки: слияние не принимает мусор и неверные типы
{
  const s = merge(clone(DEFAULTS), { track: { headGain: 1.5, bogus: 1, mirror: 'x' }, nothing: 5 });
  assert.equal(s.track.headGain, 1.5); assert.equal(s.track.mirror, true);
  assert.ok(!('bogus' in s.track)); assert.ok(!('nothing' in s));
}
console.log('math tests: OK');
