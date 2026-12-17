/* APOCALYPSE ZERO · capa de interfaz: lobby, personajes, eventos y configuración.
   Usa window.AZGame (puente de game.js) y window.AZAudio (audio.js). */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const G = () => window.AZGame;
  const A = () => window.AZAudio;
  const sfx = (n) => { if (A()) A().play(n); };
  const make = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  // ---------- sonido de botones ----------
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('button');
    if (!b || b.disabled || b.closest('#hud')) return;
    if (b.classList.contains('ff-play')) sfx('confirm');
    else if (b.dataset.go === 'menu' || b.hasAttribute('data-close-shop') || b.hasAttribute('data-close-inv') || b.dataset.ui === 'close') sfx('back');
    else if (b.dataset.go || b.dataset.ui || b.hasAttribute('data-inv-menu') || b.hasAttribute('data-open-friends') || b.hasAttribute('data-open-profile') || b.hasAttribute('data-rank')) sfx('open');
    else sfx('click');
  });

  // ---------- lobby ----------
  const MODE_NOTE = {
    solo: 'Sobrevive solo en la ciudad. Tu progreso se guarda en este dispositivo.',
    multi: 'Entra a una sala pública o crea la tuya. Requiere conexión.',
  };
  let mode = 'solo';
  document.querySelectorAll('[data-mode]').forEach((b) => {
    b.addEventListener('click', () => {
      mode = b.dataset.mode;
      document.querySelectorAll('[data-mode]').forEach((x) => {
        const on = x === b;
        x.classList.toggle('on', on);
        x.setAttribute('aria-selected', String(on));
      });
      $('ffModeNote').textContent = MODE_NOTE[mode];
    });
  });
  document.querySelector('[data-ui="play"]').addEventListener('click', () => {
    // Reutiliza los botones reales del juego según el modo elegido
    if (mode === 'multi') document.querySelector('[data-mp-open]').click();
    else document.querySelector('[data-flow-start]').click();
  });
  document.querySelector('[data-ui="shop"]').addEventListener('click', () => {
    if (G()) G().openShop('menu');
  });

  function refreshCoins() {
    if (G()) $('ffCoins').textContent = String(G().progress.coins | 0);
  }
  setInterval(() => { if ($('menu').classList.contains('open')) refreshCoins(); }, 400);

  // ---------- ventanas simples (personajes, eventos) ----------
  function openPanel(id) {
    document.querySelectorAll('#chars, #events').forEach((p) => p.classList.toggle('open', p.id === id));
  }
  function closePanels() {
    document.querySelectorAll('#chars, #events').forEach((p) => p.classList.remove('open'));
  }
  document.querySelectorAll('[data-ui="close"]').forEach((b) => {
    b.addEventListener('click', closePanels);
  });

  // Personajes
  function markChar() {
    const cur = G() ? G().config.character || 'hombre' : 'hombre';
    document.querySelectorAll('.ff-card[data-char]').forEach((c) => {
      const on = c.dataset.char === cur;
      c.classList.toggle('on', on);
      c.setAttribute('aria-pressed', String(on));
    });
    const sel = $('charSel');
    if (sel) sel.value = cur;
  }
  function setChar(name) {
    if (!G()) return;
    const cfg = G().config;
    cfg.character = name;
    G().saveConfig();
    G().buildPlayerModel(name);
    markChar();
  }
  document.querySelectorAll('.ff-card[data-char]').forEach((c) => {
    c.addEventListener('click', () => setChar(c.dataset.char));
  });
  document.querySelector('[data-ui="chars"]').addEventListener('click', () => { markChar(); openPanel('chars'); });

  // Eventos y misiones (datos reales de game.js)
  function renderEvents() {
    const box = $('evList');
    box.textContent = '';
    if (!G()) return;
    const P = G().progress;
    for (const m of G().MISSIONS) {
      const cur = Math.min(m.get(), m.goal);
      const done = !!P.done[m.id];
      const item = make('div', 'ff-item');
      const top = make('div', 'ff-item-top');
      top.appendChild(make('b', '', m.text));
      top.appendChild(make('span', '', done ? 'Completada' : cur + ' / ' + m.goal));
      const bar = make('div', 'ff-bar');
      const fill = make('i');
      fill.style.width = Math.round((cur / m.goal) * 100) + '%';
      bar.appendChild(fill);
      item.append(top, bar);
      box.appendChild(item);
    }
  }
  document.querySelector('[data-ui="events"]').addEventListener('click', () => { renderEvents(); openPanel('events'); });

  // ---------- configuración ----------
  const cfg = () => G().config;
  const save = () => G().saveConfig();
  const msg = (t) => { $('cfgMsg').textContent = t; };

  function bindCheck(id, get, set) {
    const el = $(id);
    el.addEventListener('change', () => { set(el.checked); save(); });
    el._refresh = () => { el.checked = !!get(); };
  }
  function bindRange(id, key) {
    const el = $(id);
    el.addEventListener('input', () => { A().set(key, Number(el.value)); });
    el._refresh = () => { el.value = String(A().get(key)); };
  }

  bindCheck('invertY', () => cfg().invertY, (v) => { cfg().invertY = v; });
  bindCheck('toastsOn', () => cfg().toasts !== false, (v) => { cfg().toasts = v; });
  bindCheck('wakeOn', () => cfg().wake, (v) => { cfg().wake = v; applyWake(); });
  bindCheck('fpsShow', () => cfg().fps, (v) => { cfg().fps = v; });

  const aEn = $('aEnabled');
  aEn.addEventListener('change', () => A().set('enabled', aEn.checked));
  const aMu = $('aMute');
  aMu.addEventListener('change', () => A().set('muted', aMu.checked));
  bindRange('aMaster', 'master');
  bindRange('aSfx', 'sfx');
  bindRange('aMusic', 'music');
  bindRange('aSpecial', 'special');
  $('aPrev').addEventListener('click', () => { if (A()) { A().set('enabled', true); A().play('special'); } aEn.checked = true; });

  // Pantalla completa
  function fsRefresh() {
    $('fsBtn').textContent = document.fullscreenElement ? 'SALIR DE PANTALLA COMPLETA' : 'PANTALLA COMPLETA';
  }
  $('fsBtn').addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
      else msg('Este navegador no permite pantalla completa. Añade la app a la pantalla de inicio.');
    } catch (e) { msg('Pantalla completa no disponible en este dispositivo.'); }
    fsRefresh();
  });
  document.addEventListener('fullscreenchange', fsRefresh);

  // Mantener la pantalla encendida (Screen Wake Lock)
  let wakeLock = null;
  async function applyWake() {
    try {
      if (cfg().wake && 'wakeLock' in navigator) {
        wakeLock = await navigator.wakeLock.request('screen');
      } else {
        if (wakeLock) await wakeLock.release();
        wakeLock = null;
      }
    } catch (e) { wakeLock = null; if (cfg().wake) msg('Mantener encendida no está disponible en este navegador.'); }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && cfg().wake) applyWake(); });

  // Contador de FPS
  let fpsTimer = 0;
  function fpsTick() {
    const out = $('fpsOut');
    if (!G() || !cfg().fps) { out.textContent = ''; return; }
    out.textContent = 'FPS: ' + Math.round(G().fps());
  }
  fpsTimer = setInterval(fpsTick, 500);

  $('replayIntro').addEventListener('click', () => {
    if (G()) G().replayIntro();
  });

  let resetArmed = 0;
  $('resetCfg').addEventListener('click', () => {
    const c = cfg();
    Object.assign(c, { sens: 1, invertY: false, toasts: true, fps: false, wake: false });
    save();
    A().reset();
    applyWake();
    refreshControls();
    msg('Ajustes restablecidos. Calidad y personaje no cambian.');
  });
  $('resetProg').addEventListener('click', () => {
    const b = $('resetProg');
    if (Date.now() - resetArmed > 3000) {
      resetArmed = Date.now();
      b.textContent = 'TOCA OTRA VEZ PARA CONFIRMAR';
      msg('Se borrarán monedas, misiones y estadísticas.');
      return;
    }
    resetArmed = 0;
    b.textContent = 'BORRAR PROGRESO';
    if (G()) { G().resetProgress(); refreshCoins(); }
    msg('Progreso borrado.');
  });

  function refreshControls() {
    document.querySelectorAll('#config input[type="checkbox"], #config input[type="range"]').forEach((el) => {
      if (el._refresh) el._refresh();
    });
    aEn.checked = !!A().get('enabled');
    aMu.checked = !!A().get('muted');
    fsRefresh();
  }
  document.querySelector('[data-go="config"]').addEventListener('click', () => { refreshControls(); msg(''); });

  // ---------- arranque ----------
  function init() {
    if (!G() || !A()) return;
    markChar();
    refreshCoins();
    refreshControls();
    fpsTick();
    applyWake();
  }
  init();
})();

/* ---------- solo horizontal: pide girar a apaisado en el primer toque ---------- */
(function () {
  'use strict';
  async function lockLandscape() {
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen().catch(() => {});
      }
      if (screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape');
    } catch (e) { /* el navegador no permite bloquear: queda el aviso "Gira tu teléfono" */ }
  }
  document.addEventListener('pointerdown', lockLandscape, { passive: true });
})();
