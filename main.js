import { Avatar } from './avatar.js';
import { Tracker } from './tracker.js';
import { DEFAULTS, clone, merge } from './settings.js';
import { clamp, approach, smoothRate, mapFace } from './math.js';

const NB = window.NB;
const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- состояние
let S = merge(clone(DEFAULTS), NB.load('vt_settings', {}));
let presets = NB.load('vt_presets', {});

const rt = {
  mode: 'edit', modelLoaded: false, modelName: '', loading: false, error: '',
  expressions: [], brow: { supported: false, names: [] },
  cameraOn: false, cameraStarting: false, cameraError: '', delegate: '',
  faceFound: false, fps: 0, trackFps: 0, quality: 0, perfLevel: 0, thermal: 0, lowMem: false,
  calibMsg: '',
};

const avatar = new Avatar($('gl'));
let wantCamera = false;
let loadToken = 0;
let interactive = true;

// ---------------------------------------------------------------- значения кадра
const KEYS = ['yaw', 'pitch', 'roll', 'px', 'py', 'aa', 'ih', 'ou', 'ee', 'oh', 'blinkL', 'blinkR', 'happy', 'browUp', 'browDown'];
const F = {};   // сглаженные
const T = {};   // целевые
for (const k of KEYS) { F[k] = 0; T[k] = 0; }
const MOUTH = new Set(['aa', 'ih', 'ou', 'ee', 'oh']);
let lastFace = 0;
let live = { yaw: 0, pitch: 0, roll: 0, mouth: 0, blinkL: 0, blinkR: 0, brow: 0 };

// ---------------------------------------------------------------- фон
function applyBg() {
  const b = S.bg;
  const el = $('bg');
  if (b.type === 'color') el.style.background = b.c1;
  else if (b.type === 'gradient') el.style.background = `linear-gradient(${b.angle}deg, ${b.c1}, ${b.c2})`;
  else if (b.type === 'image' && b.image) el.style.background = `url("${b.image}") center / cover no-repeat, ${b.c1}`;
  else el.style.background = b.c1;
}

// ---------------------------------------------------------------- подсказка (только в режиме редактирования)
function updateHint() {
  const el = $('msg');
  if (rt.loading) el.textContent = 'Загрузка модели…';
  else if (rt.error) el.textContent = rt.error;
  else if (!rt.modelLoaded) el.textContent = 'Нажмите «Импорт VRM» в панели управления';
  else el.textContent = '';
}

// ---------------------------------------------------------------- сохранение и отправка состояния панели
let saveTimer = 0;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => NB.save('vt_settings', S), 400);
}

let pushTimer = 0;
function pushState(now) {
  if (now) { doPush(); return; }
  if (pushTimer) return;
  pushTimer = setTimeout(doPush, 60);
}
function doPush() {
  pushTimer = 0;
  rt.quality = currentQuality();
  NB.relay('panel', { t: 'vt-state', settings: S, runtime: rt, presets: Object.keys(presets) });
}

// ---------------------------------------------------------------- качество / производительность
const LEVELS = [
  { pr: 2.0, trackCap: 60, renderCap: 60 },
  { pr: 1.25, trackCap: 15, renderCap: 30 },
  { pr: 1.0, trackCap: 10, renderCap: 24 },
];
function currentQuality() {
  const manual = S.perf.quality === 'auto' ? rt.perfLevel : Number(S.perf.quality) || 0;
  return Math.max(manual, rt.thermal, rt.lowMem ? 1 : 0);
}
let renderFps = 30;
function applyQuality() {
  const lvl = LEVELS[currentQuality()];
  avatar.setPixelRatio(Math.min(window.devicePixelRatio || 1, lvl.pr));
  tracker.setFps(Math.min(S.track.fps, lvl.trackCap));
  renderFps = Math.min(S.perf.renderFps, lvl.renderCap);
}

// ---------------------------------------------------------------- трекинг
const calib = { active: false, n: 0, sum: null, started: 0 };

