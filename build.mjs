// Сборка веб-части: бандл three + three-vrm + MediaPipe, копирование wasm и загрузка модели лица.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(here, '../app/src/main/assets/web/vendor');
fs.mkdirSync(path.join(outDir, 'models'), { recursive: true });

// 1) JS-бандл (IIFE, без внешних зависимостей)
await build({
  entryPoints: [path.join(here, 'src/main.js')],
  bundle: true,
  format: 'iife',
  target: ['chrome90'],
  minify: true,
  legalComments: 'none',
  outfile: path.join(outDir, 'vtuber.bundle.js'),
  logLevel: 'info',
});

// 2) wasm-файлы MediaPipe берём из npm-пакета
const wasmSrc = path.join(here, 'node_modules/@mediapipe/tasks-vision/wasm');
const wasmDst = path.join(outDir, 'wasm');
fs.rmSync(wasmDst, { recursive: true, force: true });
fs.cpSync(wasmSrc, wasmDst, { recursive: true });
console.log('wasm скопированы:', fs.readdirSync(wasmDst).join(', '));

// 3) Модель Face Landmarker (официальная, бесплатная, ~4 МБ) — загружается один раз при сборке
const modelPath = path.join(outDir, 'models/face_landmarker.task');
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
if (!fs.existsSync(modelPath) || fs.statSync(modelPath).size < 1_000_000) {
  console.log('Загрузка модели Face Landmarker…');
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error('Не удалось скачать модель: HTTP ' + res.status + ' ' + MODEL_URL);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1_000_000) throw new Error('Скачанная модель слишком мала: ' + buf.length);
  fs.writeFileSync(modelPath, buf);
  console.log('Модель сохранена:', (buf.length / 1048576).toFixed(1), 'МБ');
}
console.log('Веб-часть готова →', outDir);
