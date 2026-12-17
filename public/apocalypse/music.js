/* APOCALYPSE ZERO · menú de músicas.
   Las canciones NO viajan dentro del APK: se descargan del servidor la primera vez,
   se guardan en caché del navegador y después se reproducen sin conexión.
   Lista de canciones: music/manifest.json en window.AZ_MUSIC_BASE. */
(function () {
  'use strict';
  const BASE = window.AZ_MUSIC_BASE || 'https://zombi-servidor.onrender.com/music/';
  const CACHE = 'az-music-v1';
  const $ = (id) => document.getElementById(id);

  let tracks = [];           // { id, title, file, ok }
  let urls = {};             // id -> blob/URL reproducible
  let idx = -1;
  let loaded = false;
  let busy = false;
  const audio = new Audio();
  audio.preload = 'auto';
  audio.addEventListener('ended', () => next());
  audio.addEventListener('error', () => { setStatus('No se pudo reproducir esta canción.'); });

  function setStatus(t) { $('musicStatus').textContent = t; }
  function setBar(pct, label) {
    $('musicBarWrap').hidden = pct == null;
    $('musicBar').style.width = (pct || 0) + '%';
    if (label) $('musicBarTxt').textContent = label;
  }
  function vol() {
    const A = window.AZAudio;
    if (!A) return 0.5;
    return (A.get('muted') || !A.get('enabled')) ? 0 : A.get('master') * A.get('music');
  }

  // Descarga todas las canciones con barra de progreso; cada archivo se guarda en caché
  async function downloadAll() {
    if (busy) return;
    busy = true;
    try {
      setBar(0, 'descargando archivos... 0%');
      let res;
      try { res = await fetch(BASE + 'manifest.json', { cache: 'no-cache' }); } catch (e) { res = null; }
      if (!res || !res.ok) {
        setBar(null);
        setStatus('No hay conexión con el servidor de música. Vuelve a intentarlo con internet.');
        busy = false;
        return;
      }
      const man = await res.json();
      tracks = (man.tracks || []).map((t) => ({ id: t.id, title: t.title, file: t.file, ok: false }));
      const n = tracks.length || 1;
      let cache = null;
      try { cache = await caches.open(CACHE); } catch (e) { cache = null; }

      for (let i = 0; i < tracks.length; i++) {
        const t = tracks[i];
        const url = BASE + encodeURIComponent(t.file);
        let blob = null;
        try {
          const hit = cache && await cache.match(url);
          if (hit) blob = await hit.blob();
          else {
            const r = await fetch(url);
            if (!r.ok) throw new Error('HTTP ' + r.status);
            const total = Number(r.headers.get('content-length')) || 0;
            const reader = r.body.getReader();
            const parts = [];
            let got = 0;
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              parts.push(value); got += value.length;
              const frac = total ? got / total : 0;
              const pct = Math.round(((i + frac) / n) * 100);
              setBar(pct, 'descargando archivos... ' + pct + '%');
            }
            blob = new Blob(parts, { type: r.headers.get('content-type') || 'audio/webm' });
            if (cache) { try { await cache.put(url, new Response(blob.slice(0, blob.size, blob.type), { headers: { 'content-type': blob.type } })); } catch (e) { /* sin espacio: se reproduce igual */ } }
          }
          urls[t.id] = URL.createObjectURL(blob);
          t.ok = true;
        } catch (e) {
          t.ok = false; // archivo que falta en el servidor: se omite
        }
        const pct = Math.round(((i + 1) / n) * 100);
        setBar(pct, 'descargando archivos... ' + pct + '%');
        renderList();
      }
      loaded = true;
      const okCount = tracks.filter((t) => t.ok).length;
      setBar(null);
      setStatus(okCount ? okCount + ' canciones listas. Sin conexión también funcionan.' : 'El servidor no tiene canciones todavía.');
    } finally {
      busy = false;
    }
  }

  function renderList() {
    const box = $('musicList');
    box.textContent = '';
    if (!tracks.length) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'Sin canciones todavía.';
      box.appendChild(p);
      return;
    }
    tracks.forEach((t, i) => {
      const b = document.createElement('button');
      b.className = 'mus-track' + (i === idx ? ' on' : '');
      b.disabled = !t.ok;
      b.textContent = (i + 1) + '. ' + t.title + (t.ok ? '' : ' (no disponible)');
      b.addEventListener('click', () => play(i));
      box.appendChild(b);
    });
    $('musicNow').textContent = idx >= 0 && tracks[idx] ? tracks[idx].title : 'Ninguna canción';
    $('musicPlay').textContent = audio.paused || idx < 0 ? '▶' : '❚❚';
  }

  function play(i) {
    if (i < 0 || i >= tracks.length) return;
    const t = tracks[i];
    if (!t.ok || !urls[t.id]) { setStatus('Esta canción no está disponible.'); return; }
    idx = i;
    audio.src = urls[t.id];
    audio.volume = vol();
    audio.play().catch(() => setStatus('Toca ▶ para reproducir.'));
    if (window.AZAudio) window.AZAudio.ambient(false);
    renderList();
  }
  function next() {
    if (!tracks.length) return;
    for (let k = 1; k <= tracks.length; k++) {
      const j = (idx + k) % tracks.length;
      if (tracks[j].ok) { play(j); return; }
    }
  }
  function prev() {
    if (!tracks.length) return;
    for (let k = 1; k <= tracks.length; k++) {
      const j = (idx - k + tracks.length * 2) % tracks.length;
      if (tracks[j].ok) { play(j); return; }
    }
  }
  function toggle() {
    if (idx < 0) { next(); return; }
    if (audio.paused) { audio.volume = vol(); audio.play().catch(() => {}); if (window.AZAudio) window.AZAudio.ambient(false); }
    else { audio.pause(); if (window.AZAudio) window.AZAudio.ambient(true); }
    renderList();
  }

  audio.addEventListener('pause', () => renderList());
  audio.addEventListener('play', () => renderList());

  $('musicPlay').addEventListener('click', toggle);
  $('musicNext').addEventListener('click', next);
  $('musicPrev').addEventListener('click', prev);
  $('musicStop').addEventListener('click', () => {
    audio.pause(); idx = -1; audio.removeAttribute('src');
    if (window.AZAudio) window.AZAudio.ambient(true);
    renderList();
  });

  // Abrir el menú: descarga la primera vez, después sólo muestra la lista
  document.querySelectorAll('[data-ui="music"]').forEach((b) => {
    b.addEventListener('click', () => {
      document.querySelectorAll('#music').forEach((p) => p.classList.add('open'));
      if (!loaded && !busy) downloadAll();
      else renderList();
    });
  });
  $('musicClose').addEventListener('click', () => $('music').classList.remove('open'));
  $('musicRetry').addEventListener('click', () => { loaded = false; downloadAll(); });

  window.AZMusic = { play, next, prev, toggle, get tracks() { return tracks; } };
})();