function onTrack(res) {
  const now = performance.now();
  if (!res) { rt.faceFound = false; return; }
  rt.faceFound = true;
  lastFace = now;
  const p = res.pose;

  if (calib.active) {
    calib.n++;
    for (const k of ['yaw', 'pitch', 'roll', 'tx', 'ty', 'tz']) calib.sum[k] += p[k];
    if (calib.n >= 12) {
      const c = {};
      for (const k of Object.keys(calib.sum)) c[k] = calib.sum[k] / calib.n;
      S.calib = c;
      calib.active = false;
      setCalibMsg('Калибровка выполнена');
      saveSettings();
      pushState(true);
    }
  }

  const tr = S.track;
  const c = S.calib;
  const sgn = tr.mirror ? -1 : 1;
  const head = tr.headGain;
  T.yaw = clamp((p.yaw - c.yaw) * sgn * (tr.invertYaw ? -1 : 1) * head, -0.9, 0.9);
  T.pitch = clamp((p.pitch - c.pitch) * (tr.invertPitch ? -1 : 1) * head, -0.7, 0.7);
  T.roll = clamp((p.roll - c.roll) * sgn * (tr.invertRoll ? -1 : 1) * head, -0.6, 0.6);
  T.px = clamp((p.tx - c.tx) * sgn * 0.006 * head, -0.08, 0.08);
  T.py = clamp((p.ty - c.ty) * 0.006 * head, -0.08, 0.08);

  const m = mapFace(res.bs, tr);
  T.aa = m.aa; T.ih = m.ih; T.ou = m.ou; T.ee = m.ee; T.oh = m.oh;
  T.blinkL = m.blinkL; T.blinkR = m.blinkR;
  T.happy = m.happy;
  T.browUp = tr.brows ? m.browUp : 0;
  T.browDown = tr.brows ? m.browDown : 0;

  live = {
    yaw: T.yaw, pitch: T.pitch, roll: T.roll, mouth: m.aa,
    blinkL: m.blinkL, blinkR: m.blinkR, brow: m.browUp - m.browDown,
  };
}

const tracker = new Tracker($('cam'), onTrack);

function friendlyCameraError(e) {
  const n = e && e.name;
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'Нет доступа к камере. Разрешите камеру для приложения в настройках Android.';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'Фронтальная камера не найдена.';
  if (n === 'NotReadableError' || n === 'AbortError') return 'Камера занята другим приложением (например, TikTok). Отключите там камеру.';
  return 'Ошибка камеры: ' + ((e && e.message) || e);
}

let camBusy = false;
async function startCamera() {
  if (camBusy || tracker.running) return;
  camBusy = true;
  rt.cameraStarting = true; rt.cameraError = ''; pushState();
  try {
    tracker.setFps(Math.min(S.track.fps, LEVELS[currentQuality()].trackCap));
    await tracker.start();
    rt.cameraOn = true;
    rt.delegate = tracker.delegate;
  } catch (e) {
    console.error('camera', e);
    wantCamera = false;
    rt.cameraOn = false;
    rt.cameraError = friendlyCameraError(e);
  }
  rt.cameraStarting = false;
  camBusy = false;
  pushState(true);
}

function stopCamera(keepWanted) {
  if (!keepWanted) wantCamera = false;
  tracker.stop();
  rt.cameraOn = false;
  rt.faceFound = false;
  calib.active = false;
  setCalibMsg('');
  pushState(true);
}

let calibMsgTimer = 0;
function setCalibMsg(msg) {
  rt.calibMsg = msg;
  clearTimeout(calibMsgTimer);
  if (msg) calibMsgTimer = setTimeout(() => { rt.calibMsg = ''; pushState(true); }, 4000);
}

function startCalibration() {
  if (!tracker.running) { setCalibMsg('Сначала включите камеру'); pushState(true); return; }
  calib.active = true; calib.n = 0; calib.started = performance.now();
  calib.sum = { yaw: 0, pitch: 0, roll: 0, tx: 0, ty: 0, tz: 0 };
  setCalibMsg('Смотрите прямо в камеру…');
  pushState(true);
}

