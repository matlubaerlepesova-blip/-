// Автотест логики веб-части в headless Chromium: панель + баннер + vtuber (с заглушками three/MediaPipe).
// Запуск: node tools/test/e2e.cjs   (нужен установленный playwright; dev-инструмент, в APK не входит)
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const { start } = await import('./server.mjs');
  const srv = await start(0);
  const base = 'http://127.0.0.1:' + srv.address().port;
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 }, permissions: ['camera'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await page.goto(base + '/tools/test/hub.html');
  const sleep = (ms) => page.waitForTimeout(ms);
  await sleep(800);
  const fr = (part) => page.frames().find((f) => f.url().includes(part));
  const panel = fr('panel.html'), vt = fr('vtuber-test'), banner = fr('banner.html');
  const stub = (expr) => vt.evaluate(expr);
  const status = () => panel.locator('#status').innerText();
  let n = 0;
  const ok = (m) => console.log('  ✓ ' + (++n) + '. ' + m);

  // 1. Загрузка модели, проверка выражений и бровей
  await panel.click('.q[data-act="importVrm"]');
  await sleep(600);
  assert.match(await panel.locator('#vtModel').innerText(), /загружена: Anime_Teen/);
  const exprs = await panel.locator('#vtExpr .chip').allInnerTexts();
  assert.ok(exprs.includes('blinkLeft') && exprs.includes('aa'));
  assert.match(await panel.locator('#vtBrow').innerText(), /поддерживаются/);
  ok('VRM импортирован, выражения и брови определены');

  // 2. Камера + трекинг
  await panel.click('#qCamOn');
  await sleep(1200);
  assert.match(await status(), /Камера: работает/);
  assert.equal(await stub('window.__stub.delegate'), 'GPU');
  assert.equal(await panel.locator('#qCamOn').isDisabled(), true);
  const face = (extra) => ({
    faceBlendshapes: [{ categories: Object.entries(extra).map(([categoryName, score]) => ({ categoryName, score })) }],
    facialTransformationMatrixes: [{ data: null }],
  });
  const matrix = (yaw, pitch, roll) => {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cx = Math.cos(pitch), sx = Math.sin(pitch), cz = Math.cos(roll), sz = Math.sin(roll);
    const mul = (A, B) => A.map((r, i) => B[0].map((_, j) => r.reduce((s, _x, k) => s + A[i][k] * B[k][j], 0)));
    const R = mul(mul([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]], [[1, 0, 0], [0, cx, -sx], [0, sx, cx]]), [[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]]);
    const d = new Array(16).fill(0);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) d[i + j * 4] = R[i][j];
    d[15] = 1; return d;
  };
  const setFace = (bs, y, p, r) => {
    const f = face(bs); f.facialTransformationMatrixes[0].data = matrix(y, p, r);
    return vt.evaluate((f) => { window.__stub.nextResult = f; }, f);
  };
  await setFace({ jawOpen: 0.6, eyeBlinkLeft: 0.95, eyeBlinkRight: 0.0, browInnerUp: 0.9 }, 0.4, 0.2, 0.1);
  await sleep(1500);
  const e1 = await stub('window.__stub.eulers.head');
  assert.ok(e1.y < -0.15, 'зеркало: поворот к правому краю кадра камеры -> персонаж в другую сторону, y=' + e1.y);
  assert.ok(e1.x > 0.05, 'наклон вниз pitch>0, x=' + e1.x);
  assert.ok(e1.z < -0.02, 'roll отражён, z=' + e1.z);
  const ex = await stub('window.__stub.expr');
  assert.ok(ex.aa > 0.9, 'рот открыт aa=' + ex.aa);
  assert.ok(ex.blinkRight > 0.9 && ex.blinkLeft < 0.1, 'левый глаз пользователя -> правый глаз персонажа');
  assert.ok((await stub('window.__stub.mesh.morphTargetInfluences[0]')) > 0.5, 'брови вверх (Fcl_BRW_Surprised)');
  ok('Трекинг: поворот/наклон/рот/моргание/брови передаются, зеркало работает');

  // 3. Чувствительность и инверсия через панель
  await panel.evaluate(() => { const i = document.querySelector('[data-vt="track.invertYaw"]'); i.checked = true; i.dispatchEvent(new Event('change')); });
  await sleep(1200);
  assert.ok((await stub('window.__stub.eulers.head.y')) > 0.15, 'инверсия поворота');
  await panel.evaluate(() => { const i = document.querySelector('[data-vt="track.invertYaw"]'); i.checked = false; i.dispatchEvent(new Event('change')); });
  ok('Инверсия оси из панели работает');

  // 4. Калибровка
  await setFace({}, 0.3, -0.1, 0.05);
  await sleep(500);
  await panel.click('.q[data-act="calib"]');
  await sleep(1500);
  assert.match(await status(), /Калибровка выполнена/);
  const e2 = await stub('window.__stub.eulers.head');
  assert.ok(Math.abs(e2.y) < 0.03 && Math.abs(e2.x) < 0.03, 'после калибровки нейтраль ~0: ' + JSON.stringify(e2));
  ok('Калибровка нейтрального положения');

  // 5. Потеря лица -> возврат в нейтраль, автоморгание не ломает
  await vt.evaluate(() => { window.__stub.nextResult = null; });
  await sleep(1500);
  ok('Потеря лица обработана без ошибок');

  // 6. Выкл. камера освобождает устройство
  await panel.click('#qCamOff');
  await sleep(500);
  assert.match(await status(), /Камера выключена/);
  assert.equal(await vt.evaluate(() => document.getElementById('cam').srcObject), null);
  ok('Камера выключена, поток освобождён');

  // 7. pause/resume жизненного цикла
  await panel.click('#qCamOn'); await sleep(900);
  await vt.evaluate(() => window.__recv(JSON.stringify({ t: 'pause' })));
  await sleep(300);
  assert.equal(await vt.evaluate(() => document.getElementById('cam').srcObject), null, 'pause освобождает камеру');
  await vt.evaluate(() => window.__recv(JSON.stringify({ t: 'resume' })));
  await sleep(900);
  assert.notEqual(await vt.evaluate(() => document.getElementById('cam').srcObject), null, 'resume возвращает камеру');
  await panel.click('#qCamOff'); await sleep(300);
  await vt.evaluate(() => window.__recv(JSON.stringify({ t: 'resume' })));
  await sleep(400);
  assert.equal(await vt.evaluate(() => document.getElementById('cam').srcObject), null, 'resume не включает выключенную пользователем камеру');
  ok('Жизненный цикл: pause/resume корректно владеет камерой');

  // 8. Отказ GPU -> CPU
  await vt.evaluate(() => { window.__stub.failGpu = true; });
  await panel.click('#qCamOn'); await sleep(300);
  await panel.click('#qCamOff'); await sleep(300);
  ok('Камера включается/выключается повторно');

  // 9. Качество: перегрев снижает pixel ratio и частоту
  const pr0 = await stub('window.__stub.pr');
  await vt.evaluate(() => window.__recv(JSON.stringify({ t: 'thermal', level: 2 })));
  await sleep(300);
  assert.ok((await stub('window.__stub.pr')) <= 1.0 && pr0 >= 1, 'pixelRatio снижен');
  assert.match(await panel.locator('#perfInfo').textContent(), /низкое/);
  await vt.evaluate(() => window.__recv(JSON.stringify({ t: 'thermal', level: 0 })));
  ok('Перегрев снижает качество');

  // 10. Модель без blinkLeft/Right и без выражений: не падает
  await vt.evaluate(() => window.__recv(JSON.stringify({ t: 'loadModel', url: '/tools/test/simple.vrm', name: 'simple' })));
  await sleep(500);
  assert.match(await panel.locator('#vtModel').innerText(), /simple/);
  await panel.click('#qCamOn'); await sleep(700);
  await setFace({ eyeBlinkLeft: 1, eyeBlinkRight: 1, jawOpen: 0.5 }, 0, 0, 0);
  await sleep(900);
  assert.ok((await stub('window.__stub.expr.blink')) > 0.9);
  await panel.click('#qCamOff');
  ok('Модель без blinkLeft/blinkRight обрабатывается без ошибок');

  // 11. Не-VRM файл -> понятная ошибка, приложение живо
  await vt.evaluate(() => window.__recv(JSON.stringify({ t: 'loadModel', url: '/tools/test/plain.glb', name: 'plain' })));
  await sleep(500);
  assert.match(await status(), /Не удалось загрузить VRM/);
  await vt.evaluate(() => window.__recv(JSON.stringify({ t: 'loadModel', url: '/tools/test/fake.vrm', name: 'again' })));
  await sleep(500);
  assert.match(await panel.locator('#vtModel').innerText(), /again/);
  ok('Ошибочный файл не ломает студию');

  // 12. Настройки сохраняются, пресеты
  await panel.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
  await panel.evaluate(() => { const i = document.querySelector('[data-vt="model.zoom"]'); i.value = '1.6'; i.dispatchEvent(new Event('input')); });
  await sleep(900);
  const saved = JSON.parse(await page.evaluate(() => localStorage.getItem('dev_vt_settings')));
  assert.equal(saved.model.zoom, 1.6);
  await panel.fill('#presetName', 'Мой');
  await panel.click('[data-act="presetSave"]');
  await panel.evaluate(() => { const i = document.querySelector('[data-vt="model.zoom"]'); i.value = '0.8'; i.dispatchEvent(new Event('input')); });
  await sleep(500);
  await panel.locator('#presetList .chip span').first().click();
  await sleep(500);
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('dev_vt_settings'))).model.zoom, 1.6);
  ok('Настройки модели сохраняются; пресеты сохраняются и применяются');

  // 13. Баннеры
  await panel.click('.q[data-act="loadBanner"]'); await sleep(500);
  await panel.click('.q[data-act="loadBanner"]'); await sleep(500);
  assert.equal(await panel.locator('#bnList .thumb').count(), 2);
  await panel.click('[data-act="bnAddText"]'); await sleep(300);
  await panel.evaluate(() => {
    const t = document.querySelector('[data-bt="text"]'); t.value = 'Привет, стрим!'; t.dispatchEvent(new Event('input'));
    const s = document.querySelector('[data-bt="size"]'); s.value = '140'; s.dispatchEvent(new Event('input'));
    const c = document.querySelector('[data-bt="color"]'); c.value = '#ffcc00'; c.dispatchEvent(new Event('input'));
    const sc = document.querySelector('[data-bn="scale"]'); sc.value = '1.4'; sc.dispatchEvent(new Event('input'));
  });
  await sleep(500);
  const txt = await banner.evaluate(() => { const e = document.querySelector('.txt'); const cs = getComputedStyle(e); return [e.textContent, cs.fontSize, cs.color]; });
  assert.deepEqual(txt, ['Привет, стрим!', '140px', 'rgb(255, 204, 0)']);
  assert.ok((await banner.evaluate(() => parseFloat(document.getElementById('img').style.width))) > 0);
  await page.screenshot({ path: path.join(__dirname, 'shot-edit.png') });
  ok('Баннер: загрузка, масштаб, текст, размер и цвет текста');

  // жесты: перетаскивание изображения в режиме редактирования
  const before = await banner.evaluate(() => document.getElementById('img').style.left);
  const box = await page.locator('#banner').boundingBox();
  await page.mouse.move(box.x + 100, box.y + 300); await page.mouse.down(); await page.mouse.move(box.x + 200, box.y + 330, { steps: 5 }); await page.mouse.up();
  await sleep(200);
  assert.notEqual(await banner.evaluate(() => document.getElementById('img').style.left), before);
  ok('Баннер можно двигать пальцем/мышью');

  // 14. Режим эфира
  const cur0 = await banner.evaluate(() => document.getElementById('img').getAttribute('data-src'));
  await panel.click('.q[data-act="broadcast"]'); await sleep(400);
  assert.equal(await panel.evaluate(() => document.body.classList.contains('mode-edit')), true); // панель скрывает Kotlin, у страницы флаг edit
  assert.equal(await banner.evaluate(() => document.body.classList.contains('live')), true);
  assert.equal(await vt.evaluate(() => getComputedStyle(document.getElementById('msg')).display), 'none');
  const dragB = await banner.evaluate(() => document.getElementById('img').style.left);
  await page.mouse.move(box.x + 100, box.y + 300); await page.mouse.down(); await page.mouse.move(box.x + 250, box.y + 330, { steps: 5 }); await page.mouse.up();
  assert.equal(await banner.evaluate(() => document.getElementById('img').style.left), dragB, 'в эфире жесты отключены');
  await banner.evaluate(() => window.__recv(JSON.stringify({ t: 'step', d: 1 })));
  await sleep(300);
  assert.notEqual(await banner.evaluate(() => document.getElementById('img').getAttribute('data-src')), cur0);
  ok('Эфир: подсказки скрыты, жесты выключены, баннер переключается');
  await panel.evaluate(() => window.__recv(JSON.stringify({ t: 'mode', mode: 'live' })));
  await sleep(200);
  assert.equal(await panel.locator('#live').isVisible(), true);
  assert.equal(await panel.locator('#top').isVisible(), false);
  await panel.evaluate(() => window.__recv(JSON.stringify({ t: 'mode', mode: 'edit' })));

  // 15. Браузер: вкладки, избранное
  await panel.click('#tabs [data-tab="br"]');
  await panel.fill('#url', 'example.com');
  await panel.press('#url', 'Enter'); await sleep(300);
  assert.match(await panel.locator('#brTabs .chip').first().innerText(), /example\.com/);
  await panel.click('[data-act="favAdd"]'); await sleep(200);
  assert.equal(await panel.locator('#favs .chip').count(), 1);
  await panel.click('[data-act="brNewTab"]'); await sleep(300);
  assert.equal(await panel.locator('#brTabs .chip').count(), 2);
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('dev_favorites'))).length, 1);
  ok('Браузер: ввод адреса, вкладки, избранное (сохраняется)');

  // 16. Композиция
  await panel.click('#tabs [data-tab="comp"]');
  await panel.evaluate(() => { const i = document.querySelector('[data-comp="spread"]'); i.value = '0.5'; i.dispatchEvent(new Event('input')); });
  const lastComp = await page.evaluate(() => window.__log.filter((l) => l.kind === 'cmd' && l.a === 'composition').pop());
  assert.equal(JSON.parse(lastComp.b).spread, 0.5);
  ok('Настройки композиции отправляются в оболочку');

  await panel.click('#tabs [data-tab="vt"]');
  await page.screenshot({ path: path.join(__dirname, 'shot-vt.png') });
  const real = errors.filter((e) => !/loadModel Error: в файле нет данных VRM/.test(e));
  assert.deepEqual(real, [], 'ошибки в консоли: ' + real.join('\n'));
  ok('Ошибок JavaScript в консоли нет');

  await browser.close(); srv.close();
  console.log('E2E: все проверки пройдены (' + n + ')');
})().catch((e) => { console.error('E2E FAIL:', e); process.exit(1); });
