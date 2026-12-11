// Чистая математика трекинга (без зависимостей, покрыта тестами в web-src/test).

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Поза головы из facialTransformationMatrix MediaPipe (4x4, column-major).
 * Система координат камеры: x вправо, y вверх, z к зрителю. Лицо при нулевой позе смотрит в камеру.
 * Euler порядок YXZ: yaw (вокруг Y), pitch (вокруг X), roll (вокруг Z).
 *   yaw  > 0  - голова повёрнута к правому краю кадра камеры
 *   pitch > 0 - взгляд вниз
 *   roll > 0  - верх головы наклонён к левому краю кадра камеры
 */
export function poseFromMatrix(d) {
  const sx = Math.hypot(d[0], d[1], d[2]) || 1;
  const sy = Math.hypot(d[4], d[5], d[6]) || 1;
  const sz = Math.hypot(d[8], d[9], d[10]) || 1;
  const m11 = d[0] / sx, m21 = d[1] / sx, m31 = d[2] / sx;
  const m22 = d[5] / sy;
  const m13 = d[8] / sz, m23 = d[9] / sz, m33 = d[10] / sz;
  const pitch = Math.asin(-clamp(m23, -1, 1));
  let yaw, roll;
  if (Math.abs(m23) < 0.9999999) {
    yaw = Math.atan2(m13, m33);
    roll = Math.atan2(m21, m22);
  } else {
    yaw = Math.atan2(-m31, m11);
    roll = 0;
  }
  return { yaw, pitch, roll, tx: d[12], ty: d[13], tz: d[14] };
}

/** Экспоненциальное сглаживание, не зависящее от частоты кадров. rate: 1/сек (больше = быстрее). */
export function approach(cur, target, rate, dt) {
  return cur + (target - cur) * (1 - Math.exp(-rate * dt));
}

/** Скорость сглаживания по настройке smoothing 0..1 (0 - почти без сглаживания, 1 - сильное). */
export function smoothRate(smoothing) {
  return 40 - 34 * clamp01(smoothing);
}

/**
 * Преобразование blendshape-ов MediaPipe в параметры аватара.
 * b: {имя: 0..1}; t: настройки трекинга (mouthGain, blinkGain, browGain, smile, mirror, swapEyes).
 * Возвращает значения для персонажа: левый/правый глаз - это глаза ПЕРСОНАЖА.
 */
export function mapFace(b, t) {
  const g = (n) => b[n] || 0;
  const mg = t.mouthGain, bg = t.blinkGain;

  const jaw = g('jawOpen');
  const funnel = g('mouthFunnel');
  const pucker = g('mouthPucker');
  const stretch = (g('mouthStretchLeft') + g('mouthStretchRight')) / 2;
  const smileRaw = (g('mouthSmileLeft') + g('mouthSmileRight')) / 2;

  const aa = clamp01((jaw - 0.04) / (0.5 / mg));
  let oh = clamp01((funnel - 0.1) * 1.6 * mg);
  let ou = clamp01((pucker - 0.1) * 1.8 * mg);
  let ee = clamp01((stretch - 0.12) * 1.6 * mg);
  const k = 1 - 0.5 * aa;
  oh *= k;
  ou *= k;
  ee *= 1 - 0.6 * aa;

  const rem = (v) => clamp01((v - 0.2) / (0.6 / bg));
  const userL = rem(g('eyeBlinkLeft'));
  const userR = rem(g('eyeBlinkRight'));
  // В режиме "зеркало" левый глаз пользователя - это правый глаз персонажа (как в зеркале).
  const crossed = !!t.mirror !== !!t.swapEyes;
  const blinkL = crossed ? userR : userL;
  const blinkR = crossed ? userL : userR;

  const happy = t.smile ? clamp01((smileRaw - 0.25) / 0.55) * 0.7 : 0;

  const bgain = t.browGain;
  const upRaw = Math.max(g('browInnerUp'), (g('browOuterUpLeft') + g('browOuterUpRight')) / 2);
  const browUp = clamp01((upRaw - 0.1) / (0.7 / bgain));
  const downRaw = (g('browDownLeft') + g('browDownRight')) / 2;
  const browDown = clamp01((downRaw - 0.1) / (0.7 / bgain));

  return { aa, ih: 0, ou, ee, oh, blinkL, blinkR, happy, browUp, browDown };
}