// ---------------------------------------------------------------- загрузка модели
async function loadModel(url, name, auto) {
  const token = ++loadToken;
  rt.loading = true; rt.error = ''; updateHint(); pushState(true);
  try {
    await avatar.loadModel(url);
    if (token !== loadToken) return;
    rt.modelLoaded = true;
    if (name) rt.modelName = name;
    rt.expressions = avatar.expressionList();
    rt.brow = avatar.browInfo();
    avatar.setSettings(S.model);
  } catch (e) {
    if (token !== loadToken) return;
    console.error('loadModel', e);
    rt.modelLoaded = false;
    rt.error = 'Не удалось загрузить VRM: ' + ((e && e.message) || e);
    if (!auto) NB.cmd('toast', rt.error);
  }
  rt.loading = false;
  updateHint();
  pushState(true);
}

// ---------------------------------------------------------------- сообщения
function onSettingsPatched(patch) {
  if (patch.bg) applyBg();
  if (patch.model) { avatar.setSettings(S.model); }
  if (patch.perf || patch.track) applyQuality();
  saveSettings();
  pushState();
}

function presetData() {
  const d = clone(S);
  delete d.calib;
  return d;
}

NB.on((m) => {
  switch (m.t) {
    case 'getState': pushState(true); break;
    case 'patch': merge(S, m.patch); onSettingsPatched(m.patch); break;
    case 'loadModel': loadModel(m.url, m.name, m.auto); break;
    case 'camera':
      if (m.on) { wantCamera = true; startCamera(); } else stopCamera(false);
      break;
    case 'calibrate': startCalibration(); break;
    case 'resetCalib': S.calib = clone(DEFAULTS.calib); saveSettings(); pushState(true); break;
    case 'pause': if (tracker.running) stopCamera(true); break;
    case 'resume': if (wantCamera && !tracker.running) startCamera(); break;
    case 'mode':
      rt.mode = m.mode;
      interactive = m.mode === 'edit';
      document.body.classList.toggle('live', m.mode !== 'edit');
      pushState(true);
      break;
    case 'thermal': rt.thermal = m.level | 0; applyQuality(); pushState(); break;
    case 'lowMemory': rt.lowMem = true; applyQuality(); pushState(); break;
    case 'imagePicked':
      if (m.purpose === 'vtbg') {
        S.bg.type = 'image'; S.bg.image = m.url; S.bg.imagePath = m.path || '';
        applyBg(); saveSettings(); pushState(true);
      }
      break;
    case 'preset': {
      const name = String(m.name || '').trim().slice(0, 40);
      if (!name) break;
      if (m.op === 'save') { presets[name] = presetData(); NB.save('vt_presets', presets); }
      else if (m.op === 'load' && presets[name]) {
        merge(S, presets[name]);
        avatar.setSettings(S.model); applyBg(); applyQuality(); saveSettings();
      } else if (m.op === 'delete') { delete presets[name]; NB.save('vt_presets', presets); }
      pushState(true);
      break;
    }
    case 'reset': {
      const keep = S.calib;
      S = clone(DEFAULTS); S.calib = keep;
      avatar.setSettings(S.model); applyBg(); applyQuality(); saveSettings(); pushState(true);
      break;
    }
    default: break;
  }
});

// ---------------------------------------------------------------- жесты: перетаскивание и масштаб (только в режиме редактирования)
const pts = new Map();
let g0 = null;
const cv = $('gl');
cv.addEventListener('pointerdown', (e) => {
  if (!interactive) return;
  cv.setPointerCapture(e.pointerId);
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  g0 = { zoom: S.model.zoom, d: pinchDist() };
});
cv.addEventListener('pointermove', (e) => {
  const p = pts.get(e.pointerId);
  if (!p || !interactive) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY;
  if (pts.size === 1) {
    const w = avatar.worldPerPixel();
    S.model.x = clamp(S.model.x + dx * w, -1, 1);
    S.model.y = clamp(S.model.y - dy * w, -1, 1);
  } else if (pts.size >= 2 && g0 && g0.d > 10) {
    S.model.zoom = clamp(g0.zoom * (pinchDist() / g0.d), 0.4, 3);
  }
  avatar.setSettings(S.model);
  gestureChanged = true;
});
let gestureChanged = false;
function endPointer(e) {
  if (!pts.has(e.pointerId)) return;
  pts.delete(e.pointerId);
  g0 = pts.size >= 2 ? { zoom: S.model.zoom, d: pinchDist() } : null;
  if (pts.size === 0 && gestureChanged) { gestureChanged = false; saveSettings(); pushState(true); }
}
cv.addEventListener('pointerup', endPointer);
cv.addEventListener('pointercancel', endPointer);
function pinchDist() {
  const a = [...pts.values()];
  return a.length < 2 ? 0 : Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
}

