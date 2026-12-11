export const DEFAULTS = {
  model: { zoom: 1, x: 0, y: 0, rotY: 0, armAngle: 1.2, light: 1, breathing: true, autoBlink: true },
  bg: { type: 'gradient', c1: '#1c1b33', c2: '#6b2fa0', angle: 160, image: '', imagePath: '' },
  track: {
    headGain: 1, mouthGain: 1, blinkGain: 1, browGain: 1,
    smoothing: 0.5, mirror: true, invertYaw: false, invertPitch: false, invertRoll: false,
    swapEyes: false, smile: true, brows: true, fps: 24, bodyFollow: true,
  },
  perf: { renderFps: 30, quality: 'auto' },
  calib: { yaw: 0, pitch: 0, roll: 0, tx: 0, ty: 0, tz: 0 },
};

export const clone = (o) => JSON.parse(JSON.stringify(o));

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** Глубокое слияние: в base попадают только ключи, которые в нём уже существуют (защита от мусора). */
export function merge(base, patch) {
  if (!isObj(patch)) return base;
  for (const k of Object.keys(patch)) {
    if (!(k in base)) continue;
    if (isObj(base[k])) merge(base[k], patch[k]);
    else if (typeof base[k] === typeof patch[k]) base[k] = patch[k];
  }
  return base;
}
