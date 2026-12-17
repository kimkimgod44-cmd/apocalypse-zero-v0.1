/* APOCALYPSE ZERO · versión jugable 0.1 (cliente Babylon.js)
   Partida local: sin cuentas ni multijugador todavía (pendientes). */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  const CONFIG_KEY = 'apocalypse-zero:config';

  // ---------- configuración ----------
  function detectQuality() {
    const mem = navigator.deviceMemory || 4;
    const cores = navigator.hardwareConcurrency || 4;
    if (mem <= 3 || cores <= 4) return 'low';
    if (mem <= 4) return 'medium';
    return 'high';
  }
  const config = { quality: detectQuality(), sens: 1 };
  try { Object.assign(config, JSON.parse(localStorage.getItem(CONFIG_KEY) || '{}')); } catch (e) { /* sin almacenamiento */ }
  const saveConfig = () => { try { localStorage.setItem(CONFIG_KEY, JSON.stringify(config)); } catch (e) { /* ignorar */ } };

  // ---------- motor y escena ----------
  const canvas = $('scene');
  const engine = new BABYLON.Engine(canvas, config.quality !== 'low', { stencil: false, preserveDrawingBuffer: false, alpha: true, premultipliedAlpha: false }, true);
  engine.setHardwareScalingLevel({ low: 1.6, medium: 1.25, high: 1 }[config.quality] || 1.25);

  const scene = new BABYLON.Scene(engine);
  scene.clearColor = new BABYLON.Color4(0, 0, 0, 0);
  scene.fogMode = BABYLON.Scene.FOGMODE_EXP2;
  scene.fogDensity = config.quality === 'low' ? 0.02 : 0.012;
  scene.fogColor = new BABYLON.Color3(0.04, 0.04, 0.05);

  const hemi = new BABYLON.HemisphericLight('hemi', new BABYLON.Vector3(0, 1, 0), scene);
  hemi.intensity = 0.7;
  hemi.groundColor = new BABYLON.Color3(0.08, 0.08, 0.09);
  const sun = new BABYLON.DirectionalLight('sun', new BABYLON.Vector3(-0.5, -1, -0.35), scene);
  sun.position = new BABYLON.Vector3(60, 90, 40);
  sun.intensity = 0.9;
  // linterna que sigue al personaje (solo en calidad media y alta)
  const torch = new BABYLON.PointLight('torch', new BABYLON.Vector3(0, 2, 0), scene);
  torch.intensity = config.quality === 'low' ? 0 : 0.6;
  torch.range = 16;

  let shadows = null;
  if (config.quality !== 'low') {
    shadows = new BABYLON.ShadowGenerator(config.quality === 'high' ? 1024 : 512, sun);
    shadows.bias = 0.002;
  }
  const cast = (mesh) => {
    if (shadows) shadows.addShadowCaster(mesh);
    mesh.receiveShadows = true;
    return mesh;
  };

  function pbr(name, rgb, rough, metal) {
    const m = new BABYLON.PBRMaterial(name, scene);
    m.albedoColor = new BABYLON.Color3(rgb[0], rgb[1], rgb[2]);
    m.roughness = rough;
    m.metallic = metal || 0;
    return m;
  }
  const M = {
    ground: pbr('ground', [0.09, 0.09, 0.09], 0.98),
    road: pbr('road', [0.05, 0.05, 0.055], 0.9),
    concrete: pbr('concrete', [0.32, 0.31, 0.3], 0.85),
    brick: pbr('brick', [0.22, 0.16, 0.14], 0.9),
    car: pbr('car', [0.18, 0.14, 0.14], 0.5, 0.3),
    bark: pbr('bark', [0.14, 0.1, 0.07], 0.95),
    leaves: pbr('leaves', [0.07, 0.12, 0.07], 0.9),
    skin: pbr('skin', [0.55, 0.5, 0.45], 0.6),
    cloth: pbr('cloth', [0.16, 0.16, 0.18], 0.8),
    pants: pbr('pants', [0.1, 0.1, 0.12], 0.85),
    wood: pbr('wood', [0.35, 0.25, 0.15], 0.7),
    pickup: pbr('pickup', [0.8, 0.8, 0.8], 0.35, 0.2),
  };
  M.pickup.emissiveColor = new BABYLON.Color3(0.25, 0.25, 0.25);
  const RED = new BABYLON.Color3(0.5, 0, 0);
  const NONE = new BABYLON.Color3(0, 0, 0);

  // Generador determinista: el mapa es igual en todos los dispositivos.
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const rr = (a, b) => a + rnd() * (b - a);

  // ---------- colisiones (cajas alineadas a los ejes) ----------
  const colliders = [];
  function addCollider(x, z, w, d) {
    colliders.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 });
  }
  function blocked(x, z, r) {
    for (const b of colliders) {
      if (x > b.x0 - r && x < b.x1 + r && z > b.z0 - r && z < b.z1 + r) return true;
    }
    return false;
  }
  function pushOut(x, z, r) {
    for (const b of colliders) {
      const cx = clamp(x, b.x0, b.x1);
      const cz = clamp(z, b.z0, b.z1);
      const dx = x - cx, dz = z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2), k = (r - d) / d;
        x += dx * k; z += dz * k;
      } else {
        // el centro está dentro de la caja: sacarlo por el lado más cercano
        const opts = [[b.x0 - r - x, 0], [b.x1 + r - x, 0], [0, b.z0 - r - z], [0, b.z1 + r - z]];
        let best = opts[0];
        for (const o of opts) if (Math.abs(o[0]) + Math.abs(o[1]) < Math.abs(best[0]) + Math.abs(best[1])) best = o;
        x += best[0]; z += best[1];
      }
    }
    return [x, z];
  }

  // ---------- mundo: suelo, calles, edificios, árboles, restos de coches ----------
  const WORLD = 145;
  const BLOCK = 34;
  const ground = BABYLON.MeshBuilder.CreateGround('ground', { width: WORLD * 2, height: WORLD * 2 }, scene);
  ground.material = M.ground;
  ground.receiveShadows = true;

  // calles: centradas en 34·k + 17, anchura 14
  const onRoad = (v) => { const u = (((v - 17) % BLOCK) + BLOCK) % BLOCK; return Math.min(u, BLOCK - u) < 8; };
  for (let k = -5; k <= 4; k++) {
    const c = k * BLOCK + 17;
    const a = BABYLON.MeshBuilder.CreatePlane('roadX', { width: 14, height: WORLD * 2 }, scene);
    a.rotation.x = Math.PI / 2; a.position.set(c, 0.02, 0); a.material = M.road; a.receiveShadows = true;
    const b = BABYLON.MeshBuilder.CreatePlane('roadZ', { width: WORLD * 2, height: 14 }, scene);
    b.rotation.x = Math.PI / 2; b.position.set(0, 0.02, c); b.material = M.road; b.receiveShadows = true;
  }

  // manzanas con edificios (la manzana central queda libre: plaza de aparición)
  for (let i = -3; i <= 3; i++) {
    for (let j = -3; j <= 3; j++) {
      if (i === 0 && j === 0) continue;
      if (rnd() < 0.22) continue; // solar vacío
      const w = rr(12, 19), d = rr(12, 19), h = rr(8, 26);
      const x = i * BLOCK + rr(-2, 2), z = j * BLOCK + rr(-2, 2);
      const b = BABYLON.MeshBuilder.CreateBox('bld', { width: w, height: h, depth: d }, scene);
      b.position.set(x, h / 2, z);
      b.material = rnd() < 0.5 ? M.concrete : M.brick;
      cast(b);
      addCollider(x, z, w, d);
    }
  }

  // restos de coches en las calles
  for (let n = 0; n < 8; n++) {
    const x = (Math.floor(rr(-5, 5)) * BLOCK) + 17, z = rr(-120, 120);
    const car = BABYLON.MeshBuilder.CreateBox('car', { width: 2.2, height: 1.5, depth: 4.4 }, scene);
    car.position.set(x, 0.75, z);
    car.rotation.y = rnd() < 0.5 ? 0 : Math.PI / 2;
    car.material = M.car;
    cast(car);
    addCollider(x, z, car.rotation.y ? 4.4 : 2.2, car.rotation.y ? 2.2 : 4.4);
  }

  // árboles y arbustos fuera de las calles
  for (let n = 0; n < 130; n++) {
    const x = rr(-140, 140), z = rr(-140, 140);
    if (onRoad(x) || onRoad(z) || Math.hypot(x, z) < 10 || blocked(x, z, 1.5)) continue;
    const trunk = BABYLON.MeshBuilder.CreateCylinder('trunk', { height: 4.5, diameter: 0.45, tessellation: 6 }, scene);
    trunk.position.set(x, 2.25, z); trunk.material = M.bark; cast(trunk);
    const crown = BABYLON.MeshBuilder.CreateSphere('crown', { diameter: rr(3, 4.5), segments: 6 }, scene);
    crown.position.set(x, 5, z); crown.scaling.y = 0.8; crown.material = M.leaves; cast(crown);
    addCollider(x, z, 0.5, 0.5);
  }

  const cityMeshes = scene.meshes.slice(); // todo lo construido hasta aquí es la ciudad

  // ---------- personajes (esqueleto simple con articulaciones) ----------
  function part(parent, name, w, h, d, mat, x, y, z) {
    const m = BABYLON.MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
    m.parent = parent; m.material = mat; m.position.set(x, y, z);
    return cast(m);
  }
  function buildHuman(name, mats) {
    const root = new BABYLON.TransformNode(name, scene);
    part(root, name + '-torso', 0.52, 0.72, 0.3, mats.cloth, 0, 1.2, 0);
    const head = BABYLON.MeshBuilder.CreateSphere(name + '-head', { diameter: 0.28, segments: 8 }, scene);
    head.parent = root; head.material = mats.skin; head.position.set(0, 1.7, 0); cast(head);
    const limb = (x, y, len, mat) => {
      const pivot = new BABYLON.TransformNode(name + '-pivot', scene);
      pivot.parent = root; pivot.position.set(x, y, 0);
      part(pivot, name + '-limb', 0.18, len, 0.18, mat, 0, -len / 2, 0);
      return pivot;
    };
    const h = {
      root,
      legL: limb(-0.13, 0.8, 0.8, mats.pants),
      legR: limb(0.13, 0.8, 0.8, mats.pants),
      armL: limb(-0.36, 1.5, 0.62, mats.arm || mats.cloth),
      armR: limb(0.36, 1.5, 0.62, mats.arm || mats.cloth),
    };
    return h;
  }
  function animateHuman(h, t, amp, armsUp) {
    h.legL.rotation.x = Math.sin(t) * amp;
    h.legR.rotation.x = -Math.sin(t) * amp;
    if (armsUp) {
      h.armL.rotation.x = -1.2; h.armR.rotation.x = -1.2;
    } else {
      h.armL.rotation.x = -Math.sin(t) * amp * 0.8;
      h.armR.rotation.x = Math.sin(t) * amp * 0.8;
    }
  }

  // ---------- objetos ----------
  const ITEMS = {
    bat: { name: 'Bate de béisbol', cat: 'Armas', w: 1.2, rarity: 'Común', dur: 100, equip: true, dmg: 34 },
    wrench: { name: 'Llave inglesa', cat: 'Herramientas', w: 0.9, rarity: 'Común', dur: 80, equip: true, dmg: 22 },
    water: { name: 'Agua embotellada', cat: 'Bebidas', w: 0.5, rarity: 'Común' },
    food: { name: 'Lata de comida', cat: 'Alimentos', w: 0.4, rarity: 'Común', heal: 5 },
    bandage: { name: 'Vendaje', cat: 'Medicamentos', w: 0.1, rarity: 'Poco común', heal: 25 },
    scrap: { name: 'Chatarra', cat: 'Materiales', w: 1.0, rarity: 'Común' },
    jacket: { name: 'Chaqueta de cuero', cat: 'Ropa', w: 1.5, rarity: 'Raro' },
  };
  const DROPS = ['water', 'food', 'bandage', 'wrench', 'scrap', 'jacket'];
  const MAX_W = 15, MAX_SLOTS = 16;
  let inventory = [{ id: 'bat', qty: 1, dur: 100 }, { id: 'water', qty: 1, dur: null }];
  let equipped = 'bat';
  const invWeight = () => inventory.reduce((s, it) => s + ITEMS[it.id].w * it.qty, 0);
  function addItem(id) {
    const def = ITEMS[id];
    if (invWeight() + def.w > MAX_W) return 'peso';
    const stack = !def.dur && inventory.find((s) => s.id === id);
    if (stack) { stack.qty++; return 'ok'; }
    if (inventory.length >= MAX_SLOTS) return 'espacio';
    inventory.push({ id, qty: 1, dur: def.dur || null });
    return 'ok';
  }
  function removeOne(stack) {
    if (--stack.qty <= 0) inventory.splice(inventory.indexOf(stack), 1);
  }

  const pickups = [];
  function spawnPickup(id) {
    let x, z, tries = 0;
    do { x = rr(-120, 120); z = rr(-120, 120); tries++; } while (blocked(x, z, 1) && tries < 30);
    const mesh = BABYLON.MeshBuilder.CreateBox('pickup', { size: 0.4 }, scene);
    mesh.position.set(x, 0.2, z);
    mesh.material = M.pickup;
    pickups.push({ id, x, z, mesh });
  }

  // ---------- jugador ----------
  const P = { x: 0, z: 12, y: 0, vy: 0, hp: 100, alive: true, grounded: true, crouch: false, scale: 1, t: 0, meleeCd: 0, swing: 0 };
  let yaw = 0, pitch = 0.1, jumpReq = false;
  const human = buildHuman('player', { cloth: M.cloth, pants: M.pants, skin: M.skin, arm: M.cloth });
  const batMesh = BABYLON.MeshBuilder.CreateCylinder('bat', { height: 0.8, diameter: 0.06, tessellation: 6 }, scene);
  batMesh.parent = human.armR; batMesh.position.set(0, -0.6, 0); batMesh.material = M.wood;

  // ---------- zombis ----------
  const zombies = [];
  // Tipos de zombi (esta versión: normal, rápido y resistente)
  const ZTYPES = {
    normal: { hp: 70, spd: 1.7, dmg: 10, scale: 1, color: [0.5, 0.64, 0.4] },
    rapido: { hp: 45, spd: 3.3, dmg: 8, scale: 0.92, color: [0.7, 0.5, 0.36] },
    resistente: { hp: 160, spd: 1.2, dmg: 18, scale: 1.18, color: [0.36, 0.5, 0.36] },
  };
  function pickZType() {
    const r = rnd();
    return r < 0.6 ? 'normal' : r < 0.85 ? 'rapido' : 'resistente';
  }
  const barMat = new BABYLON.StandardMaterial('zbarMat', scene);
  barMat.disableLighting = true;
  barMat.emissiveColor = new BABYLON.Color3(0.85, 0.85, 0.85);
  barMat.backFaceCulling = false;
  function makeZombie() {
    const type = pickZType();
    const def = ZTYPES[type];
    const mat = pbr('zombie-' + type, def.color, 0.7);
    const h = buildHuman('zombie', { cloth: M.cloth, pants: M.pants, skin: mat, arm: mat });
    h.root.scaling.setAll(def.scale);
    const bar = BABYLON.MeshBuilder.CreatePlane('zbar', { width: 0.9, height: 0.09 }, scene);
    bar.parent = h.root;
    bar.position.set(0, 2.05, 0);
    bar.billboardMode = BABYLON.Mesh.BILLBOARDMODE_ALL;
    bar.material = barMat;
    bar.setEnabled(false);
    h.armL.rotation.x = -1.2; h.armR.rotation.x = -1.2;
    const z = { type, def, h, mat, bar, x: 0, z: 0, hp: def.hp, state: 'wander', cool: 0, tx: 0, tz: 0, wt: 0, dead: false, respawn: 0, flash: 0, yaw: 0, anim: 0, home: { x: 0, z: 0 }, alertT: 0 };
    zombies.push(z);
    return z;
  }
  // Sonido: los zombis cercanos al ruido (golpes) se alertan durante unos segundos
  function alertZombies(x, z, radius) {
    for (const zo of zombies) {
      if (zo.dead) continue;
      if (Math.hypot(zo.x - x, zo.z - z) <= radius) { zo.state = 'chase'; zo.alertT = 6; }
    }
  }
  function reviveZombie(z) {
    let x, zz, tries = 0;
    do { x = rr(-130, 130); zz = rr(-130, 130); tries++; }
    while ((Math.hypot(x - P.x, zz - P.z) < 28 || blocked(x, zz, 1)) && tries < 40);
    z.x = x; z.z = zz; z.home = { x, z: zz }; z.tx = x; z.tz = zz; z.wt = 0;
    z.hp = z.def.hp; z.dead = false; z.state = 'wander'; z.cool = 0; z.flash = 0; z.alertT = 0;
    z.h.root.setEnabled(true);
  }
  function updateZombie(z, dt) {
    if (z.dead) {
      z.respawn -= dt;
      if (z.respawn <= 0) reviveZombie(z);
      return;
    }
    const dx = P.x - z.x, dz = P.z - z.z;
    const d = Math.hypot(dx, dz) || 0.001;
    if (z.alertT > 0) z.alertT -= dt;
    if (P.alive && d < 22) z.state = 'chase';
    else if (z.state === 'chase' && d > 34 && z.alertT <= 0) z.state = 'wander';

    let mx = 0, mz = 0, sp = 0;
    if (z.state === 'chase') {
      if (d > 1.3) { mx = dx / d; mz = dz / d; sp = z.def.spd; }
      else {
        z.cool -= dt;
        if (z.cool <= 0 && P.alive) { z.cool = 1.2; hurtPlayer(z.def.dmg, z.x, z.z); }
      }
    } else {
      z.wt -= dt;
      if (z.wt <= 0) {
        z.wt = 2 + rnd() * 3;
        const a = rnd() * Math.PI * 2;
        z.tx = z.home.x + Math.sin(a) * 6; z.tz = z.home.z + Math.cos(a) * 6;
      }
      const wx = z.tx - z.x, wz = z.tz - z.z, wd = Math.hypot(wx, wz);
      if (wd > 0.5) { mx = wx / wd; mz = wz / wd; sp = 0.6; }
    }
    if (sp > 0) {
      const p = pushOut(z.x + mx * sp * dt, z.z + mz * sp * dt, 0.45);
      z.x = clamp(p[0], -WORLD, WORLD); z.z = clamp(p[1], -WORLD, WORLD);
      z.yaw = Math.atan2(mx, mz);
      z.anim += dt * sp * 2;
    }
    z.mat.emissiveColor = z.flash > 0 ? RED : NONE;
    z.flash = Math.max(0, z.flash - dt);
    z.h.root.position.set(z.x, 0, z.z);
    z.h.root.rotation.y = z.yaw;
    z.bar.scaling.x = Math.max(0.01, z.hp / z.def.hp);
    z.bar.setEnabled(z.state === 'chase' || z.flash > 0);
    animateHuman(z.h, z.anim, sp > 0 ? 0.6 : 0, true);
  }
  function killZombie(z) {
    z.dead = true; z.respawn = 20;
    z.h.root.setEnabled(false);
    kills++; score += 100;
    toast('Zombi eliminado');
  }

  // ---------- acciones ----------
  let state = 'menu';
  let camMode = 'third';
  let invReturn = 'menu';
  let hurtFlash = 0;
  let kills = 0, score = 0;
  const joy = { x: 0, y: 0 };
  const input = { run: false };
  const keys = {};

  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => el.classList.remove('show'), 1600);
  }
  let dirTimer = 0;
  function showDir(rel) {
    const el = $('dmgDir');
    el.style.transform = 'rotate(' + (rel * 180) / Math.PI + 'deg)';
    el.classList.add('show');
    clearTimeout(dirTimer);
    dirTimer = setTimeout(() => el.classList.remove('show'), 1200);
  }
  function hurtPlayer(n, fromX, fromZ) {
    if (!P.alive) return;
    P.hp = Math.max(0, P.hp - n);
    hurtFlash = 1;
    if (fromX !== undefined) showDir(Math.atan2(fromX - P.x, fromZ - P.z) - yaw);
    if (P.hp <= 0) { P.alive = false; setState('dead'); }
  }
  function equippedDef() { return inventory.find((s) => s.id === equipped); }

  function attack() {
    if (P.meleeCd > 0 || !P.alive) return;
    P.meleeCd = 0.55;
    P.swing = 0.25;
    alertZombies(P.x, P.z, 25);
    const stack = equippedDef();
    const dmg = stack ? ITEMS[stack.id].dmg : 8;
    if (stack && stack.dur !== null) {
      stack.dur--;
      if (stack.dur <= 0) {
        inventory.splice(inventory.indexOf(stack), 1);
        equipped = null;
        toast('El arma se ha roto');
      }
    }
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    let hit = false;
    for (const z of zombies) {
      if (z.dead) continue;
      const dx = z.x - P.x, dz = z.z - P.z;
      const d = Math.hypot(dx, dz);
      if (d > 2.4 || d < 0.001) continue;
      if ((dx * fx + dz * fz) / d < 0.5) continue; // dentro de un cono de 120°
      hit = true;
      z.hp -= dmg;
      z.flash = 0.15;
      z.state = 'chase';
      if (z.hp <= 0) killZombie(z);
    }
    if (!hit) toast('Golpe al aire');
  }

  function interact() {
    let best = null, bd = 2.5;
    for (const p of pickups) {
      const d = Math.hypot(p.x - P.x, p.z - P.z);
      if (d < bd) { bd = d; best = p; }
    }
    if (!best) { toast('Nada cerca'); return; }
    const res = addItem(best.id);
    if (res !== 'ok') { toast(res === 'peso' ? 'Demasiado peso' : 'Inventario lleno'); return; }
    best.mesh.dispose();
    pickups.splice(pickups.indexOf(best), 1);
    toast('Recogido: ' + ITEMS[best.id].name);
  }

  function useStack(stack) {
    const def = ITEMS[stack.id];
    if (!def.heal) return;
    P.hp = Math.min(100, P.hp + def.heal);
    removeOne(stack);
    toast('+' + def.heal + ' salud');
    renderInventory();
  }
  function equipStack(stack) {
    equipped = stack.id;
    toast('Equipado: ' + ITEMS[stack.id].name);
    renderInventory();
  }

  function toggleCam() {
    camMode = camMode === 'third' ? 'first' : 'third';
    $('btnCam').textContent = camMode === 'third' ? 'CÁMARA 3ª' : 'CÁMARA 1ª';
    syncPlayerVisible();
  }
  function act(a) {
    if (a === 'pause') { if (state === 'play') setState('pause'); else if (state === 'pause') setState('play'); return; }
    if (a === 'inventory') { if (state === 'play') openInventory('play'); else if (state === 'inv') setState(invReturn); return; }
    if (state !== 'play') return;
    if (a === 'jump') jumpReq = true;
    else if (a === 'crouch') P.crouch = !P.crouch;
    else if (a === 'attack') attack();
    else if (a === 'interact') interact();
    else if (a === 'camera') toggleCam();
  }

  // ---------- estado y pantallas ----------
  const OVERLAYS = { menu: 'menu', config: 'config', pause: 'pause', inv: 'inventory', dead: 'dead' };
  function inRun() { return state === 'play' || state === 'pause' || state === 'inv' || state === 'dead'; }
  function syncPlayerVisible() {
    const lobby = state === 'menu' || state === 'config';
    human.root.setEnabled(lobby || (inRun() && camMode === 'third'));
  }
  function setLobby(on) {
    document.body.classList.toggle('lobby', on);
    cityMeshes.forEach((m) => m.setEnabled(!on));
    pickups.forEach((p) => p.mesh.setEnabled(!on));
    zombies.forEach((z) => z.h.root.setEnabled(!on && !z.dead));
    torch.intensity = on || config.quality === 'low' ? 0 : 0.6;
  }
  function setState(s) {
    state = s;
    for (const id of Object.values(OVERLAYS)) $(id).classList.toggle('open', OVERLAYS[s] === id);
    $('hud').classList.toggle('open', inRun());
    joy.x = 0; joy.y = 0; input.run = false;
    for (const k in keys) keys[k] = false;
    if (s === 'inv') renderInventory();
    setLobby(s === 'menu' || s === 'config');
    syncPlayerVisible();
  }
  function openInventory(from) { invReturn = from; setState('inv'); }

  function startRun() {
    P.x = 0; P.z = 12; P.y = 0; P.vy = 0; P.hp = 100; P.alive = true; P.crouch = false; P.scale = 1;
    yaw = 0; pitch = 0.1; kills = 0; score = 0;
    for (const p of pickups) p.mesh.dispose();
    pickups.length = 0;
    for (let n = 0; n < 8; n++) spawnPickup(DROPS[n % DROPS.length]);
    for (const z of zombies) reviveZombie(z);
    setState('play');
    toast('Sobrevive. Hay zombis cerca.');
  }

  function renderInventory() {
    $('invStats').textContent = 'Peso ' + invWeight().toFixed(1) + ' / ' + MAX_W + ' kg · Espacios ' + inventory.length + ' / ' + MAX_SLOTS;
    const list = $('invList');
    list.textContent = '';
    if (!inventory.length) {
      const p = document.createElement('p'); p.className = 'muted'; p.textContent = 'Inventario vacío.';
      list.appendChild(p);
      return;
    }
    const cats = [...new Set(inventory.map((s) => ITEMS[s.id].cat))];
    for (const cat of cats) {
      const h = document.createElement('h3'); h.textContent = cat; list.appendChild(h);
      for (const s of inventory) {
        const def = ITEMS[s.id];
        if (def.cat !== cat) continue;
        const row = document.createElement('div'); row.className = 'row';
        const info = document.createElement('div'); info.className = 'info';
        const name = document.createElement('b'); name.textContent = def.name + (s.qty > 1 ? ' ×' + s.qty : '');
        const meta = document.createElement('span');
        meta.textContent = def.rarity + ' · ' + def.w.toFixed(1) + ' kg' + (s.dur !== null ? ' · Durabilidad ' + s.dur : '') + (equipped === s.id ? ' · Equipado' : '');
        info.appendChild(name); info.appendChild(meta);
        row.appendChild(info);
        if (def.equip) {
          const b = document.createElement('button');
          b.textContent = equipped === s.id ? 'EQUIPADO' : 'EQUIPAR';
          b.disabled = equipped === s.id;
          b.addEventListener('click', () => equipStack(s));
          row.appendChild(b);
        }
        if (def.heal) {
          const b = document.createElement('button');
          b.textContent = 'USAR';
          b.disabled = state !== 'inv' || invReturn !== 'play';
          b.addEventListener('click', () => useStack(s));
          row.appendChild(b);
        }
        list.appendChild(row);
      }
    }
  }

  // ---------- entrada: joystick, mirar, botones, teclado ----------
  function bindStick(zone, knob) {
    const R = 55;
    let id = null, cx = 0, cy = 0;
    const move = (e) => {
      let dx = e.clientX - cx, dy = e.clientY - cy;
      const d = Math.hypot(dx, dy);
      if (d > R) { dx *= R / d; dy *= R / d; }
      knob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
      joy.x = dx / R;
      joy.y = -dy / R;
    };
    zone.addEventListener('pointerdown', (e) => {
      if (id !== null) return;
      id = e.pointerId;
      zone.setPointerCapture(id);
      const r = zone.getBoundingClientRect();
      cx = r.left + r.width / 2; cy = r.top + r.height / 2;
      move(e);
    });
    zone.addEventListener('pointermove', (e) => { if (e.pointerId === id) move(e); });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null; joy.x = 0; joy.y = 0;
      knob.style.transform = 'translate(0px,0px)';
    };
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);
  }
  bindStick($('stick'), $('knob'));

  let lookId = null, lastX = 0, lastY = 0;
  const lookZone = $('lookZone');
  lookZone.addEventListener('pointerdown', (e) => {
    if (lookId !== null) return;
    lookId = e.pointerId;
    lastX = e.clientX; lastY = e.clientY;
    lookZone.setPointerCapture(lookId);
  });
  lookZone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== lookId) return;
    const k = 0.0035 * config.sens;
    yaw += (e.clientX - lastX) * k;
    pitch = clamp(pitch - (e.clientY - lastY) * k, -1.1, 1.1);
    lastX = e.clientX; lastY = e.clientY;
  });
  const endLook = (e) => { if (e.pointerId === lookId) lookId = null; };
  lookZone.addEventListener('pointerup', endLook);
  lookZone.addEventListener('pointercancel', endLook);

  document.querySelectorAll('[data-hold]').forEach((b) => {
    const key = b.dataset.hold;
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      input[key] = true; b.classList.add('on');
      b.setPointerCapture(e.pointerId);
    });
    const up = () => { input[key] = false; b.classList.remove('on'); };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('lostpointercapture', up);
  });
  document.querySelectorAll('[data-act]').forEach((b) => {
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      act(b.dataset.act);
    });
  });
  document.querySelectorAll('[data-go]').forEach((b) => {
    b.addEventListener('click', () => setState(b.dataset.go));
  });
  document.querySelectorAll('[data-start]').forEach((b) => {
    b.addEventListener('click', () => startRun());
  });
  document.querySelectorAll('[data-inv-menu]').forEach((b) => {
    b.addEventListener('click', () => openInventory('menu'));
  });
  document.querySelectorAll('[data-close-inv]').forEach((b) => {
    b.addEventListener('click', () => setState(invReturn));
  });

  window.addEventListener('keydown', (e) => {
    keys[e.code] = true;
    if (e.repeat) return;
    switch (e.code) {
      case 'Space': e.preventDefault(); act('jump'); break;
      case 'KeyC': act('crouch'); break;
      case 'KeyF': act('attack'); break;
      case 'KeyE': act('interact'); break;
      case 'Tab': e.preventDefault(); act('camera'); break;
      case 'KeyI': act('inventory'); break;
      case 'Escape': act('pause'); break;
      default: break;
    }
  });
  window.addEventListener('keyup', (e) => { keys[e.code] = false; });
  window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; joy.x = 0; joy.y = 0; input.run = false; });

  // ---------- configuración ----------
  $('qualitySel').value = config.quality;
  $('qualitySel').addEventListener('change', (e) => {
    config.quality = e.target.value; saveConfig();
    $('cfgNote').textContent = 'Calidad guardada. Se aplica al reabrir la app.';
  });
  $('sensRange').value = String(config.sens);
  $('sensRange').addEventListener('input', (e) => { config.sens = Number(e.target.value); saveConfig(); });

  // ---------- bucle principal ----------
  function updatePlayer(dt) {
    let kx = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + joy.x;
    let ky = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) + joy.y;
    const m = Math.hypot(kx, ky);
    if (m > 1) { kx /= m; ky /= m; }
    const moving = m > 0.05;
    const run = (keys.ShiftLeft || input.run) && !P.crouch && moving && P.alive;
    const sp = P.crouch ? 1.8 : run ? 6.5 : 3.8;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const wx = rx * kx + fx * ky, wz = rz * kx + fz * ky;
    if (moving && P.alive) {
      const p = pushOut(P.x + wx * sp * dt, P.z + wz * sp * dt, 0.4);
      P.x = clamp(p[0], -WORLD, WORLD);
      P.z = clamp(p[1], -WORLD, WORLD);
    }
    if (jumpReq && P.grounded && P.alive) { P.vy = 7; P.grounded = false; }
    jumpReq = false;
    P.vy -= 20 * dt;
    P.y += P.vy * dt;
    if (P.y <= 0) { P.y = 0; P.vy = 0; P.grounded = true; }

    P.scale += ((P.crouch ? 0.6 : 1) - P.scale) * Math.min(1, dt * 10);
    if (moving && P.grounded) P.t += dt * sp * 2.2;
    animateHuman(human, P.t, moving && P.grounded ? (run ? 1 : 0.7) : 0, false);
    if (P.swing > 0) { human.armR.rotation.x = -2.2; P.swing -= dt; }

    human.root.position.set(P.x, P.y, P.z);
    human.root.rotation.y = yaw;
    human.root.scaling.y = P.scale;
    batMesh.setEnabled(!!equippedDef());
  }

  function updateCamera() {
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const dx = Math.sin(yaw) * cp, dy = sp, dz = Math.cos(yaw) * cp;
    if (!inRun()) {
      // lobby: el personaje queda centrado, de frente a la cámara, girando despacio
      human.root.position.set(0, 0, 0);
      human.root.rotation.y = Math.sin(performance.now() / 4000) * 0.5;
      human.root.scaling.y = 1;
      animateHuman(human, 0, 0, false);
      cam.position.set(0, 1.45, -4.6);
      cam.setTarget(new BABYLON.Vector3(0, 1.0, 0));
      return;
    }
    if (camMode === 'first') {
      const eyeH = P.crouch ? 1.0 : 1.6;
      const eye = new BABYLON.Vector3(P.x, P.y + eyeH * P.scale, P.z);
      cam.position.copyFrom(eye);
      cam.setTarget(eye.add(new BABYLON.Vector3(dx, dy, dz)));
    } else {
      const pivot = new BABYLON.Vector3(P.x, P.y + 1.4 * P.scale, P.z);
      const pos = pivot.subtract(new BABYLON.Vector3(dx, dy, dz).scale(4.2));
      if (pos.y < 0.3) pos.y = 0.3;
      cam.position.copyFrom(pos);
      cam.setTarget(pivot);
    }
  }

  const cam = new BABYLON.FreeCamera('cam', new BABYLON.Vector3(0, 10, -40), scene);
  cam.inputs.clear();
  cam.minZ = 0.05;
  cam.maxZ = 400;
  cam.fov = 0.95;

  // Zombis iniciales (todavía sin partida: se colocan en el menú)
  for (let n = 0; n < 6; n++) makeZombie();
  for (const z of zombies) reviveZombie(z);
  for (let n = 0; n < 8; n++) spawnPickup(DROPS[n % DROPS.length]);
  setState('menu');

  engine.runRenderLoop(() => {
    const dt = Math.min(engine.getDeltaTime() / 1000, 0.05);
    if (state === 'play') {
      updatePlayer(dt);
      for (const z of zombies) updateZombie(z, dt);
      for (const p of pickups) p.mesh.rotation.y += dt * 1.5;
      if (P.meleeCd > 0) P.meleeCd -= dt;
    }
    updateCamera();
    if (inRun()) {
      torch.position.set(P.x, P.y + 1.6, P.z);
      $('hpFill').style.width = P.hp + '%';
      $('weapon').textContent = equippedDef() ? ITEMS[equippedDef().id].name : 'Sin arma';
      $('hurt').style.opacity = String(hurtFlash * 0.9);
      hurtFlash = Math.max(0, hurtFlash - dt * 1.5);
    }
    scene.render();
  });
  window.addEventListener('resize', () => engine.resize());
  document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'play') setState('pause'); });
})();
