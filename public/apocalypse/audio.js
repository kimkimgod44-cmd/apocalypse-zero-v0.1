/* APOCALYPSE ZERO · audio sintetizado con WebAudio (sin archivos externos).
   Se activa con el primer toque del jugador (política de los navegadores móviles). */
(function () {
  'use strict';
  const KEY = 'apocalypse-zero:audio';
  const S = { enabled: true, muted: false, master: 0.8, sfx: 0.9, music: 0.45, special: 0.8 };
  try { Object.assign(S, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { /* sin almacenamiento */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* ignorar */ } };

  let ctx = null, master = null, buses = {}, noiseBuf = null;
  let droneNodes = null, mood = 'menu', heartTimer = 0, ambGain = null;

  function ensure() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC(); } catch (e) { return null; }
    master = ctx.createGain();
    master.connect(ctx.destination);
    for (const k of ['sfx', 'music', 'special']) {
      buses[k] = ctx.createGain();
      buses[k].connect(master);
    }
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    ambGain = ctx.createGain();
    ambGain.gain.value = 1;
    ambGain.connect(buses.music);
    applyVolumes();
    return ctx;
  }

  function applyVolumes() {
    if (!ctx) return;
    const t = ctx.currentTime;
    master.gain.setTargetAtTime(S.enabled && !S.muted ? S.master : 0, t, 0.05);
    buses.sfx.gain.setTargetAtTime(S.sfx, t, 0.05);
    buses.music.gain.setTargetAtTime(S.music, t, 0.05);
    buses.special.gain.setTargetAtTime(S.special, t, 0.05);
  }

  // Un tono con envolvente exponencial y barrido de frecuencia opcional
  function tone(bus, type, f0, dur, vol, f1, delay) {
    const t = ctx.currentTime + (delay || 0);
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(bus);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  // Ruido filtrado (golpes, viento, deslizamientos)
  function noise(bus, dur, vol, ftype, f0, f1, delay) {
    const t = ctx.currentTime + (delay || 0);
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const flt = ctx.createBiquadFilter();
    flt.type = ftype;
    flt.frequency.setValueAtTime(f0, t);
    if (f1) flt.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.02, dur / 4));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(flt).connect(g).connect(bus);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.05);
  }

  const SFX = {
    click: (b) => tone(b, 'square', 880, 0.05, 0.05, 660),
    select: (b) => tone(b, 'triangle', 520, 0.08, 0.09, 780),
    back: (b) => tone(b, 'triangle', 440, 0.1, 0.08, 300),
    open: (b) => { noise(b, 0.22, 0.06, 'bandpass', 500, 2400); tone(b, 'sine', 220, 0.2, 0.07, 440); },
    close: (b) => { noise(b, 0.18, 0.05, 'bandpass', 2000, 400); tone(b, 'sine', 440, 0.15, 0.05, 220); },
    confirm: (b) => { tone(b, 'triangle', 660, 0.12, 0.09); tone(b, 'triangle', 990, 0.16, 0.09, null, 0.09); },
    cancel: (b) => tone(b, 'square', 300, 0.16, 0.05, 150),
    notify: (b) => { tone(b, 'sine', 1046, 0.1, 0.07); tone(b, 'sine', 1318, 0.14, 0.07, null, 0.1); },
    unlock: (b) => { [523, 659, 784, 1046].forEach((f, i) => tone(b, 'triangle', f, 0.18, 0.08, null, i * 0.07)); },
    transition: (b) => noise(b, 0.45, 0.09, 'lowpass', 300, 2200),
    loading: (b) => noise(b, 0.03, 0.03, 'highpass', 3000),
    swing: (b) => noise(b, 0.15, 0.12, 'highpass', 1800, 600),
    hit: (b) => { noise(b, 0.14, 0.18, 'lowpass', 900, 200); tone(b, 'sine', 140, 0.12, 0.2, 60); },
    hurt: (b) => tone(b, 'sawtooth', 180, 0.25, 0.1, 90),
    pickup: (b) => tone(b, 'sine', 700, 0.1, 0.08, 1400),
    buy: (b) => { tone(b, 'sine', 880, 0.08, 0.08); tone(b, 'sine', 1320, 0.1, 0.08, null, 0.07); },
    talk: (b) => tone(b, 'triangle', 300 + Math.random() * 80, 0.06, 0.05),
    death: (b) => { tone(b, 'sawtooth', 150, 0.9, 0.12, 30); noise(b, 0.9, 0.1, 'lowpass', 600, 80); },
    special: (b) => { tone(b, 'sine', 110, 0.5, 0.25, 55); tone(b, 'sine', 880, 0.6, 0.05, 440, 0.05); },
  };

  function play(name) {
    if (!S.enabled || S.muted) return;
    if (!ensure()) return;
    if (ctx.state === 'suspended') ctx.resume();
    const fn = SFX[name] || SFX.click;
    const bus = name === 'special' || name === 'death' ? buses.special : buses.sfx;
    try { fn(bus); } catch (e) { /* ignorar fallos de audio */ }
  }

  // Ambiente: dron grave con filtro que respira; en partida, latidos
  function startDrone() {
    if (droneNodes || !ensure()) return;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 260; f.Q.value = 6;
    const g = ctx.createGain(); g.gain.value = 0.5;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
    const lfoG = ctx.createGain(); lfoG.gain.value = 140;
    lfo.connect(lfoG).connect(f.frequency);
    const o1 = ctx.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 55;
    const o2 = ctx.createOscillator(); o2.type = 'sawtooth'; o2.frequency.value = 55.7;
    o1.connect(f); o2.connect(f);
    f.connect(g).connect(ambGain);
    o1.start(); o2.start(); lfo.start();
    droneNodes = [o1, o2, lfo];
  }
  function heartbeat() {
    if (!ctx || mood !== 'run' || !S.enabled) return;
    tone(buses.music, 'sine', 62, 0.22, 0.5, 40);
    tone(buses.music, 'sine', 58, 0.18, 0.35, 38, 0.22);
  }
  function mood_(m) {
    mood = m;
    clearInterval(heartTimer);
    if (m === 'run') heartTimer = setInterval(heartbeat, 1300);
  }
  // La música sólo arranca tras un gesto del jugador
  function unlock() {
    if (!ensure()) return;
    if (ctx.state === 'suspended') ctx.resume();
    if (S.enabled) startDrone();
  }
  const onGesture = () => { unlock(); };
  document.addEventListener('pointerdown', onGesture, { passive: true });
  document.addEventListener('keydown', onGesture);

  window.AZAudio = {
    play,
    mood: mood_,
    unlock,
    get: (k) => S[k],
    set(k, v) {
      S[k] = v; save(); applyVolumes();
      if (k === 'enabled' && v) unlock();
    },
    reset() {
      Object.assign(S, { enabled: true, muted: false, master: 0.8, sfx: 0.9, music: 0.45, special: 0.8 });
      save(); applyVolumes();
    },
    names: () => Object.keys(SFX),
    // baja el ambiente cuando suena una canción del menú de músicas
    ambient(on) { if (ctx && ambGain) ambGain.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.4); },
  };
})();
