# Архитектура TikTok Mobile Studio

```
┌────────────────────────── MainActivity (Kotlin) ──────────────────────────┐
│  RootLayout ── StageLayout (холст 9:16, три области 16:9)                  │
│     │             ├─ WebView "vtuber"  → assets/web/vtuber.html            │
│     │             │     three.js + three-vrm + MediaPipe Face Landmarker   │
│     │             ├─ FrameLayout + BrowserHost → до 6 настоящих WebView    │
│     │             └─ WebView "banner"  → assets/web/banner.html            │
│     └─ WebView "panel" → assets/web/panel.html (в эфир не попадает)        │
│                                                                            │
│  Bridge (JS ↔ Kotlin): relay(to, json) · cmd(name, arg) · load/save       │
│  LocalContent: https://appassets.androidplatform.net/{assets,files}/…     │
│  Importer: VRM и картинки → внутреннее хранилище приложения               │
└────────────────────────────────────────────────────────────────────────────┘
```

* **Владельцы состояния.** `vtuber` владеет настройками модели/трекинга, `banner` — баннерами,
  `BrowserHost` — вкладками, панель — избранным и композицией. Панель только отправляет команды
  (`patch`, `calibrate`, …) и рисует присланное состояние (`vt-state`, `bn-state`, `browser`).
* **Режимы.** `edit` (панель + уменьшенный холст), `preview` (только холст + кнопка выхода),
  `broadcast` (только холст, всё скрыто), `live` (быстрое меню поверх эфира).
* **Камера.** Только в странице `vtuber` через `getUserMedia`; видео-элемент 2×2 px, прозрачный,
  на экран не выводится. `onPause` активности останавливает потоки, `onResume` восстанавливает.
* **Качество.** `PowerManager` thermal status + замер FPS → уровни 0/1/2 (pixel ratio, частота
  трекинга и рендера). Ручной режим тоже есть.
* **Сеть.** Не нужна для работы студии (кроме сайтов в браузере). Лицо обрабатывается локально.

Тесты: `cd web-src && npm test` (математика позы и мимики) и `node tools/test/e2e.cjs`
(логика панели/баннеров/VTuber в headless-Chromium с заглушками three/MediaPipe).
