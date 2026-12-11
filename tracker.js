import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import { poseFromMatrix } from './math.js';

/**
 * Фронтальная камера + MediaPipe Face Landmarker (локально, на телефоне).
 * Видео-элемент скрыт и никуда не выводится; кадры в сеть не отправляются.
 */
export class Tracker {
  constructor(video, onResult) {
    this.video = video;
    this.onResult = onResult; // ({pose, bs} | null) => void
    this.lm = null;
    this.stream = null;
    this.running = false;
    this.delegate = '';
    this.interval = 1000 / 24;
    this.lastDetect = 0;
    this.lastTs = 0;
    this.vfc = 0;
    this.timer = 0;
    this.detected = 0; // счётчик для расчёта fps
    this._tick = this._tick.bind(this);
  }

  setFps(fps) {
    this.interval = 1000 / Math.max(5, fps);
  }

  async _ensureLandmarker() {
    if (this.lm) return;
    const wasm = new URL('vendor/wasm', location.href).href;
    const model = new URL('vendor/models/face_landmarker.task', location.href).href;
    const probe = await fetch(model, { method: 'HEAD', cache: 'no-store' });
    if (!probe.ok) throw new Error('Файл модели MediaPipe не найден в приложении. Пересоберите проект (npm run build в web-src).');
    const fileset = await FilesetResolver.forVisionTasks(wasm);
    const make = (delegate) =>
      FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: model, delegate },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
        minFaceDetectionConfidence: 0.5,
        minFacePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
    try {
      this.lm = await make('GPU');
      this.delegate = 'GPU';
    } catch (e) {
      console.warn('GPU delegate недоступен, переключаюсь на CPU', e);
      this.lm = await make('CPU');
      this.delegate = 'CPU';
    }
  }

  async start() {
    if (this.running) return;
    await this._ensureLandmarker();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } },
    });
    this.stream = stream;
    this.video.srcObject = stream;
    try {
      await this.video.play();
    } catch (e) {
      this._releaseCamera();
      throw e;
    }
    this.running = true;
    this.lastDetect = 0;
    this._schedule();
  }

  stop() {
    this.running = false;
    if (this.vfc && this.video.cancelVideoFrameCallback) this.video.cancelVideoFrameCallback(this.vfc);
    if (this.timer) clearTimeout(this.timer);
    this.vfc = 0;
    this.timer = 0;
    this._releaseCamera();
  }

  _releaseCamera() {
    if (this.stream) {
      for (const t of this.stream.getTracks()) t.stop();
      this.stream = null;
    }
    try { this.video.pause(); } catch (e) { /* ignore */ }
    this.video.srcObject = null;
  }

  dispose() {
    this.stop();
    if (this.lm) {
      try { this.lm.close(); } catch (e) { /* ignore */ }
      this.lm = null;
    }
  }

  _schedule() {
    if (!this.running) return;
    if (this.video.requestVideoFrameCallback) {
      this.vfc = this.video.requestVideoFrameCallback(this._tick);
    } else {
      this.timer = setTimeout(this._tick, Math.max(8, this.interval / 2));
    }
  }

  _tick() {
    if (!this.running) return;
    this._schedule();
    const now = performance.now();
    if (now - this.lastDetect < this.interval - 2) return;
    if (this.video.readyState < 2 || !this.lm) return;
    this.lastDetect = now;
    let ts = Math.round(now);
    if (ts <= this.lastTs) ts = this.lastTs + 1;
    this.lastTs = ts;
    let res;
    try {
      res = this.lm.detectForVideo(this.video, ts);
    } catch (e) {
      console.warn('detectForVideo', e);
      return;
    }
    this.detected++;
    const cats = res.faceBlendshapes && res.faceBlendshapes[0] && res.faceBlendshapes[0].categories;
    const mat = res.facialTransformationMatrixes && res.facialTransformationMatrixes[0];
    if (!cats || !mat) {
      this.onResult(null);
      return;
    }
    const bs = {};
    for (const c of cats) bs[c.categoryName] = c.score;
    this.onResult({ pose: poseFromMatrix(mat.data), bs });
  }
}