// ---------------------------------------------------------------- главный цикл
let lastT = performance.now();
let frames = 0, fpsStart = performance.now();
let govLow = 0, govHigh = 0;
let nextBlink = performance.now() + 2500, blinkStart = -1;
let lastLive = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const interval = 1000 / renderFps;
  if (now - lastT < interval - 2) return;
  const dt = Math.min((now - lastT) / 1000, 0.1);
  lastT = now;

  const tracked = rt.cameraOn && now - lastFace < 600;
  if (calib.active && now - calib.started > 4000) {
    calib.active = false;
    setCalibMsg('Лицо не найдено. Повторите калибровку, глядя в камеру.');
    pushState(true);
  }
  const sec = now / 1000;

  if (!tracked) {
    for (const k of KEYS) T[k] = 0;
    rt.faceFound = false;
    // лёгкое "дыхание" и покачивание, когда лица нет
    T.yaw = Math.sin(sec * 0.5) * 0.04;
    T.pitch = Math.sin(sec * 0.37) * 0.02;
    T.roll = Math.sin(sec * 0.3) * 0.015;
    if (S.model.autoBlink) {
      if (blinkStart < 0 && now > nextBlink) { blinkStart = now; nextBlink = now + 2500 + Math.random() * 3000; }
      if (blinkStart >= 0) {
        const p = (now - blinkStart) / 160;
        if (p >= 1) blinkStart = -1;
        else T.blinkL = T.blinkR = 1 - Math.abs(p * 2 - 1);
      }
    }
  }

  const base = smoothRate(S.track.smoothing);
  const slow = tracked ? 1 : 0.25; // без лица плавно возвращаемся в нейтраль
  for (const k of KEYS) {
    let rate = base * slow;
    if (k === 'blinkL' || k === 'blinkR') rate = tracked ? 38 : 30;
    else if (MOUTH.has(k)) rate = base * 1.5 * slow;
    F[k] = approach(F[k], T[k], rate, dt);
  }
  F.breathe = S.model.breathing ? Math.sin(sec * 1.7) * 0.012 : 0;
  F.follow = S.track.bodyFollow;

  avatar.update(F, dt);
  avatar.render();

  frames++;
  if (now - fpsStart >= 1000) {
    rt.fps = Math.round((frames * 1000) / (now - fpsStart));
    rt.trackFps = Math.round((tracker.detected * 1000) / (now - fpsStart));
    tracker.detected = 0;
    frames = 0; fpsStart = now;
    governor();
  }
  if (rt.mode === 'edit' && now - lastLive > 250) {
    lastLive = now;
    NB.relay('panel', { t: 'vt-live', live, faceFound: rt.faceFound, fps: rt.fps, trackFps: rt.trackFps, quality: currentQuality() });
  }
}

// Автоматическое снижение качества при низкой частоте кадров (и возврат, если запас большой)
let govTick = 0;
function governor() {
  if (S.perf.quality !== 'auto' || document.hidden || !rt.modelLoaded) return;
  govTick++;
  if (govTick % 2) return; // раз в ~2 секунды
  const target = renderFps;
  if (rt.fps < target * 0.7) { govLow++; govHigh = 0; } else if (rt.fps >= target * 0.95) { govHigh++; govLow = 0; } else { govLow = 0; govHigh = 0; }
  if (govLow >= 2 && rt.perfLevel < 2) { rt.perfLevel++; govLow = 0; applyQuality(); pushState(); }
  else if (govHigh >= 15 && rt.perfLevel > 0) { rt.perfLevel--; govHigh = 0; applyQuality(); pushState(); }
}

window.addEventListener('resize', () => avatar.resize());
window.addEventListener('beforeunload', () => { tracker.dispose(); avatar.dispose(); });

// ---------------------------------------------------------------- старт
applyBg();
avatar.setSettings(S.model);
applyQuality();
updateHint();
requestAnimationFrame(frame);
NB.cmd('ready', '');
